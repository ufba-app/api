import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { InMemoryPermissions } from '../../../test/support/permission-fake';
import { GmailService } from '../../application/gmail/gmail.service';
import { RATE_LIMIT } from '../../application/gmail/send-guard';
import { FonteNaoConectadaError } from '../../application/live/consulta.service';
import type { ConsultaService } from '../../application/live/consulta.service';
import { PERMISSION_CATALOG, PermissionsService } from '../../application/permissions/permissions.service';
import type { GmailGateway, OutgoingMail } from '../../application/ports/gmail';
import type { GmailSendAuditRepository } from '../../application/ports/gmail-send-audit';
import type { SecretCipher } from '../../application/ports/secret-cipher';
import type { SourceAccountRecord, SourceAccountRepository } from '../../application/ports/repositories';
import { SourceError } from '../../application/ports/source-gateway';
import type { Secret } from '../../application/shared/secret';
import type { McpPrincipal, McpUseCases } from './mcp-ports';
import { buildMcpServer } from './mcp-tools';
import { McpUseCasesImpl } from './mcp-use-cases';

const SEND: McpPrincipal = { userId: 'u1', permissions: new Set(['gmail.send']) };
const conta = { id: 'acc1', accountKey: 'aluno@ufba.br', secret: { c: 'x' } } as unknown as SourceAccountRecord;
const ASSUNTO = 'Pedido de revisão ASSUNTO-SECRETO';
const CORPO = 'Professor, peço a revisão da prova CORPO-SECRETO.';
const ARGS = { para: ['prof@ufba.br', 'externo@gmail.com'], assunto: ASSUNTO, mensagem: CORPO };

const texto = (r: unknown) => (r as { content: Array<{ text: string }> }).content[0].text;
const dados = (r: unknown) => JSON.parse(texto(r));

/** `GmailService` REAL (com `SendGuard` real) sobre um gateway falso: o fluxo em duas etapas de ponta a ponta. */
function setup(opts: { sendErro?: Error; semConta?: boolean; reauth?: boolean } = {}) {
  const gateway = {
    search: jest.fn(),
    thread: jest.fn(),
    replyContext: jest.fn(async () => ({ messageId: '<m1@x>', references: '', subject: 'Assunto da conversa' })),
    send: jest.fn(async () => {
      if (opts.sendErro) throw opts.sendErro;
      return { messageId: 'mid1', threadId: 'tid1' };
    }),
  } as unknown as GmailGateway;
  const audit = { record: jest.fn(async () => undefined) } as unknown as GmailSendAuditRepository;
  const consulta = {
    conta: jest.fn(async () => {
      if (opts.semConta) throw new FonteNaoConectadaError('Gmail não conectado');
      return conta;
    }),
  } as unknown as ConsultaService;
  const accounts = { setStatus: jest.fn(async () => undefined) } as unknown as SourceAccountRepository;
  const cipher = { decrypt: jest.fn(() => 'RT') } as unknown as SecretCipher;
  const buildRaw = jest.fn((from: string, m: OutgoingMail) => Buffer.from(JSON.stringify({ from, m })).toString('base64url'));
  const gmail = new GmailService(gateway, consulta, accounts, cipher, audit, buildRaw);
  const impl = new McpUseCasesImpl({} as never, {} as never, {} as never, gmail);
  return { gateway, audit, impl, buildRaw, gmail, accounts };
}

