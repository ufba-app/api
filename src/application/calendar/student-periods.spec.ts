import type { PublishedCalendarView } from './published-calendar';
import { studentPeriods } from './student-periods';

type Ev = PublishedCalendarView['events'][number];
const ev = (procedure: string, responsibles: string[], description: string, when: Ev['when'], additionalWindows: Ev['additionalWindows'] = []): Ev =>
  ({ section: procedure.toUpperCase(), procedure, responsibles, description, when, additionalWindows, dateChanged: false, links: [] }) as Ev;
const between = (start: string, end: string): Ev['when'] => ({ type: 'between', start, end });
const until = (date: string): Ev['when'] => ({ type: 'until', date });

/** Linhas reais do calendário 2027.1 (público), só as que importam aqui. */
const cal = (events: Ev[]): PublishedCalendarView =>
  ({
    document: { term: '2027.1', publishedOn: null },
    keyDates: { termStart: '2027-03-15', termEnd: '2027-07-22', progress25: '2027-04-10', progress50: '2027-05-10', progress75: '2027-06-10', internship: null },
    events,
    nonTeachingDays: [],
  }) as unknown as PublishedCalendarView;

const EST = ['Estudantes Grad'];
const matriculaWeb = ev('Matrícula', EST, 'Matrícula WEB SIGAA - Graduação', between('2027-02-24', '2027-02-26'));
const inscricaoDup = ev('Transferências caráter especial', EST, 'Inscrição em componentes curriculares - Graduação (Matrícula web)', between('2027-02-24', '2027-02-26'));
const resultado = ev('Matrícula', ['STI'], 'Divulgação dos resultados da Matrícula WEB', until('2027-03-08'));
const trancamento = ev('Trancamento', EST, 'Período para solicitação de trancamento de matrícula SIGAA', between('2027-04-14', '2027-05-15'));
const trancamentoPos = ev('Trancamento', ['Estudantes Pós'], 'Período para solicitação de trancamento de matrícula via SIPAC - Pós-Graduação', between('2027-04-14', '2027-05-15'));
const ajusteColegiado = ev('Planejamento', ['Colegiados e Departamentos'], '1º Ajuste: Turmas – Ajuste de turmas com foco nas inscrições em componentes', between('2027-03-01', '2027-03-03'));
const ingressantes = ev('Ingressantes', ['SUPAC e Colegiados'], 'Matrícula dos ingressantes nos PMI (todos os processos seletivos). 1ª chamada', until('2027-03-01'));
const posMatricula = ev('Matrícula Pós-Graduação Stricto Sensu', ['Estudantes Pós'], 'Matrícula WEB SIGAA - Pós-Graduação Stricto Sensu', between('2027-03-01', '2027-03-05'));
const transferencia = ev('Transferências caráter especial', EST, 'Período para candidato/aluno solicitar ao NAE/CARE transferência interna', between('2027-01-04', '2027-01-13'));
const semData = ev('Aproveitamento de Estudos', EST, 'Período para solicitação de aproveitamento de estudos direto no SIGAA', { type: 'undetermined', reason: 'tbd', text: 'A definir' });

const ALL = cal([matriculaWeb, inscricaoDup, resultado, trancamento, trancamentoPos, ajusteColegiado, ingressantes, posMatricula, transferencia, semData]);
const FULL = ['2027-01-01', '2027-07-31'] as const;
const by = (title: string, c = ALL, r: readonly [string, string] = FULL) => studentPeriods(c, r[0], r[1]).filter((p) => p.title === title);

describe('períodos do calendário acadêmico para o aluno de graduação', () => {
  it('matrícula web é faixa: um item por dia do primeiro ao último, com o período inteiro', () => {
    const itens = by('Matrícula web');
    expect(itens.map((i) => i.date)).toEqual(['2027-02-24', '2027-02-25', '2027-02-26']);
    expect(itens.every((i) => i.period.band && i.period.start === '2027-02-24' && i.period.end === '2027-02-26')).toBe(true);
  });

  it('o mesmo período repetido em outro procedimento não vira segunda faixa', () => {
    expect(studentPeriods(ALL, ...FULL).filter((p) => p.date === '2027-02-25')).toHaveLength(1);
  });

  it('trancamento é faixa e vale só os dias dentro do intervalo pedido', () => {
    const maio = by('Trancamento de matrícula', ALL, ['2027-05-01', '2027-05-31']);
    expect(maio.map((i) => i.date)).toEqual(Array.from({ length: 15 }, (_, k) => `2027-05-${String(k + 1).padStart(2, '0')}`));
    expect(maio[0]!.period).toEqual({ start: '2027-04-14', end: '2027-05-15', band: true });
  });

  it('"até 08/03" do resultado vira o dia 08/03, sem faixa', () => {
    expect(by('Resultado da matrícula')).toEqual([expect.objectContaining({ date: '2027-03-08', period: { start: '2027-03-08', end: '2027-03-08', band: false } })]);
  });

  it('período de vários dias que não é faixa aparece só no primeiro e no último dia', () => {
    expect(by('Pedir transferência').map((i) => i.date)).toEqual(['2027-01-04', '2027-01-13']);
  });

  it('o que não é do aluno de graduação não entra (pós, ingressantes, planejamento dos colegiados)', () => {
    const titulos = new Set(studentPeriods(ALL, ...FULL).map((p) => p.title));
    expect(titulos).toEqual(new Set(['Início das aulas', 'Fim do semestre', 'Matrícula web', 'Resultado da matrícula', 'Trancamento de matrícula', 'Pedir transferência']));
  });

  it('sem data ("a definir") não é desenhado', () => {
    expect(by('Aproveitamento de estudos')).toEqual([]);
  });

  it('início e fim do semestre entram como "Início das aulas" e "Fim do semestre"', () => {
    expect(by('Início das aulas').map((i) => i.date)).toEqual(['2027-03-15']);
    expect(by('Fim do semestre').map((i) => i.date)).toEqual(['2027-07-22']);
  });

  it('ids estáveis e únicos', () => {
    const ids = studentPeriods(ALL, ...FULL).map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(studentPeriods(ALL, ...FULL).map((p) => p.id));
  });

  it('rematrícula e matrícula extraordinária têm nome próprio', () => {
    const c = cal([
      ev('Matrícula', EST, 'Re-Matrícula WEB SIGAA', between('2027-03-09', '2027-03-11')),
      ev('Matrícula', EST, 'Matrícula Extraordinária WEB SIGAA', between('2027-03-22', '2027-03-24')),
      ev('Matrícula', ['STI'], 'Divulgação dos resultados da Re-Matrícula WEB', until('2027-03-19')),
    ]);
    expect(new Set(studentPeriods(c, ...FULL).map((p) => p.title))).toEqual(
      new Set(['Início das aulas', 'Fim do semestre', 'Rematrícula web', 'Matrícula extraordinária', 'Resultado da rematrícula']),
    );
  });
});
