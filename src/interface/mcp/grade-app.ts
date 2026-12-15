import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

/** Recurso `ui://` da tela da grade e o tipo que os clientes de MCP Apps esperam (`RESOURCE_MIME_TYPE` do `ext-apps`). */
export const GRADE_URI = 'ui://ufba/grade.html';
export const MCP_APP_MIME = 'text/html;profile=mcp-app';

const DIAS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const HORAS = ['07:00', '08:55', '10:40', '13:00', '14:55', '16:40', '18:30', '20:20'];

/** Aulas de exemplo (dia 1 = segunda ... 6 = sábado; linha = índice em HORAS; `duracao` em linhas). */
const AULAS = [
  { dia: 1, linha: 6, duracao: 1, nome: 'ENGC32', local: 'ENG', cor: 'a' },
  { dia: 3, linha: 6, duracao: 1, nome: 'ENGC32', local: 'ENG', cor: 'a' },
  { dia: 2, linha: 2, duracao: 1, nome: 'ENGG56', local: 'ENG', cor: 'b' },
  { dia: 4, linha: 2, duracao: 1, nome: 'ENGG56', local: 'ENG', cor: 'b' },
  { dia: 1, linha: 7, duracao: 1, nome: 'MATA58', local: 'PAF 1', cor: 'c' },
  { dia: 3, linha: 7, duracao: 1, nome: 'MATA58', local: 'PAF 1', cor: 'c' },
];

/** Página estática do TESTE da tela: só prova que o cliente renderiza MCP Apps. A tela de verdade recebe os dados da ferramenta. */
function html(): string {
  const celulas = HORAS.map((h, l) => {
    const linha = DIAS.map((_, d) => {
      const a = AULAS.find((x) => x.dia === d + 1 && x.linha === l);
      return a ? `<td class="aula ${a.cor}"><b>${a.nome}</b><small>${a.local}</small></td>` : '<td></td>';
    }).join('');
    return `<tr><th>${h}</th>${linha}</tr>`;
  }).join('');
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Grade (teste)</title><style>
:root{color-scheme:light dark;font-family:system-ui,sans-serif}
body{margin:0;padding:12px}
h1{font-size:14px;margin:0 0 8px}
table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:12px}
th,td{border:1px solid color-mix(in srgb,currentColor 18%,transparent);padding:4px;height:34px;text-align:center}
thead th{font-weight:600}
tbody th{width:52px;font-weight:400;opacity:.7}
td.aula{border:0;color:#111}
td.aula b{display:block}td.aula small{opacity:.75}
.a{background:#9ec5fe}.b{background:#a3e4b4}.c{background:#ffd48a}
</style></head><body><h1>Grade de exemplo (teste da tela)</h1>
<table><thead><tr><th></th>${DIAS.map((d) => `<th>${d}</th>`).join('')}</tr></thead><tbody>${celulas}</tbody></table>
</body></html>`;
}

/**
 * TESTE (descartável): uma ferramenta com tela (MCP App) e o recurso HTML dela. Serve para ver se o cliente renderiza a tela antes
 * de construir a `montar_grade` de verdade. Em cliente sem suporte, a ferramenta responde só com o texto.
 */
export function registerGradeApp(server: McpServer): void {
  server.registerResource('Grade de horário (teste)', GRADE_URI, { mimeType: MCP_APP_MIME }, async () => ({
    contents: [{ uri: GRADE_URI, mimeType: MCP_APP_MIME, text: html() }],
  }));

  server.registerTool(
    'grade_exemplo',
    {
      title: 'Grade de exemplo (teste da tela)',
      annotations: { title: 'Grade de exemplo (teste da tela)', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      description:
        'TESTE: mostra uma grade de horário de exemplo, com dados fixos, numa tela (MCP App). Só serve para conferir se o cliente ' +
        'renderiza telas; não consulta nada. Não use para montar a grade de uma pessoa.',
      inputSchema: {},
      _meta: { ui: { resourceUri: GRADE_URI }, 'ui/resourceUri': GRADE_URI },
    },
    async () => ({
      content: [{ type: 'text' as const, text: 'Grade de exemplo (teste): seg/qua 18:30 ENGC32; ter/qui 10:40 ENGG56; seg/qua 20:20 MATA58.' }],
      structuredContent: { aulas: AULAS },
    }),
  );
}
