import { Logger } from '@nestjs/common';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

const log = new Logger('GradeApp');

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

/**
 * Página do TESTE da tela. Faz o aperto de mão do MCP Apps (`ui/initialize` + `ui/notifications/initialized`): sem ele o cliente não
 * entrega os dados nem, em vários clientes, mostra a tela. Ao receber o resultado da ferramenta (`ui/notifications/tool-result`),
 * desenha o calendário a partir de `structuredContent.aulas`. Até lá, mostra "Aguardando dados do servidor...".
 */
const SCRIPT = `
var DIAS = ${JSON.stringify(DIAS)}, HORAS = ${JSON.stringify(HORAS)};
var raiz = document.getElementById('raiz'), estado = document.getElementById('estado');
var nextId = 0, pendentes = {};
function enviar(msg) { window.parent.postMessage(msg, '*'); }
function pedir(method, params) {
  var id = ++nextId;
  return new Promise(function (ok) { pendentes[id] = ok; enviar({ jsonrpc: '2.0', id: id, method: method, params: params }); });
}
function altura() { enviar({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: document.documentElement.scrollHeight } }); }
function desenhar(aulas) {
  var linhas = HORAS.map(function (h, l) {
    var tds = DIAS.map(function (_, d) {
      var a = aulas.filter(function (x) { return x.dia === d + 1 && x.linha === l; })[0];
      return a ? '<td class="aula ' + a.cor + '"><b>' + a.nome + '</b><small>' + a.local + '</small></td>' : '<td></td>';
    }).join('');
    return '<tr><th>' + h + '</th>' + tds + '</tr>';
  }).join('');
  raiz.innerHTML = '<table><thead><tr><th></th>' + DIAS.map(function (d) { return '<th>' + d + '</th>'; }).join('') + '</tr></thead><tbody>' + linhas + '</tbody></table>';
  estado.textContent = 'dados recebidos do servidor';
  altura();
}
window.addEventListener('message', function (e) {
  var m = e.data;
  if (!m || m.jsonrpc !== '2.0') return;
  if (m.id !== undefined && pendentes[m.id]) { pendentes[m.id](m.result); delete pendentes[m.id]; return; }
  if (m.method === 'ui/notifications/tool-result' && m.params && m.params.structuredContent) desenhar(m.params.structuredContent.aulas || []);
});
estado.textContent = 'conectando ao cliente...';
pedir('ui/initialize', { protocolVersion: '2026-01-26', appInfo: { name: 'ufba-grade', version: '0.1.0' }, appCapabilities: {} }).then(function () {
  enviar({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
  estado.textContent = 'conectado; aguardando dados do servidor...';
  altura();
});
`;

function html(): string {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Grade (teste)</title><style>
:root{color-scheme:light dark;font-family:system-ui,sans-serif}
body{margin:0;padding:12px}
h1{font-size:14px;margin:0 0 2px}
#estado{font-size:11px;opacity:.7;margin:0 0 8px}
table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:12px}
th,td{border:1px solid color-mix(in srgb,currentColor 18%,transparent);padding:4px;height:34px;text-align:center}
thead th{font-weight:600}
tbody th{width:52px;font-weight:400;opacity:.7}
td.aula{border:0;color:#111}
td.aula b{display:block}td.aula small{opacity:.75}
.a{background:#9ec5fe}.b{background:#a3e4b4}.c{background:#ffd48a}
</style></head><body><h1>Grade de exemplo (teste da tela)</h1><p id="estado">carregando...</p>
<div id="raiz">Aguardando dados do servidor...</div>
<script>${SCRIPT}</script></body></html>`;
}

/**
 * TESTE (descartável): uma ferramenta com tela (MCP App) e o recurso HTML dela. Serve para ver se o cliente renderiza a tela antes
 * de construir a `montar_grade` de verdade. Em cliente sem suporte, a ferramenta responde só com o texto.
 */
export function registerGradeApp(server: McpServer): void {
  server.registerResource('Grade de horário (teste)', GRADE_URI, { mimeType: MCP_APP_MIME }, async () => {
    // Diagnóstico: se o cliente chegou a pedir a página da tela (sem dado de pessoa).
    log.log('grade_exemplo: o cliente leu o recurso ui:// (pediu a tela)');
    return { contents: [{ uri: GRADE_URI, mimeType: MCP_APP_MIME, text: html() }] };
  });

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
    async () => {
      log.log('grade_exemplo: ferramenta chamada');
      return {
      content: [{ type: 'text' as const, text: 'Grade de exemplo (teste): seg/qua 18:30 ENGC32; ter/qui 10:40 ENGG56; seg/qua 20:20 MATA58.' }],
      structuredContent: { aulas: AULAS },
    };
    },
  );
}
