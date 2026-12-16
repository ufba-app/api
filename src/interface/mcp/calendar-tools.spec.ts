import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { InMemoryCalendarLogs, perfectCalendar } from '../../../test/support/calendar-fake';
import { PublishedCalendar } from '../../application/calendar/published-calendar';
import { FERRAMENTAS_CALENDARIO } from './calendar-tools';
import type { McpCalendar, McpPrincipal, McpUseCases } from './mcp-ports';
import { buildMcpServer } from './mcp-tools';

const P: McpPrincipal = { userId: 'u1', baseUrl: 'http://srv' };
const URL_PDF = 'https://supac.ufba.br/2026.2.pdf';

/** Calendário real 2026.2 (fixture). Rótulos assumidos pelo filtro, conferidos no fixture:
 *  matrícula/rematrícula/extraordinária: section "MATRÍCULA GRADUAÇÃO", procedure "Matrícula" (a diferença está na `description`:
 *  "Matrícula WEB SIGAA- Graduação", "Re-Matrícula WEB SIGAA", "Matrícula Extraordinária WEB SIGAA");
 *  trancamento: section "TRANCAMENTO", procedure "Trancamento". */
async function leitor(): Promise<McpCalendar> {
  const logs = new InMemoryCalendarLogs();
  const c = perfectCalendar();
  await logs.create({
    sourceUrl: URL_PDF,
    sourceSha256: '0'.repeat(64),
    term: c.document.term,
    status: 'PUBLISHED',
    verified: true,
    warnings: [],
    contract: { ...c, contractVersion: '1', verification: { verified: true, warnings: ['interno'], reader: 'ai' } },
    model: null,
    inputTokens: null,
    outputTokens: null,
  });
  return new PublishedCalendar(logs, () => new Date('2026-09-01T15:00:00Z'));
}

async function connect(calendar?: McpCalendar): Promise<Client> {
  const server = buildMcpServer({} as McpUseCases, P, undefined, undefined, undefined, calendar);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'teste', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const texto = (res: unknown) => (res as { content: { text: string }[] }).content[0].text;
const dado = (res: unknown) => JSON.parse(texto(res)) as Record<string, any>;
const chama = async (args: Record<string, unknown>) => (await connect(await leitor())).callTool({ name: 'calendario_academico', arguments: args });

describe('calendario_academico (MCP)', () => {
  it('só aparece quando o calendário está ligado', async () => {
    const com = (await (await connect(await leitor())).listTools()).tools.map((t) => t.name);
    const sem = (await (await connect()).listTools()).tools.map((t) => t.name);
    for (const n of FERRAMENTAS_CALENDARIO) {
      expect(com).toContain(n);
      expect(sem).not.toContain(n);
    }
  });

  it('é somente leitura e a descrição manda dar a fonte, não inventar data e avisar alteração', async () => {
    const t = (await (await connect(await leitor())).listTools()).tools.find((x) => x.name === 'calendario_academico')!;
    expect(t.annotations?.readOnlyHint).toBe(true);
    for (const trecho of ['sourceUrl', 'undetermined', 'NUNCA invente', 'dateChanged', 'SUPAC']) expect(t.description).toContain(trecho);
  });

  it('sem filtro devolve o semestre vigente com a fonte e sem a conferência interna', async () => {
    const d = dado(await chama({}));
    expect(d.term).toBe('2026.2');
    expect(d.sourceUrl).toBe(URL_PDF);
    expect(d.publishedAt).toEqual(expect.any(String));
    expect(d.keyDates.termStart).toEqual(expect.any(String));
    expect(d.events.length).toBeGreaterThan(30);
    expect(d.nonTeachingDays).toBeUndefined();
    expect(JSON.stringify(d)).not.toContain('interno');
    expect(Object.keys(d.events[0]).sort()).toEqual(['additionalWindows', 'dateChanged', 'description', 'links', 'procedure', 'section', 'when']);
  });

  it('`procedimento` "matrícula" pega a seção MATRÍCULA GRADUAÇÃO, inclusive rematrícula e extraordinária', async () => {
    const d = dado(await chama({ semestre: '2026.2', procedimento: 'matrícula' }));
    const descs: string[] = d.events.map((e: any) => e.description);
    expect(descs.some((x) => x.includes('Re-Matrícula WEB SIGAA'))).toBe(true);
    expect(descs.some((x) => x.includes('Matrícula Extraordinária'))).toBe(true);
    expect(d.events.some((e: any) => e.section === 'MATRÍCULA GRADUAÇÃO' && e.procedure === 'Matrícula')).toBe(true);
    // A busca é por texto (seção, procedimento e descrição): linhas de outras seções que citam matrícula também entram.
    expect(d.events.some((e: any) => e.section === 'TRANCAMENTO')).toBe(true);
  });

  it('`procedimento` ignora acento, caixa e hífen: "rematricula" acha "Re-Matrícula"', async () => {
    const d = dado(await chama({ procedimento: 'REMATRICULA' }));
    expect(d.events.length).toBeGreaterThan(0);
    expect(d.events.some((e: any) => e.description.includes('Re-Matrícula WEB SIGAA'))).toBe(true);
    // início de palavra: "Pré-matrícula" não é rematrícula
    expect(d.events.some((e: any) => e.description.includes('Pré-matrícula'))).toBe(false);
  });

  it('`procedimento` "trancamento" traz a seção TRANCAMENTO, com o evento sem data e o texto impresso', async () => {
    const d = dado(await chama({ procedimento: 'trancamento' }));
    const secoes = d.events.filter((e: any) => e.section === 'TRANCAMENTO');
    expect(secoes.length).toBe(3);
    expect(secoes[0].when).toEqual({ type: 'between', start: '2026-09-18', end: '2026-10-17' });
    const semData = secoes.find((e: any) => e.when.type === 'undetermined');
    expect(semData.when).toMatchObject({ reason: 'relative', text: expect.stringContaining('7 dias corridos') });
  });

  it('filtro sem resultado devolve `aviso` com os procedimentos que existem', async () => {
    const d = dado(await chama({ procedimento: 'xyzzy' }));
    expect(d.events).toEqual([]);
    expect(d.aviso).toContain('Trancamento');
  });

  it('`incluirNaoLetivos` acrescenta os dias não letivos', async () => {
    const d = dado(await chama({ incluirNaoLetivos: true, procedimento: 'trancamento' }));
    expect(Array.isArray(d.nonTeachingDays)).toBe(true);
    expect(d.nonTeachingDays.length).toBeGreaterThan(0);
  });

  it('semestre sem calendário publicado: erro em pt-BR mandando ao site da SUPAC', async () => {
    const res = await chama({ semestre: '2030.1' });
    expect((res as { isError?: boolean }).isError).toBe(true);
    expect(texto(res)).toContain('2030.1');
    expect(texto(res)).toContain('supac.ufba.br');
  });

  it('semestre em formato inválido é recusado pelo esquema', async () => {
    const res = await chama({ semestre: '2027' }).catch((e) => e);
    expect((res as { isError?: boolean }).isError === true || res instanceof Error).toBe(true);
  });
});
