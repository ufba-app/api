import { Secret } from '../shared/secret';
import { FonteNaoConectadaError } from '../live/consulta.service';
import type { ConsultaService } from '../live/consulta.service';
import { SourceError } from '../ports/source-gateway';
import type { GmailGateway, MailThread, OutgoingMail } from '../ports/gmail';
import type { GmailSendAuditRepository } from '../ports/gmail-send-audit';
import { RateLimited, ResumoInvalidoError } from './send-guard';
import type { SourceAccountRecord, SourceAccountRepository } from '../ports/repositories';
import type { SecretCipher } from '../ports/secret-cipher';
import type { SourceHealthRecorder } from '../live/source-health-recorder';
import { GmailService } from './gmail.service';

const quem = { userId: 'u1' };
const conta = { id: 'acc1', accountKey: 'aluno@ufba.br', secret: { c: 'x' } } as unknown as SourceAccountRecord;

function setup(opts: { semConta?: boolean; erro?: Error; thread?: MailThread; sendErro?: Error; replyErro?: Error; auditErro?: boolean; threadSubject?: string } = {}) {
  const tokens: string[] = [];
  const gateway = {
    search: jest.fn(async (t: Secret) => {
      tokens.push(t.reveal());
      if (opts.erro) throw opts.erro;
      return [];
    }),
    thread: jest.fn(async (t: Secret, id: string) => {
      tokens.push(t.reveal());
      if (opts.erro) throw opts.erro;
      return opts.thread ?? { threadId: id, messages: [], untrusted: true as const };
    }),
    replyContext: jest.fn(async () => {
      if (opts.replyErro) throw opts.replyErro;
      return { messageId: '<m1@x>', references: '<m0@x>', subject: opts.threadSubject ?? '' };
    }),
    send: jest.fn(async () => {
      if (opts.sendErro) throw opts.sendErro;
      return { messageId: 'mid1', threadId: 'tid1' };
    }),
  } as unknown as GmailGateway;
  const audit = {
    record: jest.fn(async () => {
      if (opts.auditErro) throw new Error('db fora SEGREDO');
    }),
  } as unknown as GmailSendAuditRepository;
  const buildRaw = jest.fn((from: string, m: OutgoingMail, reply?: { messageId: string; references: string }) =>
    Buffer.from(JSON.stringify({ from, m, reply })).toString('base64url'),
  );
  const consulta = {
    conta: jest.fn(async () => {
      if (opts.semConta) throw new FonteNaoConectadaError('Gmail não conectado');
      return conta;
    }),
  } as unknown as ConsultaService;
  const accounts = { setStatus: jest.fn(async () => undefined) } as unknown as SourceAccountRepository;
  const cipher = { decrypt: jest.fn(() => 'RT-DECIFRADO') } as unknown as SecretCipher;
  const saude = { success: jest.fn(async () => undefined), failure: jest.fn(async () => undefined) };
  const service = new GmailService(gateway, consulta, accounts, cipher, audit, buildRaw, saude as unknown as SourceHealthRecorder);
  return { service, gateway, consulta, accounts, saude, tokens, audit, buildRaw };
}

