/**
 * Grade de horário: choques entre turmas e o que ainda cabe numa escolha. Puro, sem rede. Os blocos são os que `consultar_turmas`
 * devolve (dia 1 domingo ... 7 sábado; hora "HH:mm" da Bahia).
 */

export interface BlocoDia {
  dia: number;
  inicio: string;
  fim: string;
}

export interface TurmaParaGrade {
  turmaId: string;
  codigo: string;
  nome: string;
  turma: string;
  local: string;
  blocos: readonly BlocoDia[];
  /** Período letivo da turma (AAAA-MM-DD); nulo quando o SIGAA não o traz. */
  periodoLetivo: { inicio: string; fim: string } | null;
}

export interface AulaDaGrade {
  dia: number;
  inicio: string;
  fim: string;
  turmaId: string;
  codigo: string;
  nome: string;
  turma: string;
  local: string;
}

export interface Conflito {
  a: { turmaId: string; codigo: string; turma: string };
  b: { turmaId: string; codigo: string; turma: string };
  dia: number;
  inicio: string;
  fim: string;
}

const ref = (t: TurmaParaGrade) => ({ turmaId: t.turmaId, codigo: t.codigo, turma: t.turma });

/** Os períodos letivos se encostam? Sem período em um dos lados, vale que sim (mesmo semestre). */
function periodosSeEncostam(a: TurmaParaGrade, b: TurmaParaGrade): boolean {
  if (!a.periodoLetivo || !b.periodoLetivo) return true;
  return a.periodoLetivo.inicio <= b.periodoLetivo.fim && b.periodoLetivo.inicio <= a.periodoLetivo.fim;
}

/** Onde duas turmas batem: cada trecho em que o mesmo dia tem horas em comum (e os períodos letivos se encostam). */
export function conflitosEntre(a: TurmaParaGrade, b: TurmaParaGrade): Conflito[] {
  if (!periodosSeEncostam(a, b)) return [];
  const out: Conflito[] = [];
  for (const x of a.blocos) {
    for (const y of b.blocos) {
      if (x.dia !== y.dia) continue;
      const inicio = x.inicio > y.inicio ? x.inicio : y.inicio;
      const fim = x.fim < y.fim ? x.fim : y.fim;
      if (inicio < fim) out.push({ a: ref(a), b: ref(b), dia: x.dia, inicio, fim });
    }
  }
  return out;
}

/** Todos os choques dentro de uma escolha (cada par uma vez). */
export function conflitosDaEscolha(turmas: readonly TurmaParaGrade[]): Conflito[] {
  const out: Conflito[] = [];
  for (let i = 0; i < turmas.length; i++) for (let j = i + 1; j < turmas.length; j++) out.push(...conflitosEntre(turmas[i], turmas[j]));
  return out;
}

/** Cabe na escolha? Se não, com quais disciplinas (códigos) ela bate. */
export function encaixe(turma: TurmaParaGrade, escolha: readonly TurmaParaGrade[]): { cabe: boolean; conflitaCom: string[] } {
  const com = [...new Set(escolha.filter((e) => conflitosEntre(turma, e).length > 0).map((e) => e.codigo))];
  return { cabe: com.length === 0, conflitaCom: com };
}

/** As aulas da semana, em ordem de dia e hora. */
export function aulasDaSemana(turmas: readonly TurmaParaGrade[]): AulaDaGrade[] {
  return turmas
    .flatMap((t) => t.blocos.map((b) => ({ dia: b.dia, inicio: b.inicio, fim: b.fim, turmaId: t.turmaId, codigo: t.codigo, nome: t.nome, turma: t.turma, local: t.local })))
    .sort((x, y) => x.dia - y.dia || (x.inicio < y.inicio ? -1 : x.inicio > y.inicio ? 1 : 0));
}
