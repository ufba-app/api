import { proximoSemestre } from './offer-history';

/** O fim da janela de um semestre (AAAA-MM-DD): a última data do período de trancamento do calendário acadêmico. */
export interface JanelaDoSemestre {
  term: string;
  ultimaData: string;
}

/** Só o que este módulo lê do contrato do calendário (estruturalmente compatível com `CalendarContract`). */
export interface CalendarioParaJanela {
  keyDates: { termEnd: string };
  events: { section: string; when: { type: string; date?: string; start?: string; end?: string } }[];
}

const semAcento = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

/**
 * Última data do período de trancamento (eventos cuja seção começa com "TRANCAMENTO"). Datas indeterminadas não contam. Sem
 * nenhum evento de trancamento com data, vale o fim do semestre.
 */
export function ultimaDataDaJanela(c: CalendarioParaJanela): string {
  const datas = c.events
    .filter((e) => semAcento(e.section).startsWith('TRANCAMENTO'))
    .map((e) => (e.when.type === 'between' ? e.when.end : e.when.type === 'undetermined' ? undefined : e.when.date))
    .filter((d): d is string => typeof d === 'string');
  return datas.length > 0 ? datas.reduce((a, b) => (a >= b ? a : b)) : c.keyDates.termEnd;
}

/**
 * O semestre da matrícula: o primeiro (em ordem) cuja janela ainda não passou; passadas todas, o seguinte ao último conhecido.
 * Sem nenhum calendário, `null` (quem chama usa outra regra).
 */
export function semestreDaMatricula(hoje: string, janelas: readonly JanelaDoSemestre[]): string | null {
  if (janelas.length === 0) return null;
  const ordenadas = [...janelas].sort((a, b) => (a.term < b.term ? -1 : a.term > b.term ? 1 : 0));
  const aberta = ordenadas.find((j) => j.ultimaData >= hoje);
  return aberta ? aberta.term : proximoSemestre(ordenadas[ordenadas.length - 1].term);
}