describe('GmailService', () => {
  it('sem conta GMAIL lança FonteNaoConectadaError', async () => {
    const { service, gateway } = setup({ semConta: true });
    await expect(service.search(quem, {})).rejects.toBeInstanceOf(FonteNaoConectadaError);
    await expect(service.thread(quem, 'abc')).rejects.toBeInstanceOf(FonteNaoConectadaError);
    expect(gateway.search).not.toHaveBeenCalled();
  });

  it('procura a conta GMAIL da pessoa e passa o refresh token decifrado ao gateway', async () => {
    const { service, consulta, tokens } = setup();
    await service.search(quem, { consulta: 'prova' });
    expect(consulta.conta).toHaveBeenCalledWith(quem, 'GMAIL');
    expect(tokens).toEqual(['RT-DECIFRADO']);
  });

  it('traduz os filtros e o limite (padrão 10)', async () => {
    const { service, gateway } = setup();
    await service.search(quem, { consulta: 'x', remetente: 'a@b.c', desde: '2026-01-01', ate: '2026-02-01' });
    expect(gateway.search).toHaveBeenCalledWith(expect.anything(), { query: 'x', from: 'a@b.c', since: '2026-01-01', until: '2026-02-01', limit: 10 });
    await service.search(quem, { limite: 50 });
    expect((gateway.search as jest.Mock).mock.calls[1][1].limit).toBe(20);
  });

  it('invalid_grant marca REAUTH_NEEDED e dá mensagem fixa', async () => {
    const { service, accounts } = setup({ erro: new SourceError('REAUTH_NEEDED', 'Gmail recusou o acesso') });
    const err = await service.search(quem, {}).catch((e) => e);
    expect(err).toBeInstanceOf(FonteNaoConectadaError);
    expect(err.message).toContain('conecte de novo');
    expect(accounts.setStatus).toHaveBeenCalledWith('acc1', 'REAUTH_NEEDED', 'REAUTH_NEEDED');
  });

  it('registra saúde: ok na leitura boa, fora do ar em UNAVAILABLE', async () => {
    const a = setup();
    await a.service.search(quem, {});
    expect(a.saude.success).toHaveBeenCalledWith('u1', 'GMAIL', 'aluno@ufba.br');
    const b = setup({ erro: new SourceError('UNAVAILABLE', 'Gmail fora do ar') });
    await expect(b.service.thread(quem, 'abc')).rejects.toThrow('Gmail fora do ar');
    expect(b.saude.failure).toHaveBeenCalledWith('u1', 'GMAIL', 'aluno@ufba.br', 'source_unavailable');
    expect(b.accounts.setStatus).not.toHaveBeenCalled();
  });

  it('resposta de thread traz untrusted:true', async () => {
    const { service } = setup();
    const t = await service.thread(quem, 'abc');
    expect(t.untrusted).toBe(true);
    expect(t.threadId).toBe('abc');
  });
});

const mail = (over: Partial<OutgoingMail> = {}): OutgoingMail => ({ to: ['Prof@ufba.br'], cc: ['x@gmail.com'], subject: 'Prova SEGREDO-ASSUNTO', text: 'corpo SEGREDO-TEXTO', ...over });
const quemApp = { userId: 'u1', cliente: { clientId: 'app-1' } };

