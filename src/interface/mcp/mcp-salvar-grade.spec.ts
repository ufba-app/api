import type { GradeMontada, TurmaEscolhida } from '../../application/academic/schedule-builder';
import type { GradesSalvasService } from '../../application/academic/saved-grades.service';
import type { MontarGradeService } from '../../application/academic/schedule-builder';
import type { SemestreDaMatriculaService } from '../../application/calendar/enrollment-term';
import type { ConsultaService } from '../../application/live/consulta.service';
import type { DownloadLinks } from '../../application/live/download-links';
import type { EntregaService } from '../../application/live/entrega.service';
import type { McpPrincipal } from './mcp-ports';
import { McpUseCasesImpl } from './mcp-use-cases';

const p = { userId: 'u1', clientId: 'c1', permissions: new Set<string>() } as unknown as McpPrincipal;
const turma = (codigo: string, extra: Partial<TurmaEscolhida> = {}): TurmaEscolhida => ({
  turmaId: `${codigo}-1`, codigo, nome: `Disciplina ${codigo}`, turma: '01', local: 'PAF 1', horario: '24N12', carga: 68,
  natureza: 'obrigatoria', atrasada: false, blocos: [{ dia: 2, inicio: '18:30', fim: '20:20' }], ...extra,
});
const grade = (extra: Partial<GradeMontada> = {}): GradeMontada => ({
  periodo: '2027.1', ofertaPublicada: true, turmas: [turma('ENGC32')], naoEncontradas: [], aulas: [], conflitos: [], semConflitos: true, cargaTotal: 68,
  opcoesQueCabem: { obrigatorias: [], optativas: [], complementares: [], livres: [] }, semTurmaQueCaiba: [], avisos: [], ...extra,
});

function uc(g: GradeMontada) {
  const salvar = jest.fn(async () => ({ plan: { letter: 'A' }, todas: [], link: { url: 'https://meu.ufba.app/g/x', validUntil: 'v' } }));
  const impl = new McpUseCasesImpl(
    {} as ConsultaService, {} as DownloadLinks, {} as EntregaService, undefined,
    { janela: async () => ({ term: '2027.1', ultimaData: '2027-05-15' }) } as unknown as SemestreDaMatriculaService,
    undefined,
    { montar: async () => g } as unknown as MontarGradeService,
    { salvar } as unknown as GradesSalvasService,
  );
  return { impl, salvar };
}
let g: GradeMontada;
const input = { turmaIds: ['ENGC32-1'], descricao: 'Noites' };

describe('salvarGrade (MCP)', () => {
  it('guarda a cópia dos dados públicos da oferta, com a janela do semestre, e devolve o link', async () => {
    g = grade({ turmas: [turma('ENGC32'), turma('MATA01', { natureza: 'livre', carga: null, horario: null, blocos: [] })] });
    const { impl, salvar } = uc(g);
    const r = (await impl.salvarGrade(p, { ...input, letra: 'B' })) as { salva: boolean; avisos: string[] };
    expect(r.salva).toBe(true);
    expect(r.avisos).toEqual([expect.stringContaining('MATA01 está sem horário')]);
    expect(salvar).toHaveBeenCalledWith('u1', {
      term: '2027.1',
      description: 'Noites',
      letter: 'B',
      ultimaDataDaJanela: '2027-05-15',
      courses: [
        { code: 'ENGC32', name: 'Disciplina ENGC32', group: '01', schedule: '24N12', place: 'PAF 1', hours: 68, nature: 'Obrigatória', late: false, blocks: [{ weekday: 2, start: '18:30', end: '20:20' }] },
        { code: 'MATA01', name: 'Disciplina MATA01', group: '01', schedule: '', place: 'PAF 1', hours: 0, nature: 'Livre', late: false, blocks: [] },
      ],
    });
  });

  it('recusa grade com choque de horário, dizendo quais disciplinas, o dia e a hora', async () => {
    g = grade({ semConflitos: false, conflitos: [{ a: { turmaId: 'a', codigo: 'ENGC32', turma: '01' }, b: { turmaId: 'b', codigo: 'MATA01', turma: '01' }, dia: 2, inicio: '18:30', fim: '20:20' }] });
    const { impl, salvar } = uc(g);
    await expect(impl.salvarGrade(p, input)).rejects.toThrow('ENGC32 × MATA01 (segunda, 18:30-20:20)');
    expect(salvar).not.toHaveBeenCalled();
  });

  it.each([
    ['sem oferta publicada', { ofertaPublicada: false }, 'oferta'],
    ['turma fora da oferta', { naoEncontradas: ['zzz'] }, 'zzz'],
    ['nenhuma turma', { turmas: [] }, 'Nenhuma turma'],
    ['mesma disciplina duas vezes', { turmas: [turma('ENGC32'), turma('ENGC32', { turmaId: 'x', turma: '02' })] }, 'ENGC32'],
  ] as [string, Partial<GradeMontada>, string][])('recusa: %s', async (_n, extra, trecho) => {
    const { impl, salvar } = uc(grade(extra));
    await expect(impl.salvarGrade(p, input)).rejects.toThrow(trecho);
    expect(salvar).not.toHaveBeenCalled();
  });
});

