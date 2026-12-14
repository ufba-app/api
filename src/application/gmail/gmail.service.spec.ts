import { Secret } from '../shared/secret';
import { FonteNaoConectadaError } from '../live/consulta.service';
import type { ConsultaService } from '../live/consulta.service';
import { SourceError } from '../ports/source-gateway';
import type { GmailGateway, MailThread } from '../ports/gmail';
import type { SourceAccountRecord, SourceAccountRepository } from '../ports/repositories';
import type { SecretCipher } from '../ports/secret-cipher';
import type { SourceHealthRecorder } from '../live/source-health-recorder';
import { GmailService } from './gmail.service';

const quem = { userId: 'u1' };
const conta = { id: 'acc1', accountKey: 'aluno@ufba.br', secret: { c: 'x' } } as unknown as SourceAccountRecord;

function setup(opts: { semConta?: boolean; erro?: Error; thread?: MailThread } = {}) {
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
  } as unknown as GmailGateway;
  const consulta = {
    conta: jest.fn(async () => {
      if (opts.semConta) throw new FonteNaoConectadaError('Gmail não conectado');
      return conta;
    }),
  } as unknown as ConsultaService;
  const accounts = { setStatus: jest.fn(async () => undefined) } as unknown as SourceAccountRepository;
  const cipher = { decrypt: jest.fn(() => 'RT-DECIFRADO') } as unknown as SecretCipher;
  const saude = { success: jest.fn(async () => undefined), failure: jest.fn(async () => undefined) };
  const service = new GmailService(gateway, consulta, accounts, cipher, saude as unknown as SourceHealthRecorder);
  return { service, gateway, consulta, accounts, saude, tokens };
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