describe('GmailService envio', () => {
  it('prepararEnvio devolve o resumo normalizado sem chamar o Google para enviar', async () => {
    const { service, gateway } = setup();
    const r = await service.prepararEnvio(quemApp, mail());
    expect(r).toMatchObject({
      de: 'aluno@ufba.br',
      para: ['prof@ufba.br'],
      cc: ['x@gmail.com'],
      assunto: 'Prova SEGREDO-ASSUNTO',
      mensagem: 'corpo SEGREDO-TEXTO',
      externos: ['x@gmail.com'],
    });
    expect(r.resumoId).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(gateway.send).not.toHaveBeenCalled();
  });

  it('prepararEnvio recusa conteúdo inválido sem tocar na conta nem no Google', async () => {
    const { service, consulta, gateway } = setup();
    await expect(service.prepararEnvio(quemApp, mail({ subject: 'a\r\nBcc: v@x.com' }))).rejects.toThrow();
    expect(consulta.conta).not.toHaveBeenCalled();
    expect(gateway.send).not.toHaveBeenCalled();
  });

  it('enviar exige resumo: sem resumo prévio ou com conteúdo diferente nada é enviado', async () => {
    const { service, gateway } = setup();
    await expect(service.enviar(quemApp, mail(), 'x'.repeat(43))).rejects.toBeInstanceOf(ResumoInvalidoError);
    const { resumoId } = await service.prepararEnvio(quemApp, mail());
    await expect(service.enviar(quemApp, mail({ text: 'outro' }), resumoId)).rejects.toBeInstanceOf(ResumoInvalidoError);
    expect(gateway.send).not.toHaveBeenCalled();
  });

  it('enviar manda com a conta conectada como remetente e devolve ids', async () => {
    const { service, gateway } = setup();
    const { resumoId } = await service.prepararEnvio(quemApp, mail());
    const r = await service.enviar(quemApp, mail(), resumoId);
    expect(r).toEqual({ messageId: 'mid1', threadId: 'tid1' });
    const [, raw, threadId] = (gateway.send as jest.Mock).mock.calls[0];
    expect(threadId).toBeUndefined();
    const built = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    expect(built.from).toBe('aluno@ufba.br');
    expect(built.m.to).toEqual(['prof@ufba.br']);
    expect(built.reply).toBeUndefined();
    expect(((gateway.send as jest.Mock).mock.calls[0][0] as Secret).reveal()).toBe('RT-DECIFRADO');
  });

  it('resumoId é de uso único: segundo enviar com o mesmo resumo não envia', async () => {
    const { service, gateway } = setup();
    const { resumoId } = await service.prepararEnvio(quemApp, mail());
    await service.enviar(quemApp, mail(), resumoId);
    await expect(service.enviar(quemApp, mail(), resumoId)).rejects.toBeInstanceOf(ResumoInvalidoError);
    expect(gateway.send).toHaveBeenCalledTimes(1);
  });

  it('enviar grava auditoria sem destinatário nem texto', async () => {
    const { service, audit } = setup();
    const { resumoId } = await service.prepararEnvio(quemApp, mail());
    await service.enviar(quemApp, mail(), resumoId);
    expect(audit.record).toHaveBeenCalledTimes(1);
    const e = (audit.record as jest.Mock).mock.calls[0][0];
    expect(e).toEqual({ userId: 'u1', clientId: 'app-1', at: expect.any(Date), recipientCount: 2, result: 'sent' });
    expect(JSON.stringify(e)).not.toMatch(/SEGREDO|prof@|gmail\.com/i);
  });

  it('falha do Google grava auditoria result=error e repassa o erro; sem retry', async () => {
    const { service, audit, gateway } = setup({ sendErro: new SourceError('UNAVAILABLE', 'Gmail indisponível no momento') });
    const { resumoId } = await service.prepararEnvio(quemApp, mail());
    await expect(service.enviar(quemApp, mail(), resumoId)).rejects.toThrow('Gmail indisponível no momento');
    expect(gateway.send).toHaveBeenCalledTimes(1);
    expect((audit.record as jest.Mock).mock.calls[0][0]).toMatchObject({ result: 'error', recipientCount: 2 });
  });

  it('401 no envio marca REAUTH_NEEDED como na leitura', async () => {
    const { service, accounts } = setup({ sendErro: new SourceError('REAUTH_NEEDED', 'Gmail recusou o acesso') });
    const { resumoId } = await service.prepararEnvio(quemApp, mail());
    await expect(service.enviar(quemApp, mail(), resumoId)).rejects.toBeInstanceOf(FonteNaoConectadaError);
    expect(accounts.setStatus).toHaveBeenCalledWith('acc1', 'REAUTH_NEEDED', 'REAUTH_NEEDED');
  });

  it('falha ao gravar auditoria não vira falha do envio e não vaza detalhe', async () => {
    const { service } = setup({ auditErro: true });
    const { resumoId } = await service.prepararEnvio(quemApp, mail());
    await expect(service.enviar(quemApp, mail(), resumoId)).resolves.toEqual({ messageId: 'mid1', threadId: 'tid1' });
  });

  it('11º envio na hora é barrado antes do Google; tentativas com falha do Google contam', async () => {
    const { service, gateway } = setup({ sendErro: new SourceError('UNAVAILABLE', 'Gmail indisponível no momento') });
    for (let i = 0; i < 10; i++) {
      const m = mail({ subject: `Assunto ${i}` });
      const { resumoId } = await service.prepararEnvio(quemApp, m);
      await expect(service.enviar(quemApp, m, resumoId)).rejects.toThrow('Gmail indisponível');
    }
    const m = mail({ subject: 'Assunto 11' });
    const { resumoId } = await service.prepararEnvio(quemApp, m);
    await expect(service.enviar(quemApp, m, resumoId)).rejects.toBeInstanceOf(RateLimited);
    expect(gateway.send).toHaveBeenCalledTimes(10);
  });

  it('responderA com thread inexistente falha sem enviar (no resumo e no envio)', async () => {
    const { service, gateway, audit } = setup({ replyErro: new SourceError('UNSUPPORTED_SCOPE', 'Conversa não encontrada no Gmail') });
    const m = mail({ replyTo: { threadId: 'nada' } });
    await expect(service.prepararEnvio(quemApp, m)).rejects.toThrow('Conversa não encontrada');
    expect(gateway.send).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('thread sumiu entre o resumo e o envio: nada é enviado, o resumo não é gasto', async () => {
    const ok = setup();
    const m = mail({ replyTo: { threadId: 'tid1' } });
    const { resumoId } = await ok.service.prepararEnvio(quemApp, m);
    (ok.gateway.replyContext as jest.Mock).mockRejectedValueOnce(new SourceError('UNSUPPORTED_SCOPE', 'Conversa não encontrada no Gmail'));
    await expect(ok.service.enviar(quemApp, m, resumoId)).rejects.toThrow('Conversa não encontrada');
    expect(ok.gateway.send).not.toHaveBeenCalled();
    await expect(ok.service.enviar(quemApp, m, resumoId)).resolves.toBeDefined();
  });

  it('resposta envia na mesma conversa com In-Reply-To/References', async () => {
    const { service, gateway } = setup();
    const m = mail({ replyTo: { threadId: 'tid1' } });
    const { resumoId } = await service.prepararEnvio(quemApp, m);
    await service.enviar(quemApp, m, resumoId);
    const [, raw, threadId] = (gateway.send as jest.Mock).mock.calls[0];
    expect(threadId).toBe('tid1');
    const built = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    expect(built.reply).toEqual({ messageId: '<m1@x>', references: '<m0@x>' });
  });

  it('sem cliente OAuth a auditoria usa client_id fixo', async () => {
    const { service, audit } = setup();
    const { resumoId } = await service.prepararEnvio(quem, mail());
    await service.enviar(quem, mail(), resumoId);
    expect((audit.record as jest.Mock).mock.calls[0][0].clientId).toBe('api-key');
  });

  describe('assunto da resposta', () => {
    const sent = (gateway: GmailGateway) => JSON.parse(Buffer.from((gateway.send as jest.Mock).mock.calls[0][1], 'base64url').toString('utf8'));
    const reply = (over: Partial<OutgoingMail> = {}) => mail({ subject: 'Assunto qualquer', replyTo: { threadId: 'tid1' }, ...over });

    it('resposta usa o assunto real da conversa mesmo quando o assunto informado é diferente', async () => {
      const { service, gateway } = setup({ threadSubject: 'Prova final de Cálculo' });
      const { resumoId } = await service.prepararEnvio(quemApp, reply());
      await service.enviar(quemApp, reply(), resumoId);
      expect(sent(gateway).m.subject).toBe('Re: Prova final de Cálculo');
    });

    it('o resumo mostra exatamente o assunto que será enviado', async () => {
      const { service, gateway } = setup({ threadSubject: 'Prova final' });
      const r = await service.prepararEnvio(quemApp, reply());
      expect(r.assunto).toBe('Re: Prova final');
      await service.enviar(quemApp, reply(), r.resumoId);
      expect(sent(gateway).m.subject).toBe(r.assunto);
    });

    it.each(['Re: Prova', 'RE: Prova', 're: Prova', 'Re: RE: re:Prova', '  re :  Prova'])('não duplica Re: (%j)', async (threadSubject) => {
      const { service } = setup({ threadSubject });
      expect((await service.prepararEnvio(quemApp, reply())).assunto).toBe('Re: Prova');
    });

    it.each(['Prova\r\nBcc: v@x.com', 'Prova\u2028Bcc', 'Prova\u0085x', 'Prova\u0000'])('assunto da conversa com quebra/controle %j é recusado', async (threadSubject) => {
      const { service, gateway } = setup({ threadSubject });
      await expect(service.prepararEnvio(quemApp, reply())).rejects.toThrow(/Assunto inválido/);
      expect(gateway.send).not.toHaveBeenCalled();
    });

    it('se o assunto da conversa mudar entre resumo e confirmação, a confirmação falha', async () => {
      const { service, gateway } = setup({ threadSubject: 'Prova' });
      const { resumoId } = await service.prepararEnvio(quemApp, reply());
      (gateway.replyContext as jest.Mock).mockResolvedValueOnce({ messageId: '<m1@x>', references: '', subject: 'Outro assunto' });
      await expect(service.enviar(quemApp, reply(), resumoId)).rejects.toBeInstanceOf(ResumoInvalidoError);
      expect(gateway.send).not.toHaveBeenCalled();
    });

    it('sem assunto na conversa cai para o assunto informado (com Re: normalizado)', async () => {
      const { service } = setup({ threadSubject: '' });
      expect((await service.prepararEnvio(quemApp, reply({ subject: 'Minha dúvida' }))).assunto).toBe('Re: Minha dúvida');
      expect((await service.prepararEnvio(quemApp, reply({ subject: 're: Minha dúvida' }))).assunto).toBe('Re: Minha dúvida');
    });

    it('assunto da conversa muito longo é truncado em vez de falhar (máx. 255)', async () => {
      const { service } = setup({ threadSubject: 'á'.repeat(400) });
      const a = (await service.prepararEnvio(quemApp, reply())).assunto;
      expect(a.length).toBe(255);
      expect(a.startsWith('Re: á')).toBe(true);
    });

    it('sem resposta o assunto informado não muda (nem ganha Re:)', async () => {
      const { service } = setup();
      expect((await service.prepararEnvio(quemApp, mail({ subject: 'Re: x' }))).assunto).toBe('Re: x');
      expect((await service.prepararEnvio(quemApp, mail({ subject: 'Oi' }))).assunto).toBe('Oi');
    });
  });
});
