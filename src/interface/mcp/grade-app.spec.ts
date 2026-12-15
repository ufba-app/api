import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { GRADE_URI, MCP_APP_MIME, registerGradeApp } from './grade-app';

async function cliente() {
  const server = new McpServer({ name: 't', version: '0' });
  registerGradeApp(server);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'c', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

describe('grade_exemplo (teste da tela)', () => {
  it('a ferramenta aponta para o recurso ui:// nos dois formatos de _meta', async () => {
    const { tools } = await (await cliente()).listTools();
    const t = tools.find((x) => x.name === 'grade_exemplo');
    expect(t?._meta).toEqual({ ui: { resourceUri: GRADE_URI }, 'ui/resourceUri': GRADE_URI });
  });

  it('o recurso é HTML com o tipo de MCP App e traz a grade', async () => {
    const c = await cliente();
    const { resources } = await c.listResources();
    expect(resources.map((r) => r.uri)).toContain(GRADE_URI);
    const { contents } = await c.readResource({ uri: GRADE_URI });
    expect(contents[0]).toMatchObject({ uri: GRADE_URI, mimeType: MCP_APP_MIME });
    expect(String((contents[0] as { text: string }).text)).toContain('ENGC32');
  });

  it('a chamada devolve texto (para cliente sem tela) e os dados estruturados', async () => {
    const r = await (await cliente()).callTool({ name: 'grade_exemplo', arguments: {} });
    expect(JSON.stringify(r.content)).toContain('ENGC32');
    expect((r.structuredContent as { aulas: unknown[] }).aulas).toHaveLength(6);
  });
});