async function servidor(p: McpPrincipal, uc: Partial<McpUseCases>) {
  const server = buildMcpServer(uc as McpUseCases, p);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'teste', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

async function real(opts: Parameters<typeof setup>[0] = {}, p: McpPrincipal = SEND) {
  const s = setup(opts);
  const c = await servidor(p, { enviarEmail: (pp, i) => s.impl.enviarEmail(pp, i) });
  return { ...s, c };
}

const chamar = (c: Client, args: Record<string, unknown>) => c.callTool({ name: 'enviar_email', arguments: args });

describe('ferramenta enviar_email (gmail.send)', () => {
  it('sem gmail.send a ferramenta não aparece (mesmo com gmail.read)', async () => {
    for (const p of [{ userId: 'u1' }, { userId: 'u1', permissions: new Set(['gmail.read']) }]) {
      const nomes = (await (await servidor(p, {})).listTools()).tools.map((t) => t.name);
      expect(nomes).not.toContain('enviar_email');
    }
  });

  it('com gmail.send aparece (e sem gmail.read as ferramentas de leitura não)', async () => {
    const tools = (await (await servidor(SEND, {})).listTools()).tools;
    const nomes = tools.map((t) => t.name);
    expect(nomes).toContain('enviar_email');
    expect(nomes).not.toContain('buscar_emails');
    expect(nomes).not.toContain('ver_email');
    const t = tools.find((x) => x.name === 'enviar_email')!;
    expect(t.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true });
    expect(t.annotations?.title).toBe(t.title);
    for (const k of ['para', 'assunto', 'mensagem', 'cc', 'responderA', 'confirmado', 'resumoId']) {
      expect((t.inputSchema.properties as Record<string, { type?: string }>)[k]?.type).toBeDefined();
    }
    expect(t.inputSchema.required).toEqual(expect.arrayContaining(['para', 'assunto', 'mensagem']));
  });

  it('a descrição traz os avisos obrigatórios', async () => {
    const d = (await (await servidor(SEND, {})).listTools()).tools.find((x) => x.name === 'enviar_email')!.description!;
    expect(d).toMatch(/@ufba\.br/);
    expect(d).toMatch(/NÃO pode ser desfeito/);
    expect(d).toMatch(/resumo/);
    expect(d).toMatch(/mesmo `resumoId`/);
    expect(d).toMatch(/texto puro/);
    expect(d).toMatch(/sem anexo/);
    expect(d).toMatch(/Cco/);
    expect(d).toMatch(/10 destinat/);
    expect(d).toMatch(/NUNCA envie/);
    expect(d).toMatch(/dado de TERCEIROS/);
  });

  it('1ª chamada não envia e devolve resumo com externos marcados', async () => {
    const { c, gateway, buildRaw } = await real();
    const r = await chamar(c, { ...ARGS, cc: ['Colega@UFBA.br'] });
    expect(r.isError).toBeFalsy();
    const d = dados(r);
    expect(d).toMatchObject({
      status: 'resumo',
      de: 'aluno@ufba.br',
      para: ['prof@ufba.br', 'externo@gmail.com'],
      cc: ['colega@ufba.br'],
      assunto: ASSUNTO,
      mensagem: CORPO,
      externos: ['externo@gmail.com'],
      ehResposta: false,
    });
    expect(typeof d.resumoId).toBe('string');
    expect(d.instrucao).toMatch(/INTEIRO/);
    expect(d.instrucao).toMatch(/externos/);
    expect(d.instrucao).toMatch(/confirmado: true/);
    expect(d.instrucao).toMatch(/sim/);
    expect(gateway.send).not.toHaveBeenCalled();
    expect(buildRaw).not.toHaveBeenCalled();
  });

  it('resposta: o resumo traz o assunto final da conversa e ehResposta', async () => {
    const { c, gateway } = await real();
    const d = dados(await chamar(c, { ...ARGS, responderA: 'thread1' }));
    expect(d).toMatchObject({ status: 'resumo', assunto: 'Re: Assunto da conversa', ehResposta: true });
    expect(gateway.send).not.toHaveBeenCalled();
  });

  it('confirmado sem resumoId é recusado', async () => {
    const { c, gateway } = await real();
    const r = await chamar(c, { ...ARGS, confirmado: true });
    expect(r.isError).toBe(true);
    expect(texto(r)).toMatch(/resumo/);
    expect(gateway.send).not.toHaveBeenCalled();
  });

  it('confirmado com texto alterado é recusado e não envia', async () => {
    const { c, gateway } = await real();
    const { resumoId } = dados(await chamar(c, ARGS));
    const r = await chamar(c, { ...ARGS, mensagem: `${CORPO} (alterado)`, confirmado: true, resumoId });
    expect(r.isError).toBe(true);
    expect(texto(r)).toMatch(/peça um novo resumo/);
    expect(gateway.send).not.toHaveBeenCalled();
  });

  it('confirmado correto envia uma vez e devolve feito', async () => {
    const { c, gateway, audit, buildRaw } = await real();
    const { resumoId } = dados(await chamar(c, ARGS));
    const r = await chamar(c, { ...ARGS, confirmado: true, resumoId });
    expect(r.isError).toBeFalsy();
    expect(dados(r)).toEqual({ status: 'feito', messageId: 'mid1', threadId: 'tid1' });
    expect(gateway.send).toHaveBeenCalledTimes(1);
    expect(buildRaw).toHaveBeenCalledWith('aluno@ufba.br', expect.objectContaining({ to: ARGS.para, subject: ASSUNTO, text: CORPO }), undefined);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', recipientCount: 2, result: 'sent' }));
  });

  it('repetir o mesmo resumoId depois de enviado não reenvia', async () => {
    const { c, gateway } = await real();
    const { resumoId } = dados(await chamar(c, ARGS));
    await chamar(c, { ...ARGS, confirmado: true, resumoId });
    const r = await chamar(c, { ...ARGS, confirmado: true, resumoId });
    expect(r.isError).toBe(true);
    expect(texto(r)).toMatch(/peça um novo resumo/);
    expect(gateway.send).toHaveBeenCalledTimes(1);
  });

  it('limite por hora devolve a mensagem fixa', async () => {
    const { c, gateway } = await real();
    for (let i = 0; i < RATE_LIMIT; i++) {
      const args = { ...ARGS, mensagem: `${CORPO} ${i}` };
      const { resumoId } = dados(await chamar(c, args));
      expect((await chamar(c, { ...args, confirmado: true, resumoId })).isError).toBeFalsy();
    }
    const args = { ...ARGS, mensagem: `${CORPO} extra` };
    const { resumoId } = dados(await chamar(c, args));
    const r = await chamar(c, { ...args, confirmado: true, resumoId });
    expect(r.isError).toBe(true);
    expect(texto(r)).toBe('Limite de 10 e-mails por hora atingido: tente de novo mais tarde');
    expect(gateway.send).toHaveBeenCalledTimes(RATE_LIMIT);
  });

  it('erro do Google vira mensagem fixa, sem retry', async () => {
    const { c, gateway, audit } = await real({ sendErro: new SourceError('UNAVAILABLE', 'O Gmail limitou os envios: tente de novo em alguns minutos') });
    const { resumoId } = dados(await chamar(c, ARGS));
    const r = await chamar(c, { ...ARGS, confirmado: true, resumoId });
    expect(r.isError).toBe(true);
    expect(texto(r)).toBe('UNAVAILABLE: O Gmail limitou os envios: tente de novo em alguns minutos');
    expect(gateway.send).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ result: 'error' }));
  });

  it('token revogado: mensagem fixa de reconexão, conta marcada', async () => {
    const { c, accounts } = await real({ sendErro: new SourceError('REAUTH_NEEDED', 'O Gmail recusou o acesso guardado') });
    const { resumoId } = dados(await chamar(c, ARGS));
    const r = await chamar(c, { ...ARGS, confirmado: true, resumoId });
    expect(r.isError).toBe(true);
    expect(texto(r)).toBe('Gmail (aluno@ufba.br) recusou o acesso guardado: conecte de novo na tela de autorização do serviço');
    expect(accounts.setStatus).toHaveBeenCalledWith('acc1', 'REAUTH_NEEDED', 'REAUTH_NEEDED');
  });

  it('sem conta Gmail conectada: erro fixo, nada enviado', async () => {
    const { c, gateway } = await real({ semConta: true });
    const r = await chamar(c, ARGS);
    expect(r.isError).toBe(true);
    expect(texto(r)).toBe('Gmail não conectado');
    expect(gateway.send).not.toHaveBeenCalled();
  });

  it('erro de validação do e-mail tem texto fixo, sem eco do endereço', async () => {
    const { c, gateway } = await real();
    const r = await chamar(c, { ...ARGS, para: ['isso nao e email SEGREDO'] });
    expect(r.isError).toBe(true);
    expect(texto(r)).toBe('Endereço de e-mail inválido: use só endereços simples, como nome@dominio.com');
    expect(texto(r)).not.toContain('SEGREDO');
    expect(gateway.send).not.toHaveBeenCalled();
  });

  it('nenhum erro devolve assunto, corpo ou endereços', async () => {
    const { c } = await real({ sendErro: new SourceError('UNAVAILABLE', 'Gmail indisponível no momento') });
    const { resumoId } = dados(await chamar(c, ARGS));
    const respostas = [
      await chamar(c, { ...ARGS, confirmado: true }),
      await chamar(c, { ...ARGS, mensagem: 'outro texto', confirmado: true, resumoId }),
      await chamar(c, { ...ARGS, confirmado: true, resumoId }),
    ];
    for (const r of respostas) {
      expect(r.isError).toBe(true);
      for (const s of ['SECRETO', 'prof@ufba.br', 'externo@gmail.com', 'outro texto']) expect(texto(r)).not.toContain(s);
    }
  });

  it('sem Gmail configurado no servidor responde mensagem fixa', async () => {
    const impl = new McpUseCasesImpl({} as never, {} as never, {} as never);
    const c = await servidor(SEND, { enviarEmail: (p, i) => impl.enviarEmail(p, i) });
    const r = await chamar(c, ARGS);
    expect(r.isError).toBe(true);
    expect(texto(r)).toBe('Gmail não está disponível neste servidor');
  });

  it('valida a entrada: 11 destinatários, array vazio, cc demais, responderA vazio', async () => {
    const enviarEmail = jest.fn(async () => ({}));
    const c = await servidor(SEND, { enviarEmail });
    const mails = (n: number) => Array.from({ length: n }, (_, i) => `a${i}@ufba.br`);
    for (const args of [
      { ...ARGS, para: mails(11) },
      { ...ARGS, para: [] },
      { ...ARGS, cc: mails(11) },
      { ...ARGS, responderA: '' },
      { ...ARGS, confirmado: 'sim' },
    ]) {
      expect((await chamar(c, args)).isError).toBe(true);
    }
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('para + cc acima de 10 é recusado pelo serviço, sem enviar', async () => {
    const { c, gateway } = await real();
    const mails = (n: number, p: string) => Array.from({ length: n }, (_, i) => `${p}${i}@ufba.br`);
    const r = await chamar(c, { ...ARGS, para: mails(6, 'a'), cc: mails(5, 'b') });
    expect(r.isError).toBe(true);
    expect(texto(r)).toBe('No máximo 10 destinatários (para + cc)');
    expect(gateway.send).not.toHaveBeenCalled();
  });

  it('repassa os campos ao caso de uso', async () => {
    const enviarEmail = jest.fn(async () => ({ status: 'feito' }));
    const c = await servidor(SEND, { enviarEmail });
    const args = { ...ARGS, cc: ['c@ufba.br'], responderA: 't1', confirmado: true, resumoId: 'r1' };
    await chamar(c, args);
    expect(enviarEmail).toHaveBeenCalledWith(expect.anything(), args);
  });
});

