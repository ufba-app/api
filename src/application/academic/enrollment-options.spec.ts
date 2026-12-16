import type { Progress } from '../../domain/academic/progress';
import type { SemestreDaMatriculaService } from '../calendar/enrollment-term';
import type { ConsultaService } from '../live/consulta.service';
import type { TurmasOfertadas } from '../ports/offered-classes';
import { AcademicNotReadyError } from './academic-reader';
import { OpcoesDeMatriculaService } from './enrollment-options';

const turma = { turmaId: '1', turma: '01', periodo: '2027.1', docentes: [], tipo: 'REGULAR', modalidade: 'Presencial', situacao: 'ABERTA', local: 'ENG', vagas: null, horario: null };
const oferta = (total = 1, truncado = false): TurmasOfertadas => ({
  total,
  truncado,
  componentes: total ? [{ codigo: 'ENGC32', nome: 'ANÁLISE DE CIRCUITOS I', turmas: [turma] }] : [],
});
const progresso = {
  sameCurriculum: true,
  required: [{ code: 'ENGC32', name: 'ANÁLISE DE CIRCUITOS I', hours: 60, nature: 'REQUIRED', term: 4, state: 'AVAILABLE', via: [], missingPrerequisites: [], prerequisiteUnverifiable: false, late: false, toRedo: false }],
  electives: [],
  complementary: [],
  hours: { required: { remaining: 600 }, elective: { remaining: 240 }, complementary: { remaining: 60 } },
  simulation: { assumed: [], ignored: [] },
} as unknown as Progress;

const montar = (o: { oferta?: TurmasOfertadas; progress?: Progress | Error; alvo?: string | null }) => {
  const periodos: unknown[] = [];
  const consulta = {
    consultarTurmas: async (_q: unknown, _c: unknown, f: { periodo?: string }) => {
      periodos.push(f.periodo);
      return o.oferta ?? oferta();
    },
  } as unknown as ConsultaService;
  const leitor = { progress: async () => (o.progress instanceof Error ? Promise.reject(o.progress) : { progress: o.progress ?? progresso }) };
  const semestre = { resolver: async () => (o.alvo === undefined ? '2027.1' : o.alvo) } as unknown as SemestreDaMatriculaService;
  return { servico: new OpcoesDeMatriculaService(consulta, leitor, semestre), periodos };
};
const quem = { userId: 'u1' };

describe('OpcoesDeMatriculaService: bloqueio por matéria em curso', () => {
  const comp = (code: string, state: string, extra = {}) => ({ code, name: code, hours: 60, nature: 'REQUIRED', term: 4, state, via: [], missingPrerequisites: [], prerequisiteUnverifiable: false, late: false, toRedo: false, ...extra });
  const prog = (assumed: string[] = []) =>
    ({ ...progresso, required: [comp('ENGC31', 'ENROLLED'), comp('ENGC32', 'BLOCKED', { missingPrerequisites: ['ENGC31'] }), comp('ENGC40', 'BLOCKED', { missingPrerequisites: ['ENGC99'] })], simulation: { assumed, ignored: [] } }) as unknown as Progress;
  const ofertaDois = (): TurmasOfertadas => ({ total: 2, truncado: false, componentes: [{ codigo: 'ENGC32', nome: 'A', turmas: [turma] }, { codigo: 'ENGC40', nome: 'B', turmas: [turma] }] });

  it('sem simulação, avisa que ENGC32 só está bloqueada por matéria em curso e manda perguntar à pessoa', async () => {
    const { servico } = montar({ oferta: ofertaDois(), progress: prog() });
    const r = await servico.opcoes(quem);
    const aviso = r.avisos.find((a) => a.includes('CURSA AGORA'));
    expect(aviso).toContain('ENGC32 depende(m) de ENGC31');
    expect(aviso).not.toContain('ENGC40'); // bloqueada por outra coisa, não pela matéria em curso
    expect(aviso).toContain('PERGUNTE');
  });

  it('com simulação pedida, não repete o aviso de pergunta', async () => {
    const { servico } = montar({ oferta: ofertaDois(), progress: prog(['ENGC31']) });
    expect((await servico.opcoes(quem, undefined, undefined, ['ENGC31'])).avisos.some((a) => a.includes('CURSA AGORA'))).toBe(false);
  });
});

