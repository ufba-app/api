import type { Progress } from '../../domain/academic/progress';
import type { SemestreDaMatriculaService } from '../calendar/enrollment-term';
import type { ConsultaService } from '../live/consulta.service';
import type { TurmaOfertada, TurmasOfertadas } from '../ports/offered-classes';
import { AcademicNotReadyError } from './academic-reader';
import { MontarGradeService } from './schedule-builder';

const turma = (id: string, n: string, codigo: string, blocos: [number, string, string][]): TurmaOfertada => ({
  turmaId: id,
  turma: n,
  periodo: '2027.1',
  docentes: [],
  tipo: 'REGULAR',
  modalidade: 'Presencial',
  situacao: 'ABERTA',
  local: 'ENG',
  vagas: null,
  horario: { codigo: codigo, periodoLetivo: { inicio: '2027-03-15', fim: '2027-07-22' }, blocos: blocos.map(([dia, inicio, fim]) => ({ dia, inicio, fim })) },
});
const seg = [2, '18:30', '20:20'] as [number, string, string];
const qua = [4, '18:30', '20:20'] as [number, string, string];
const ter = [3, '10:40', '12:30'] as [number, string, string];

const oferta: TurmasOfertadas = {
  total: 5,
  truncado: false,
  componentes: [
    { codigo: 'A1', nome: 'Alfa', turmas: [turma('a-1', '01', '24N12', [seg, qua])] },
    { codigo: 'B1', nome: 'Beta', turmas: [turma('b-1', '01', '24N12', [seg]), turma('b-2', '02', '3M34', [ter])] },
    { codigo: 'C1', nome: 'Gama (bate sempre)', turmas: [turma('c-1', '01', '2N12', [seg])] },
    { codigo: 'D1', nome: 'Delta (bloqueada)', turmas: [turma('d-1', '01', '3M34', [ter])] },
  ],
};
const cp = (code: string, nature: string, state: string, extra = {}) => ({ code, name: code, hours: 60, nature, term: 4, state, via: [], missingPrerequisites: [], prerequisiteUnverifiable: false, late: false, toRedo: false, ...extra });
const progresso = {
  sameCurriculum: true,
  required: [cp('A1', 'REQUIRED', 'AVAILABLE'), cp('B1', 'REQUIRED', 'AVAILABLE'), cp('C1', 'REQUIRED', 'AVAILABLE'), cp('D1', 'REQUIRED', 'BLOCKED', { missingPrerequisites: ['X9'] })],
  electives: [],
  complementary: [],
  hours: { required: { remaining: 0 }, elective: { remaining: 0 }, complementary: { remaining: 0 } },
  simulation: { assumed: [], ignored: [] },
} as unknown as Progress;

const montar = (o: { oferta?: TurmasOfertadas; progress?: Progress | Error } = {}) =>
  new MontarGradeService(
    { consultarTurmasEmLote: async (_q: unknown, _c: unknown, fs: unknown[]) => fs.map(() => o.oferta ?? oferta) } as unknown as ConsultaService,
    { progress: async () => (o.progress instanceof Error ? Promise.reject(o.progress) : { progress: o.progress ?? progresso }) },
    { resolver: async () => '2027.1' } as unknown as SemestreDaMatriculaService,
  );
const quem = { userId: 'u1' };

