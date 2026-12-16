import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpPrincipal, McpUseCases } from './mcp-ports';
import { buildMcpServer } from './mcp-tools';
import { ASSUNTOS_REGRAS, FERRAMENTAS_REGRAS, REGRAS_DIR } from './regras-tools';

const P: McpPrincipal = { userId: 'u1', baseUrl: 'http://srv' };

async function connect(com = true): Promise<Client> {
  const server = buildMcpServer({} as McpUseCases, P, undefined, undefined, undefined, undefined, com ? { dir: REGRAS_DIR } : undefined);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'teste', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const dado = async (args: Record<string, unknown>) => {
  const r = (await (await connect()).callTool({ name: 'regras_ufba', arguments: args })) as { isError?: boolean; content: { text: string }[] };
  return { erro: r.isError === true, texto: r.content[0].text };
};

describe('regras_ufba (MCP)', () => {
  it('só aparece quando a porta está ligada, e é somente leitura', async () => {
    const com = (await (await connect()).listTools()).tools;
    const sem = (await (await connect(false)).listTools()).tools.map((t) => t.name);
    for (const n of FERRAMENTAS_REGRAS) {
      expect(sem).not.toContain(n);
      expect(com.map((t) => t.name)).toContain(n);
    }
    expect(com.find((t) => t.name === 'regras_ufba')!.annotations?.readOnlyHint).toBe(true);
  });

  it('a descrição lista os assuntos e traz as regras de uso', async () => {
    const d = (await (await connect()).listTools()).tools.find((t) => t.name === 'regras_ufba')!.description!;
    for (const a of ASSUNTOS_REGRAS) expect(d).toContain(a.id);
    for (const trecho of ['NÃO CONFIRMADO', 'verifique no SIGAA ou com o Colegiado', 'fonte', 'PPC', 'Colegiado', 'calendario_academico', 'meu_progresso']) expect(d).toContain(trecho);
  });

  it('a lista de assuntos bate com os arquivos de config/regras', () => {
    const arquivos = readdirSync(REGRAS_DIR).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, ''));
    expect(arquivos.sort()).toEqual(ASSUNTOS_REGRAS.map((a) => a.id).sort());
  });

  it('sem assunto devolve a lista, cada um com quando usar', async () => {
    const r = await dado({});
    expect(r.erro).toBe(false);
    const j = JSON.parse(r.texto) as { assuntos: { assunto: string; quando: string }[] };
    expect(j.assuntos.map((a) => a.assunto)).toEqual(ASSUNTOS_REGRAS.map((a) => a.id));
    for (const a of j.assuntos) expect(a.quando.length).toBeGreaterThan(20);
  });

  it.each(ASSUNTOS_REGRAS.map((a) => a.id))('%s devolve texto não vazio, sem frontmatter', async (assunto) => {
    const r = await dado({ assunto });
    expect(r.erro).toBe(false);
    const j = JSON.parse(r.texto) as { texto: string };
    expect(j.texto.trim().length).toBeGreaterThan(200);
    expect(j.texto.startsWith('---')).toBe(false);
    expect(j.texto).toMatch(/NÃO CONFIRMADO/);
  });

  it('assunto inválido é recusado', async () => {
    const r = await dado({ assunto: 'inexistente' });
    expect(r.erro).toBe(true);
  });
});

describe('textos de config/regras', () => {
  /** Nomes de ferramenta registrados no código (registerTool('nome', ...)) em src/interface/mcp. */
  const registradas = (): Set<string> => {
    const dir = __dirname;
    const nomes = new Set<string>();
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts') && !x.endsWith('.spec.ts'))) {
      for (const m of readFileSync(join(dir, f), 'utf8').matchAll(/registerTool\(\s*'([a-z_]+)'/g)) nomes.add(m[1]);
    }
    return nomes;
  };

  it('toda ferramenta citada entre crases existe em src/interface/mcp', () => {
    const conhecidas = registradas();
    expect(conhecidas.has('meu_progresso')).toBe(true);
    expect(conhecidas.has('calendario_academico')).toBe(true);
    const citadas: { arquivo: string; nome: string }[] = [];
    for (const a of ASSUNTOS_REGRAS) {
      const texto = readFileSync(join(REGRAS_DIR, `${a.id}.md`), 'utf8');
      // `nome_com_sublinhado` é ferramenta (campos e parâmetros do MCP são camelCase ou uma palavra só).
      for (const m of texto.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) citadas.push({ arquivo: a.id, nome: m[1] });
    }
    expect(citadas.length).toBeGreaterThan(0);
    expect(citadas.filter((c) => !conhecidas.has(c.nome))).toEqual([]);
  });
});
