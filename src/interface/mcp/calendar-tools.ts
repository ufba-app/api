import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import type { PublishedCalendarView } from '../../application/calendar/published-calendar';
import { ApiError } from '../../application/web/web-api';
import type { McpCalendar } from './mcp-ports';
import { falha, json } from './tool-result';

/** Calendário acadêmico publicado (só lê o que já está no banco; não consulta a SUPAC nem o SIGAA). */
export const FERRAMENTAS_CALENDARIO = ['calendario_academico'] as const;

const SITE_SUPAC = 'https://supac.ufba.br/calendario-academico';

/** Sem acento, em minúsculas e sem hífen/pontuação: "Re-Matrícula" casa com "rematricula". */
const normaliza = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[-\u2010\u2011]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * O contrato do calendário não tem campo próprio para matrícula, rematrícula, extraordinária ou trancamento: são linhas de
 * `events`. No calendário real (2026.2): `section` "MATRÍCULA GRADUAÇÃO" e `procedure` "Matrícula" (a rematrícula e a
 * extraordinária são linhas dessa seção, só diferenciadas na `description`: "Re-Matrícula WEB SIGAA", "Matrícula Extraordinária
 * WEB SIGAA"); `section` "TRANCAMENTO" e `procedure` "Trancamento". Por isso o filtro olha seção, procedimento E descrição.
 */
export const casaProcedimento = (e: PublishedCalendarView['events'][number], filtro: string): boolean => {
  const f = normaliza(filtro);
  if (!f) return true;
  // Início de palavra: "rematrícula" não pode casar com "Pré-matrícula" ("prematricula" contém "rematricula").
  return ` ${normaliza(`${e.section} ${e.procedure} ${e.description}`)}`.includes(` ${f}`);
};

const TERM = /^\d{4}\.\d$/;

const anot = { title: 'Calendário acadêmico', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export function registerCalendarTools(server: McpServer, calendar: McpCalendar): void {
  server.registerTool(
    'calendario_academico',
    {
      title: 'Calendário acadêmico',
      annotations: anot,
      description:
        'Datas do CALENDÁRIO ACADÊMICO da UFBA (SUPAC) de um semestre: `keyDates` (início, 25%, 50%, 75% e fim do período) e `events`, as linhas do ' +
        'calendário (matrícula, rematrícula, matrícula extraordinária, trancamento, notas, formatura etc.), cada uma com `section`, `procedure`, ' +
        '`description` e `when` (`on` um dia, `between` início e fim, `until` até, `from` a partir de, ou `undetermined` sem data). ' +
        'Use para "quando é a matrícula?", "até quando posso trancar?", "quando começa o semestre?". `semestre` (ex.: `2027.1`): sem ele, o ' +
        'semestre vigente (o que contém hoje; entre dois semestres, o próximo). `procedimento` filtra as linhas por texto na seção, no procedimento ' +
        'e na descrição (ex.: `matrícula`, `rematrícula`, `trancamento`; sem acento e sem diferença de maiúsculas); sem ele vêm todas as linhas. ' +
        '`incluirNaoLetivos: true` acrescenta feriados e dias não letivos (`nonTeachingDays`). ' +
        'REGRAS: dê a data SEMPRE junto com `sourceUrl` (o PDF da SUPAC de onde veio). Se `when.type` for `undetermined`, repita o texto impresso ' +
        '(`when.text`) e NUNCA invente uma data. Se `dateChanged` for `true`, avise que a SUPAC marcou a data como alterada. `additionalWindows` ' +
        'são janelas extras do mesmo evento (reaberturas, dias soltos): cite-as. Se a resposta disser que não há calendário publicado do semestre, ' +
        `diga isso à pessoa e mande consultar o site da SUPAC (${SITE_SUPAC}); não use datas de outro semestre. ` +
        'Só leitura do que já foi publicado: não consulta a SUPAC nem o SIGAA ao vivo. Regras (prazos de trancamento, limites) estão nas resoluções, não aqui.',
      inputSchema: {
        semestre: z.string().trim().regex(TERM, 'Use o formato AAAA.N, por exemplo 2027.1.').optional().describe('Semestre no formato `AAAA.N` (ex.: `2027.1`). Sem ele, o semestre vigente.'),
        procedimento: z.string().trim().max(80).optional().describe('Texto para filtrar as linhas (ex.: `matrícula`, `trancamento`).'),
        incluirNaoLetivos: z.boolean().optional().describe('`true` inclui feriados e dias não letivos do semestre.'),
      },
    },
    async ({ semestre, procedimento, incluirNaoLetivos }) => {
      try {
        const c = await calendar.get(semestre);
        const events = (procedimento ? c.events.filter((e) => casaProcedimento(e, procedimento)) : c.events).map((e) => ({
          section: e.section,
          procedure: e.procedure,
          description: e.description,
          when: e.when,
          additionalWindows: e.additionalWindows,
          dateChanged: e.dateChanged,
          links: e.links,
        }));
        return json({
          term: c.document.term,
          publishedOn: c.document.publishedOn,
          sourceUrl: c.sourceUrl,
          publishedAt: c.publishedAt.toISOString(),
          keyDates: c.keyDates,
          events,
          ...(procedimento && events.length === 0
            ? { aviso: `Nenhuma linha do calendário ${c.document.term} casa com "${procedimento}". Procedimentos existentes: ${[...new Set(c.events.map((e) => e.procedure))].join('; ')}.` }
            : {}),
          ...(incluirNaoLetivos ? { nonTeachingDays: c.nonTeachingDays } : {}),
        });
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
          return falha(
            new Error(
              `Não há calendário acadêmico publicado${semestre ? ` para ${semestre}` : ''}. Diga isso à pessoa e mande consultar o site da SUPAC (${SITE_SUPAC}); não use datas de outro semestre.`,
            ),
          );
        }
        return falha(e);
      }
    },
  );
}