describe('OpcoesDeMatriculaService: simulação', () => {
  it('repassa o que assumir ao progresso, marca as opções simuladas e explica no aviso e em `simulacao`', async () => {
    const pedidos: unknown[] = [];
    const prog = {
      ...progresso,
      required: [{ ...(progresso as unknown as { required: object[] }).required[0], simulated: true }],
      simulation: { assumed: ['ENGC31'], ignored: [] },
    } as unknown as Progress;
    const consulta = { consultarTurmas: async () => oferta() } as unknown as ConsultaService;
    const leitor = { progress: async (_u: string, a?: readonly string[]) => (pedidos.push(a), { progress: prog }) };
    const servico = new OpcoesDeMatriculaService(consulta, leitor, { resolver: async () => '2027.1' } as unknown as SemestreDaMatriculaService);
    const r = await servico.opcoes(quem, undefined, undefined, ['ENGC31']);
    expect(pedidos).toEqual([['ENGC31']]);
    expect(r.simulacao).toEqual({ assumidas: ['ENGC31'], ignoradas: [] });
    expect(r.obrigatorias[0]).toMatchObject({ codigo: 'ENGC32', dependeDeSimulacao: true });
    expect(r.avisos[0]).toContain('SIMULAÇÃO: assumindo aprovação em ENGC31');
  });

  it('sem `assumirAprovadas`, nada de simulação', async () => {
    const { servico } = montar({});
    const r = await servico.opcoes(quem);
    expect(r.simulacao).toBeUndefined();
    expect(r.obrigatorias[0].dependeDeSimulacao).toBe(false);
  });
});

describe('OpcoesDeMatriculaService', () => {
  it('busca no semestre da matrícula e devolve as opções por natureza com as horas que faltam', async () => {
    const { servico, periodos } = montar({});
    const r = await servico.opcoes(quem);
    expect(periodos).toEqual(['2027.1']);
    expect(r).toMatchObject({ periodo: '2027.1', ofertaPublicada: true, avisos: [], horasQueFaltam: { obrigatorias: 600, optativas: 240, complementares: 60 } });
    expect(r.obrigatorias.map((o) => o.codigo)).toEqual(['ENGC32']);
  });

  it('com `natureza`, só esse grupo vem preenchido', async () => {
    const { servico } = montar({});
    expect((await servico.opcoes(quem, undefined, 'optativa')).obrigatorias).toEqual([]);
    expect((await servico.opcoes(quem, undefined, 'obrigatoria')).obrigatorias.map((o) => o.codigo)).toEqual(['ENGC32']);
  });

  it('sem oferta publicada, só avisa', async () => {
    const r = await montar({ oferta: oferta(0) }).servico.opcoes(quem);
    expect(r).toMatchObject({ periodo: '2027.1', ofertaPublicada: false, obrigatorias: [], horasQueFaltam: null });
    expect(r.avisos).toEqual(['Ainda não há oferta de turmas publicada para 2027.1.']);
  });

  it('sem histórico importado, avisa e deixa tudo como livre, não verificado', async () => {
    const r = await montar({ progress: new AcademicNotReadyError('NEVER_IMPORTED') }).servico.opcoes(quem);
    expect(r.horasQueFaltam).toBeNull();
    expect(r.livres.map((o) => o.codigo)).toEqual(['ENGC32']);
    expect(r.avisos[0]).toContain('importou o seu histórico');
  });

  it('sem calendário, pede o semestre padrão do SIGAA e avisa se a oferta foi cortada', async () => {
    const { servico, periodos } = montar({ alvo: null, oferta: oferta(1, true) });
    const r = await servico.opcoes(quem);
    expect(periodos).toEqual([undefined]);
    expect(r.periodo).toBe('2027.1');
    expect(r.avisos.some((a) => a.includes('cortada'))).toBe(true);
  });
});