describe('salvar_grade: entrada das turmas', () => {
  it('turma precisa de número ou turmaId; sem turmas nem turmaIds, erro claro', async () => {
    const { impl, salvar } = uc(grade());
    await expect(impl.salvarGrade(p, { descricao: 'x' })).rejects.toThrow('Informe `turmas`');
    await expect(impl.salvarGrade(p, { descricao: 'x', turmas: [{ disciplina: 'MATA63' }] })).rejects.toThrow('precisa de `turma`');
    expect(salvar).not.toHaveBeenCalled();
  });

  it('aceita turma por disciplina e número', async () => {
    const { impl, salvar } = uc(grade());
    await impl.salvarGrade(p, { descricao: 'x', turmas: [{ disciplina: 'ENGC32', turma: '01' }] });
    expect(salvar).toHaveBeenCalledTimes(1);
  });
});

describe('salvar_grade: limite da descrição no esquema da ferramenta', () => {
  async function chamar(descricao: string) {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
    const { buildMcpServer } = await import('./mcp-tools');
    const { StubMcpUseCases } = await import('./testing/stub-mcp');
    const server = buildMcpServer(new StubMcpUseCases(), { userId: 'u1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'teste', version: '0' });
    await Promise.all([server.connect(a), client.connect(b)]);
    return client.callTool({ name: 'salvar_grade', arguments: { turmas: [{ disciplina: 'ENGC32', turma: '01' }], descricao } });
  }

  it('aceita 40 caracteres (já aparados) e recusa 41, antes de chegar ao caso de uso', async () => {
    expect((await chamar(`  ${'a'.repeat(40)}  `)).isError).toBeFalsy();
    const r = await chamar('a'.repeat(41));
    expect(r.isError).toBe(true);
  });
});

describe('consultar_turmas com várias disciplinas (uma navegação do SIGAA)', () => {
  const t = (turmaId: string, turma: string) => ({ turmaId, turma, periodo: '2027.1', docentes: [], tipo: 'REGULAR', modalidade: 'Presencial', situacao: 'ABERTA', local: 'ENG', vagas: null, horario: null });
  const busca = (codigo: string, ...turmas: ReturnType<typeof t>[]) => ({ total: turmas.length, truncado: false, componentes: turmas.length ? [{ codigo, nome: `Nome ${codigo}`, turmas }] : [] });

  function com(buscas: ReturnType<typeof busca>[]) {
    const lote = jest.fn(async (_q: unknown, _c: unknown, fs: unknown[]) => fs.map((_, n) => buscas[n]));
    const unica = jest.fn();
    const impl = new McpUseCasesImpl({ consultarTurmasEmLote: lote, consultarTurmas: unica } as unknown as ConsultaService, {} as DownloadLinks, {} as EntregaService);
    return { impl, lote, unica };
  }

  it('uma chamada em lote, com o filtro da disciplina em cada busca e os demais filtros repetidos; o resultado vem junto', async () => {
    const { impl, lote, unica } = com([busca('MATA63', t('1', '01'), t('2', '02')), busca('ENGG55', t('3', '01')), busca('XXXX00')]);
    const r = (await impl.consultarTurmas(p, { periodo: '2027.1', geral: true, disciplinas: ['MATA63', 'ENGG55', 'XXXX00'] })) as { turmas: { total: number; truncado: boolean; componentes: { codigo: string; turmas: unknown[] }[] } };
    expect(unica).not.toHaveBeenCalled();
    expect(lote).toHaveBeenCalledWith(expect.anything(), undefined, [
      { periodo: '2027.1', geral: true, disciplina: 'MATA63' },
      { periodo: '2027.1', geral: true, disciplina: 'ENGG55' },
      { periodo: '2027.1', geral: true, disciplina: 'XXXX00' },
    ]);
    expect(r.turmas.total).toBe(3);
    expect(r.turmas.componentes.map((c) => [c.codigo, c.turmas.length])).toEqual([['MATA63', 2], ['ENGG55', 1]]);
  });

  it('sem `disciplinas`, segue a busca única de sempre; turma repetida entre buscas conta uma vez', async () => {
    const a = com([]);
    a.unica.mockResolvedValue(busca('MATA63', t('1', '01')));
    await a.impl.consultarTurmas(p, { disciplina: 'MATA63' });
    expect(a.unica).toHaveBeenCalledTimes(1);
    expect(a.lote).not.toHaveBeenCalled();

    const b = com([busca('MATA63', t('1', '01')), busca('MATA63', t('1', '01'), t('2', '02'))]);
    const r = (await b.impl.consultarTurmas(p, { disciplina: 'MATA63', disciplinas: ['MATA64'] })) as { turmas: { total: number } };
    expect(r.turmas.total).toBe(2);
  });
});