describe('MontarGradeService', () => {
  it('uma escolha sem choque: semana, carga e o que ainda cabe', async () => {
    const g = await montar().montar(quem, undefined, ['a-1']);
    expect(g).toMatchObject({ periodo: '2027.1', ofertaPublicada: true, semConflitos: true, cargaTotal: 60, naoEncontradas: [] });
    expect(g.turmas).toEqual([{ turmaId: 'a-1', codigo: 'A1', nome: 'Alfa', turma: '01', local: 'ENG', horario: '24N12', carga: 60, natureza: 'obrigatoria', atrasada: false, blocos: [{ dia: 2, inicio: '18:30', fim: '20:20' }, { dia: 4, inicio: '18:30', fim: '20:20' }] }]);
    expect(g.aulas.map((a) => `${a.dia} ${a.inicio} ${a.codigo}`)).toEqual(['2 18:30 A1', '4 18:30 A1']);
    // B1 só cabe pela turma 02 (a 01 bate com A1); C1 bate sempre; D1 está bloqueada e não é opção.
    expect(g.opcoesQueCabem.obrigatorias.map((o) => [o.codigo, o.turmas.map((t) => t.turmaId)])).toEqual([['B1', ['b-2']]]);
    expect(g.semTurmaQueCaiba).toEqual([{ codigo: 'C1', nome: 'Gama (bate sempre)' }]);
  });

  it('natureza, atraso e blocos de cada turma escolhida; fora da estrutura do curso é livre', async () => {
    const prog = { ...progresso, required: [cp('A1', 'REQUIRED', 'AVAILABLE', { late: true }), ...progresso.required.slice(1)], electives: [cp('B1', 'ELECTIVE', 'AVAILABLE')] } as unknown as Progress;
    const g = await montar({ progress: prog }).montar(quem, undefined, ['a-1', 'b-2']);
    expect(g.turmas.map((t) => [t.codigo, t.natureza, t.atrasada])).toEqual([['A1', 'obrigatoria', true], ['B1', 'optativa', false]]);
    expect(g.turmas[1].blocos).toEqual([{ dia: 3, inicio: '10:40', fim: '12:30' }]);
    const sem = await montar({ progress: new AcademicNotReadyError('NEVER_IMPORTED') }).montar(quem, undefined, ['a-1']);
    expect(sem.turmas[0]).toMatchObject({ natureza: 'livre', atrasada: false });
  });

  it('simulação: repassa o que assumir, marca o que depende dela e avisa', async () => {
    const pedidos: (readonly string[] | undefined)[] = [];
    const prog = {
      ...progresso,
      required: [cp('A1', 'REQUIRED', 'AVAILABLE', { simulated: true }), ...progresso.required.slice(1).map((c) => (c.code === 'B1' ? { ...c, simulated: true } : c))],
      simulation: { assumed: ['MAT9'], ignored: ['ZZZ1'] },
    } as unknown as Progress;
    const svc = new MontarGradeService(
      { consultarTurmasEmLote: async (_q: unknown, _c: unknown, fs: unknown[]) => fs.map(() => oferta) } as unknown as ConsultaService,
      { progress: async (_u: string, assume?: readonly string[]) => (pedidos.push(assume), { progress: prog }) },
      { resolver: async () => '2027.1' } as unknown as SemestreDaMatriculaService,
    );
    const g = await svc.montar(quem, undefined, ['a-1'], ['MAT9', 'ZZZ1']);
    expect(pedidos).toEqual([['MAT9', 'ZZZ1']]);
    expect(g.simulacao).toEqual({ assumidas: ['MAT9'], ignoradas: ['ZZZ1'] });
    expect(g.avisos).toEqual(expect.arrayContaining([expect.stringContaining('SIMULAÇÃO: assumindo aprovação em MAT9'), expect.stringContaining('A1 só vale(m) se a pessoa for aprovada em MAT9'), expect.stringContaining('Não foi possível assumir aprovação em ZZZ1')]));
    expect(g.opcoesQueCabem.obrigatorias.find((o) => o.codigo === 'B1')).toMatchObject({ dependeDeSimulacao: true });
  });

  it('sem simulação, não há campo simulacao nem aviso de simulação', async () => {
    const g = await montar().montar(quem, undefined, ['a-1']);
    expect(g.simulacao).toBeUndefined();
    expect(g.avisos.join(' ')).not.toContain('SIMULAÇÃO');
  });

  describe('conferência ao vivo por código da disciplina', () => {
  const foraTurma = (id: string, numero: string, blocos: [number, string, string][]) => turma(id, numero, '3M34', blocos);
  const porCodigo: Record<string, TurmasOfertadas> = {
    MATA63: { total: 2, truncado: false, componentes: [{ codigo: 'MATA63', nome: 'Engenharia de Software II', turmas: [foraTurma('900', '01', [ter]), foraTurma('901', '02', [qua])] }] },
    ENGG55: { total: 1, truncado: false, componentes: [{ codigo: 'ENGG55', nome: 'Redes Industriais', turmas: [foraTurma('910', '01', [[5, '18:30', '20:20']])] }] },
  };
  const servico = () => {
    const lotes: { disciplina?: string; geral?: boolean; periodo?: string }[][] = [];
    const svc = new MontarGradeService(
      {
        consultarTurmasEmLote: async (_q: unknown, _c: unknown, fs: { disciplina?: string; geral?: boolean; periodo?: string }[]) => (
          lotes.push(fs),
          fs.map((f) => (f.disciplina ? (porCodigo[f.disciplina] ?? { total: 0, truncado: false, componentes: [] }) : oferta))
        ),
        verTurma: async (_q: unknown, _c: unknown, id: string) => {
          if (id !== '910') throw new Error('não achou');
          return { turmaId: '910', periodo: '2027.1', periodoLetivo: null, componente: { codigo: 'ENGG55', nome: 'Redes Industriais' }, turma: '01', tipo: 'REGULAR', cargaHoraria: 60, capacidade: 40, local: 'ENG', horario: null, docentes: [], vagasReservadas: [] };
        },
      } as unknown as ConsultaService,
      { progress: async () => ({ progress: progresso }) },
      { resolver: async () => '2027.1' } as unknown as SemestreDaMatriculaService,
    );
    return { svc, lotes };
  };

  it('uma navegação só: a busca do curso e uma busca por disciplina (com filtro, geral, no período)', async () => {
    const { svc, lotes } = servico();
    await svc.montar(quem, undefined, ['900', '910'], [], new Map([['900', 'mata63'], ['910', 'ENGG55']]), [{ disciplina: 'MATA63', turma: '02' }]);
    expect(lotes).toEqual([[{ periodo: '2027.1' }, { periodo: '2027.1', disciplina: 'MATA63', geral: true }, { periodo: '2027.1', disciplina: 'ENGG55', geral: true }]]);
  });

  it('"turma 01" é resolvida DENTRO da disciplina: o mesmo número em outra disciplina não confunde', async () => {
    const { svc } = servico();
    const g = await svc.montar(quem, undefined, [], [], new Map(), [{ disciplina: 'MATA63', turma: '01' }, { disciplina: 'ENGG55', turma: '1' }]);
    expect(g.naoEncontradas).toEqual([]);
    expect(g.turmas.map((t) => [t.turmaId, t.codigo, t.turma])).toEqual([['900', 'MATA63', '01'], ['910', 'ENGG55', '01']]);
  });

  it('turma que não existe na disciplina (ou disciplina sem oferta) vira não encontrada, com aviso', async () => {
    const { svc } = servico();
    const g = await svc.montar(quem, undefined, [], [], new Map(), [{ disciplina: 'MATA63', turma: '09' }, { disciplina: 'XXXX00', turma: '01' }]);
    expect(g.naoEncontradas).toEqual(['MATA63 turma 09', 'XXXX00 turma 01']);
    expect(g.avisos).toEqual(expect.arrayContaining([expect.stringContaining('Não achei no SIGAA')]));
  });

  it('o código informado tem que ser o da turma: id de uma disciplina com o código de outra é recusado', async () => {
    const { svc } = servico();
    const g = await svc.montar(quem, undefined, ['910'], [], new Map([['910', 'MATA63']]));
    expect(g.turmas).toEqual([]);
    expect(g.avisos).toEqual(expect.arrayContaining([expect.stringContaining('A turma 910 é de ENGG55, não de MATA63')]));
  });
});

describe('turma de outro curso e busca da oferta', () => {
  const painel = (id: string, periodo: string, codigo = 'FORA1') => ({
    turmaId: id, periodo, periodoLetivo: null, componente: { codigo, nome: 'Disciplina de outro curso' }, turma: '01', tipo: 'REGULAR', cargaHoraria: 60, capacidade: 40,
    local: 'ICS', horario: { codigo: '3M34', periodoLetivo: null, blocos: [{ dia: 3, inicio: '10:40', fim: '12:30' }] }, docentes: [], vagasReservadas: [],
  });
  const comPainel = (paineis: Record<string, unknown>) => {
    const filtros: unknown[] = [];
    const svc = new MontarGradeService(
      { consultarTurmasEmLote: async (_q: unknown, _c: unknown, fs: unknown[]) => (filtros.push(...fs), fs.map(() => oferta)), verTurma: async (_q: unknown, _c: unknown, id: string) => { if (!paineis[id]) throw new Error('não achou'); return paineis[id]; } } as unknown as ConsultaService,
      { progress: async () => ({ progress: progresso }) },
      { resolver: async () => '2027.1' } as unknown as SemestreDaMatriculaService,
    );
    return { svc, filtros };
  };

  it('a oferta é buscada no curso da pessoa, com período e SEM busca geral (a geral sem filtro voltava vazia)', async () => {
    const { svc, filtros } = comPainel({});
    await svc.montar(quem, undefined, ['a-1']);
    expect(filtros).toEqual([{ periodo: '2027.1' }]);
  });

  it('turma de outro curso entra pelo painel, vale na grade e conta no choque de horário', async () => {
    const { svc } = comPainel({ '777': painel('777', '2027.1') });
    const g = await svc.montar(quem, undefined, ['a-1', '777']);
    expect(g.naoEncontradas).toEqual([]);
    expect(g.turmas.map((t) => [t.turmaId, t.codigo, t.horario])).toEqual([['a-1', 'A1', '24N12'], ['777', 'FORA1', '3M34']]);
    expect(g.aulas.some((a) => a.codigo === 'FORA1' && a.dia === 3)).toBe(true);
    expect(g.semConflitos).toBe(true);
  });

  it('turma de outro curso que bate com a escolha aparece como choque', async () => {
    const { svc } = comPainel({ '778': { ...painel('778', '2027.1', 'FORA2'), horario: { codigo: '24N12', periodoLetivo: null, blocos: [{ dia: 2, inicio: '18:30', fim: '20:20' }] } } });
    const g = await svc.montar(quem, undefined, ['a-1', '778']);
    expect(g.semConflitos).toBe(false);
  });

  it('turma de OUTRO semestre (passado ou futuro) continua recusada, com aviso; id que não existe também', async () => {
    const { svc } = comPainel({ '555': painel('555', '2026.1') });
    const g = await svc.montar(quem, undefined, ['a-1', '555', '999']);
    expect(g.naoEncontradas).toEqual(['555', '999']);
    expect(g.turmas.map((t) => t.turmaId)).toEqual(['a-1']);
    expect(g.avisos).toEqual(expect.arrayContaining([expect.stringContaining('A turma 555 não é de 2027.1')]));
  });
});

  it('duas turmas que batem: lista o choque com as disciplinas, dia e hora', async () => {
    const g = await montar().montar(quem, undefined, ['a-1', 'b-1']);
    expect(g.semConflitos).toBe(false);
    expect(g.conflitos).toEqual([expect.objectContaining({ dia: 2, inicio: '18:30', fim: '20:20', a: expect.objectContaining({ codigo: 'A1' }), b: expect.objectContaining({ codigo: 'B1' }) })]);
  });

  it('avisa turma desconhecida, disciplina repetida e bloqueada escolhida', async () => {
    const g = await montar().montar(quem, undefined, ['b-1', 'b-2', 'd-1', 'zzz']);
    expect(g.naoEncontradas).toEqual(['zzz']);
    expect(g.avisos).toEqual(expect.arrayContaining([expect.stringContaining('mesma disciplina'), expect.stringContaining('D1 está bloqueada: faltam X9'), expect.stringContaining('zzz')]));
  });

  it('sem histórico importado: avisa, e a carga fica desconhecida', async () => {
    const g = await montar({ progress: new AcademicNotReadyError('NEVER_IMPORTED') }).montar(quem, undefined, ['a-1']);
    expect(g.cargaTotal).toBeNull();
    expect(g.avisos[0]).toContain('importou o seu histórico');
  });

  it('sem oferta publicada, só avisa', async () => {
    const g = await montar({ oferta: { total: 0, truncado: false, componentes: [] } }).montar(quem, undefined, ['a-1']);
    expect(g).toMatchObject({ ofertaPublicada: false, turmas: [], aulas: [] });
    expect(g.avisos).toEqual(['Ainda não há oferta de turmas publicada para 2027.1.']);
  });
});
