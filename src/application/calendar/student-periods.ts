import type { PublishedCalendarView } from './published-calendar';

/** Um período do calendário acadêmico que interessa ao aluno de GRADUAÇÃO, num dia dele. */
export interface StudentPeriodDay {
  /** AAAA-MM-DD */
  date: string;
  id: string;
  /** Nome curto, como o aluno fala ("Matrícula web", "Resultado da matrícula"). */
  title: string;
  /** O período inteiro. `band`: a tela o desenha como faixa contínua (um item por dia, do primeiro ao último). */
  period: { start: string; end: string; band: boolean };
}

type Window = { start: string; end: string };
type CalendarEvent = PublishedCalendarView['events'][number];

const DAY_MS = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const MAX_BAND_DAYS = 70;

/** Só o que o aluno de graduação faz ("Estudantes Grad") e a divulgação do resultado da matrícula (do STI, mas é o que ele espera). */
function forStudent(e: CalendarEvent): boolean {
  return e.responsibles.includes('Estudantes Grad') || (/^matr[ií]cula$/i.test(e.procedure) && /divulga/i.test(e.description));
}

/** Matrícula web (matrícula, rematrícula, extraordinária) e trancamento: faixa contínua do primeiro ao último dia. */
function isBand(e: CalendarEvent): boolean {
  if (e.procedure === 'Trancamento') return /trancamento/i.test(e.description);
  return (
    e.procedure === 'Matrícula' &&
    /matr[ií]cula/i.test(e.description) &&
    /web|sigaa/i.test(e.description) &&
    !/tranc|divulga|processamento/i.test(e.description)
  );
}

/** Nomes do calendário como o aluno fala (o texto original é longo e técnico). A primeira regra que casa vale. */
const TITLES: Array<[RegExp, string]> = [
  [/^Divulga[çc][ãa]o dos resultados da Re-?Matr[ií]cula/i, 'Resultado da rematrícula'],
  [/^Divulga[çc][ãa]o dos resultados da Matr[ií]cula/i, 'Resultado da matrícula'],
  [/Matr[ií]cula Extraordin[áa]ria/i, 'Matrícula extraordinária'],
  [/Re-?Matr[ií]cula|Rematr[ií]cula/i, 'Rematrícula web'],
  [/^Matr[ií]cula WEB SIGAA|Matr[ií]cula web\)?$/i, 'Matrícula web'],
  [/trancamento/i, 'Trancamento de matrícula'],
  [/Intern[ií]vel/i, 'Pedir internível'],
  [/reingresso imediato/i, 'Reingresso imediato: pedir'],
  [/aproveitamento de estudos/i, 'Aproveitamento de estudos'],
  [/Pr[ée]-matr[ií]cula.*BI-?CPL/i, 'Pré-matrícula BI → CPL'],
  [/transi[çc][ãa]o.*BI|egressos dos BIs/i, 'Inscrição BI → CPL'],
  [/transfer[êe]ncia/i, 'Pedir transferência'],
];
const titleOf = (e: CalendarEvent) => TITLES.find(([rx]) => rx.test(e.description))?.[1] ?? e.description.slice(0, 60);

/** Janelas com data do evento: dia, intervalo e "até/a partir de" (que viram o próprio dia); sem data não desenha. */
function windowsOf(e: CalendarEvent): Window[] {
  const w = e.when;
  const main: Window | null =
    w.type === 'between' ? { start: w.start, end: w.end } : w.type === 'on' || w.type === 'until' || w.type === 'from' ? { start: w.date, end: w.date } : null;
  return [...(main ? [main] : []), ...e.additionalWindows.map((x) => ({ start: x.start, end: x.end }))];
}

/**
 * Os períodos do calendário acadêmico de UM semestre que interessam ao aluno de graduação, nos dias de `from` a `to`. Faixa
 * (`band`): um item por dia do período. Os outros períodos de vários dias: só o primeiro e o último dia. O mesmo período repetido
 * em outra linha do calendário (outro procedimento) conta uma vez só.
 */
export function studentPeriods(c: PublishedCalendarView, from: string, to: string): StudentPeriodDay[] {
  const out: StudentPeriodDay[] = [];
  const term = c.document.term;
  const push = (key: string, title: string, w: Window, band: boolean) => {
    const multi = w.start !== w.end;
    const days = !multi ? [w.start] : band ? range(w.start, w.end) : [w.start, w.end];
    for (const date of days) {
      if (date < from || date > to) continue;
      out.push({ date, id: `academic:${term}:${key}:${date}`, title, period: { start: w.start, end: w.end, band: band && multi } });
    }
  };
  push('term-start', 'Início das aulas', { start: c.keyDates.termStart, end: c.keyDates.termStart }, false);
  push('term-end', 'Fim do semestre', { start: c.keyDates.termEnd, end: c.keyDates.termEnd }, false);

  const students = c.events.filter(forStudent);
  const bandKeys = new Set<string>();
  for (const e of students) if (isBand(e)) for (const w of windowsOf(e)) if (w.start !== w.end) bandKeys.add(`${w.start}|${w.end}`);
  const seen = new Set<string>();
  students.forEach((e, i) => {
    const band = isBand(e);
    windowsOf(e).forEach((w, j) => {
      if (!isIso(w.start) || !isIso(w.end) || w.start > w.end) return;
      const key = `${w.start}|${w.end}`;
      // O mesmo período em outra linha (outro procedimento): uma vez só.
      if (!band && w.start !== w.end && bandKeys.has(key)) return;
      const dedupe = `${band ? 'b' : 'p'}|${titleOf(e)}|${key}`;
      if (seen.has(dedupe)) return;
      seen.add(dedupe);
      push(`${i}-${j}`, titleOf(e), w, band);
    });
  });
  return out;
}

const isIso = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

function range(start: string, end: string): string[] {
  const days: string[] = [];
  for (let d = start; d <= end && days.length < MAX_BAND_DAYS; d = addDays(d, 1)) days.push(d);
  return days;
}
