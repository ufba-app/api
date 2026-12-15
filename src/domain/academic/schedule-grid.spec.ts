import { aulasDaSemana, conflitosDaEscolha, conflitosEntre, encaixe, type TurmaParaGrade } from './schedule-grid';

const t = (codigo: string, blocos: [number, string, string][], extra: Partial<TurmaParaGrade> = {}): TurmaParaGrade => ({
  turmaId: `${codigo}-1`,
  codigo,
  nome: `Nome ${codigo}`,
  turma: '01',
  local: 'ENG',
  blocos: blocos.map(([dia, inicio, fim]) => ({ dia, inicio, fim })),
  periodoLetivo: { inicio: '2027-03-15', fim: '2027-07-22' },
  ...extra,
});

const A = t('A', [[2, '18:30', '20:20'], [4, '18:30', '20:20']]);
const B = t('B', [[2, '20:20', '22:10']]); // encosta no fim de A, não bate
const C = t('C', [[4, '19:25', '21:15']]); // bate com A na quinta (19:25-20:20)
const D = t('D', [[3, '18:30', '20:20']]);

describe('conflitosEntre', () => {
  it('bate só onde as horas se sobrepõem no mesmo dia; encostar não é bater', () => {
    expect(conflitosEntre(A, B)).toEqual([]);
    expect(conflitosEntre(A, D)).toEqual([]);
    expect(conflitosEntre(A, C)).toEqual([{ a: { turmaId: 'A-1', codigo: 'A', turma: '01' }, b: { turmaId: 'C-1', codigo: 'C', turma: '01' }, dia: 4, inicio: '19:25', fim: '20:20' }]);
  });

  it('períodos letivos que não se encostam não batem; sem período, vale o mesmo semestre', () => {
    const ferias = t('F', [[2, '18:30', '20:20']], { periodoLetivo: { inicio: '2027-08-01', fim: '2027-08-31' } });
    expect(conflitosEntre(A, ferias)).toEqual([]);
    expect(conflitosEntre(A, t('G', [[2, '18:30', '20:20']], { periodoLetivo: null }))).toHaveLength(1);
  });
});

describe('escolha', () => {
  it('lista cada choque da escolha uma vez', () => {
    expect(conflitosDaEscolha([A, B, C, D])).toHaveLength(1);
    expect(conflitosDaEscolha([A, B, D])).toEqual([]);
  });

  it('diz se uma turma cabe e com quem bate', () => {
    expect(encaixe(D, [A, B])).toEqual({ cabe: true, conflitaCom: [] });
    expect(encaixe(C, [A, B])).toEqual({ cabe: false, conflitaCom: ['A'] });
  });

  it('a semana vem ordenada por dia e hora', () => {
    expect(aulasDaSemana([C, A, D]).map((a) => `${a.dia} ${a.inicio} ${a.codigo}`)).toEqual(['2 18:30 A', '3 18:30 D', '4 18:30 A', '4 19:25 C']);
  });
});