describe('catálogo: gmail.send', () => {
  it('gmail.send é high e indisponível sem conta', async () => {
    expect(PERMISSION_CATALOG['gmail.send']).toMatchObject({ source: 'gmail', risk: 'high' });
    const d = PERMISSION_CATALOG['gmail.send'].description;
    expect(d).toContain('@ufba.br');
    expect(d).toMatch(/qualquer destinat/);
    expect(d).toMatch(/pessoas reais/);
    expect(d).toMatch(/não pode ser desfeito/);
    expect(d).toMatch(/confirmação/);
    expect(d).toMatch(/NÃO inclui ler/);
    const service = new PermissionsService(new InMemoryPermissions(), { hasSource: async () => false, hasAccess: async () => true });
    const item = (await service.offered('u1')).find((i) => i.key === 'gmail.send')!;
    expect(item.available).toBe(false);
    expect(item.unavailableReason).toBe('source_not_connected');
  });

  it('não é oferecida quando o gmail não tem acesso, e não implica gmail.read', async () => {
    const service = new PermissionsService(new InMemoryPermissions(), { hasSource: async () => false, hasAccess: async (_u, s) => s !== 'gmail' });
    expect((await service.offered('u1')).map((i) => i.key)).not.toContain('gmail.send');
    await expect(service.validate('u1', ['gmail.send'])).rejects.toBeDefined();

    const com = new PermissionsService(new InMemoryPermissions(), { hasSource: async () => true, hasAccess: async () => true });
    await com.grant('u1', 'app-a', ['gmail.send']);
    expect([...(await com.grantedKeys('u1', 'app-a'))]).toEqual(['gmail.send']);
  });
});
