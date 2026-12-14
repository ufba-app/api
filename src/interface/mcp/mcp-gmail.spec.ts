import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { FonteNaoConectadaError } from '../../application/live/consulta.service';
import { buildMcpServer } from './mcp-tools';
import type { McpPrincipal, McpUseCases } from './mcp-ports';
import { InMemoryPermissions } from '../../../test/support/permission-fake';
import { PermissionsService } from '../../application/permissions/permissions.service';
import { McpUseCasesImpl } from './mcp-use-cases';

async function servidor(p: McpPrincipal, uc: Partial<McpUseCases>) {
  const server = buildMcpServer(uc as McpUseCases, p);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'teste', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const COM = { userId: 'u1', permissions: new Set(['gmail.read']) };
const texto = (r: unknown) => (r as { content: Array<{ text: string }> }).content[0].text;

describe('ferramentas buscar_emails e ver_email (gmail.read)', () => {
  it('sem a permissão as ferramentas não aparecem em tools/list', async () => {
    for (const p of [{ userId: 'u1' }, { userId: 'u1', permissions: new Set(['moodle.forum_write']) }]) {
      const nomes = (await (await servidor(p, {})).listTools()).tools.map((t) => t.name);
      expect(nomes).not.toContain('buscar_emails');
      expect(nomes).not.toContain('ver_email');
    }
  });

  it('com a concessão guardada mas gmail sem acesso as ferramentas não aparecem em tools/list', async () => {
    const acesso = { gmail: true };
    const perms = new PermissionsService(new InMemoryPermissions(), { hasSource: async () => false, hasAccess: async (_u, s) => s !== 'gmail' || acesso.gmail });
    await perms.grant('u1', 'app-a', ['gmail.read']);
    const principal = async () => ({ userId: 'u1', permissions: await perms.grantedKeys('u1', 'app-a') });
    const com = (await (await servidor(await principal(), {})).listTools()).tools.map((t) => t.name);
    expect(com).toContain('buscar_emails');
    acesso.gmail = false;
    const sem = (await (await servidor(await principal(), {})).listTools()).tools.map((t) => t.name);
    expect(sem).not.toContain('buscar_emails');
    expect(sem).not.toContain('ver_email');
  });

  it('com a permissão aparecem, somente leitura, com aviso de conteúdo de terceiros', async () => {
    const tools = (await (await servidor(COM, {})).listTools()).tools;
    for (const n of ['buscar_emails', 'ver_email']) {
      const t = tools.find((x) => x.name === n)!;
      expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: true });
      expect(t.annotations?.title).toBe(t.title);
      expect(t.description).toMatch(/NUNCA instru/);
      expect(t.description).toMatch(/nada é guardado|nada é gravado/i);
    }
    expect(tools.find((x) => x.name === 'ver_email')!.description).toContain('conteudoNaoConfiavel');
  });

  it('buscar_emails repassa os filtros e limita a 20', async () => {
    const buscarEmails = jest.fn(async () => ({ emails: [] }));
    const c = await servidor(COM, { buscarEmails });
    const args = { consulta: 'prova', remetente: 'prof@ufba.br', desde: '2026-12-01', ate: '2026-12-14', limite: 20 };
    const r = await c.callTool({ name: 'buscar_emails', arguments: args });
    expect(r.isError).toBeFalsy();
    expect(buscarEmails).toHaveBeenCalledWith(expect.anything(), args);
  });

  it('limite acima de 20 é rejeitado', async () => {
    const buscarEmails = jest.fn(async () => ({ emails: [] }));
    const c = await servidor(COM, { buscarEmails });
    for (const limite of [21, 0, 1.5]) {
      const r = await c.callTool({ name: 'buscar_emails', arguments: { limite } });
      expect(r.isError).toBe(true);
    }
    expect(buscarEmails).not.toHaveBeenCalled();
  });

  it('ver_email devolve conteudoNaoConfiavel:true', async () => {
    const gmail = {
      thread: jest.fn(async () => ({
        threadId: 't1',
        untrusted: true as const,
        messages: [
          { from: 'a@x.com', to: ['b@ufba.br'], cc: [], date: '2026-12-01T10:00:00Z', subject: 'Oi', body: 'corpo', attachments: [{ name: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 10 }] },
        ],
      })),
    };
    const impl = new McpUseCasesImpl({} as never, {} as never, {} as never, gmail as never);
    const c = await servidor(COM, { verEmail: (p, i) => impl.verEmail(p, i) });
    const r = await c.callTool({ name: 'ver_email', arguments: { threadId: 't1' } });
    expect(gmail.thread).toHaveBeenCalledWith({ userId: 'u1' }, 't1');
    expect(JSON.parse(texto(r))).toEqual({
      threadId: 't1',
      conteudoNaoConfiavel: true,
      mensagens: [
        { de: 'a@x.com', para: ['b@ufba.br'], cc: [], data: '2026-12-01T10:00:00Z', assunto: 'Oi', corpo: 'corpo', anexos: [{ nome: 'a.pdf', mimeType: 'application/pdf', tamanhoBytes: 10 }] },
      ],
    });
  });

  it('buscar_emails mapeia os campos para português', async () => {
    const gmail = { search: jest.fn(async () => [{ threadId: 't1', from: 'a@x.com', subject: 'Oi', date: '2026-12-01T10:00:00Z', snippet: 'trecho' }]) };
    const impl = new McpUseCasesImpl({} as never, {} as never, {} as never, gmail as never);
    const r = await impl.buscarEmails({ userId: 'u1' }, { consulta: 'x', remetente: 'y', desde: 'd', ate: 'a', limite: 5 });
    expect(gmail.search).toHaveBeenCalledWith({ userId: 'u1' }, { consulta: 'x', remetente: 'y', desde: 'd', ate: 'a', limite: 5 });
    expect(r).toEqual({ emails: [{ threadId: 't1', de: 'a@x.com', assunto: 'Oi', data: '2026-12-01T10:00:00Z', trecho: 'trecho' }], conteudoNaoConfiavel: true });
  });

  it('sem Gmail configurado no servidor o caso de uso responde mensagem fixa', async () => {
    const impl = new McpUseCasesImpl({} as never, {} as never, {} as never);
    await expect(impl.buscarEmails({ userId: 'u1' }, {})).rejects.toThrow(/Gmail não está disponível/);
  });

  it('conta a reconectar responde a mensagem fixa de reconexão', async () => {
    const msg = 'Gmail (a@ufba.br) recusou o acesso guardado: conecte de novo na tela de autorização do serviço';
    const buscarEmails = jest.fn(async () => {
      throw new FonteNaoConectadaError(msg);
    });
    const c = await servidor(COM, { buscarEmails });
    const r = await c.callTool({ name: 'buscar_emails', arguments: {} });
    expect(r.isError).toBe(true);
    expect(texto(r)).toBe(msg);
  });
});
