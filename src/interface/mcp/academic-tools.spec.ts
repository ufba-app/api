import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { InMemoryAcademic, curriculumOf, perfectTranscript } from '../../../test/support/academic-fake';
import { FakeCatalogSource, InMemoryCatalog } from '../../../test/support/catalog-fake';
import { AcademicNotReadyError, AcademicReader, ComponentNotFoundError } from '../../application/academic/academic-reader';
import { CatalogService } from '../../application/academic/catalog.service';
import type { TranscriptContract } from '../../application/academic/transcript/contract';
import type { CatalogComponent, CatalogProgram } from '../../application/ports/catalog';
import { FERRAMENTAS_ACADEMICAS } from './academic-tools';
import type { McpAcademic, McpPrincipal, McpUseCases } from './mcp-ports';
import { buildMcpServer } from './mcp-tools';

const P: McpPrincipal = { userId: 'u1', baseUrl: 'http://srv' };
const PROGRAM: CatalogProgram = { sigaaId: '10', name: 'ENGENHARIA DA COMPUTAÇÃO', campus: 'SALVADOR', level: 'G' };
const IMPORTED_AT = new Date('2026-11-15T15:00:00Z');

async function connect(academic?: McpAcademic): Promise<Client> {
  const server = buildMcpServer({} as McpUseCases, P, undefined, undefined, academic);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'teste', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const texto = (res: unknown) => (res as { content: { text: string }[] }).content[0].text;
const dado = (res: unknown) => JSON.parse(texto(res)) as Record<string, any>;

/** O leitor real, com histórico gravado e a grade guardada (mais um obrigatório bloqueado, um disponível e uma optativa). */
async function leitorReal() {
  const repo = new InMemoryAcademic();
  const source = new FakeCatalogSource();
  source.programs = [PROGRAM];
  const comps: CatalogComponent[] = curriculumOf(perfectTranscript());
  comps[1] = { ...comps[1], prerequisiteExpr: comps[0].code };
  const extra = (code: string, nature: CatalogComponent['nature'], term: number | null, pre: string | null): CatalogComponent => ({
    sigaaId: code,
    code,
    name: `NOME ${code}`,
    hours: 60,
    nature,
    term,
    responsibleUnit: null,
    prerequisiteExpr: pre,
    corequisiteExpr: null,
    equivalenceExpr: null,
  });
  source.components = [...comps, extra('NEW001', 'REQUIRED', 9, 'ZZZ999'), extra('NEW002', 'REQUIRED', 9, null), extra('OPT001', 'ELECTIVE', null, null)];
  const catalog = new CatalogService(new InMemoryCatalog(), source);
  await catalog.ensureCurriculum(PROGRAM.sigaaId);
  const contract: TranscriptContract = {
    ...perfectTranscript(),
    contractVersion: '1',
    verification: { verified: true, warnings: [], reader: 'ai' },
  };
  await repo.replaceTranscript('u1', contract);
  await repo.saveProfile('u1', { registration: '202310001', program: PROGRAM.name, entryTerm: '2023.1' });
  await repo.saveImport({
    userId: 'u1',
    status: 'READY',
    failure: null,
    programId: PROGRAM.sigaaId,
    draft: null,
    profile: null,
    verified: true,
    reader: 'ai',
    componentsCount: null,
    startedAt: IMPORTED_AT,
    finishedAt: IMPORTED_AT,
    importedAt: IMPORTED_AT,
  });
  return { reader: new AcademicReader(repo, catalog), comps, contract };
}

function fakeAcademic() {
  const f = {
    profile: jest.fn(async () => ({})),
    history: jest.fn(async () => ({ importedAt: null, terms: [], pending: [], equivalences: [], notes: [] })),
    progress: jest.fn(async () => ({})),
    grade: jest.fn(async () => ({})),
    component: jest.fn(async () => ({})),
  };
  return f as unknown as jest.Mocked<McpAcademic>;
}

describe('ferramentas acadêmicas: registro', () => {
  it('com o leitor, aparecem as cinco; sem ele, nenhuma', async () => {
    const com = (await (await connect(fakeAcademic())).listTools()).tools.map((t) => t.name);
    for (const n of FERRAMENTAS_ACADEMICAS) expect(com).toContain(n);
    const sem = (await (await connect()).listTools()).tools.map((t) => t.name);
    for (const n of FERRAMENTAS_ACADEMICAS) expect(sem).not.toContain(n);
  });

  it('todas têm title, são somente leitura e fecham ao mundo aberto', async () => {
    const { tools } = await (await connect(fakeAcademic())).listTools();
    for (const n of FERRAMENTAS_ACADEMICAS) {
      const t = tools.find((x) => x.name === n)!;
      expect(t.title).toBeTruthy();
      expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false, title: t.title });
      expect(t.description).toContain('não consulta o SIGAA');
    }
  });

  it('a descrição de meu_historico avisa que natureza vem vazia em reprovação e trancamento e manda usar ver_componente', async () => {
    const { tools } = await (await connect(fakeAcademic())).listTools();
    const d = tools.find((t) => t.name === 'meu_historico')!.description!;
    expect(d).toContain('reprovação');
    expect(d).toContain('trancamento');
    expect(d).toContain('ver_componente');
  });

  it('as instruções do servidor citam meu_perfil e meu_progresso', async () => {
    const client = await connect(fakeAcademic());
    expect(client.getInstructions()).toContain('meu_perfil');
    expect(client.getInstructions()).toContain('meu_progresso');
  });
});

describe('ferramentas acadêmicas: repasse ao leitor', () => {
  it('repassa o userId e os argumentos', async () => {
    const a = fakeAcademic();
    const client = await connect(a);
    await client.callTool({ name: 'meu_perfil', arguments: {} });
    await client.callTool({ name: 'meu_historico', arguments: { periodo: '2023.1' } });
    await client.callTool({ name: 'ver_grade', arguments: { periodo: 3 } });
    await client.callTool({ name: 'ver_componente', arguments: { codigo: 'FISD36' } });
    expect(a.profile).toHaveBeenCalledWith('u1');
    expect(a.history).toHaveBeenCalledWith('u1', '2023.1');
    await client.callTool({ name: 'meu_historico', arguments: { periodo: ' 2024.2 ' } });
    expect(a.history).toHaveBeenLastCalledWith('u1', '2024.2');
    await client.callTool({ name: 'ver_componente', arguments: { codigo: '  MATA97 ' } });
    expect(a.component).toHaveBeenLastCalledWith('u1', 'MATA97');
    expect(a.grade).toHaveBeenCalledWith('u1', 3);
    expect(a.component).toHaveBeenCalledWith('u1', 'FISD36');
  });

  it('erros de entrada: ver_componente sem codigo e ver_grade com periodo 0', async () => {
    const client = await connect(fakeAcademic());
    expect((await client.callTool({ name: 'ver_componente', arguments: {} })).isError).toBe(true);
    expect((await client.callTool({ name: 'ver_componente', arguments: { codigo: '   ' } })).isError).toBe(true);
    expect((await client.callTool({ name: 'ver_grade', arguments: { periodo: 0 } })).isError).toBe(true);
  });

  it('AcademicNotReadyError e ComponentNotFoundError viram isError com a mensagem em pt-BR', async () => {
    const a = fakeAcademic();
    a.profile.mockRejectedValue(new AcademicNotReadyError('NEVER_IMPORTED'));
    a.component.mockRejectedValue(new ComponentNotFoundError('XXXX99'));
    const client = await connect(a);
    const r1 = await client.callTool({ name: 'meu_perfil', arguments: {} });
    expect(r1.isError).toBe(true);
    expect(texto(r1)).toContain('Vida acadêmica');
    const r2 = await client.callTool({ name: 'ver_componente', arguments: { codigo: 'xxxx99' } });
    expect(r2.isError).toBe(true);
    expect(texto(r2)).toContain('XXXX99');
  });
});

describe('ferramentas acadêmicas: formato (leitor real)', () => {
  it('meu_perfil', async () => {
    const { reader, contract } = await leitorReal();
    const d = dado(await (await connect(reader)).callTool({ name: 'meu_perfil', arguments: {} }));
    expect(d).toMatchObject({
      matricula: '202310001',
      ingresso: '2023.1',
      periodoAtual: contract.program.currentTerm,
      curriculo: contract.program.curriculum,
      prazoConclusao: { padrao: contract.program.completionDeadline.standard, maximo: contract.program.completionDeadline.maximum },
      cr: contract.indices.cr,
      iap: contract.indices.iap,
      verificado: true,
      curso: { nome: 'Engenharia da Computação', unidade: 'EPOLI', campus: 'Salvador', grau: 'Bacharelado', modalidade: 'Presencial', turno: 'Noturno' },
    });
    expect(d.importadoEm).toBe('2026-11-15T12:00:00-03:00');
    expect(d.horas.obrigatorias).toEqual({
      exigidas: contract.hours.mandatory.required,
      feitas: contract.hours.mandatory.completed,
      pendentes: contract.hours.mandatory.pending,
    });
    expect(Object.keys(d.horas).sort()).toEqual(['complementares', 'obrigatorias', 'optativas', 'total']);
  });

  it('meu_historico', async () => {
    const { reader, contract } = await leitorReal();
    const d = dado(await (await connect(reader)).callTool({ name: 'meu_historico', arguments: { periodo: '2023.1' } }));
    expect(d.periodos).toHaveLength(1);
    expect(d.periodos[0].periodo).toBe('2023.1');
    const primeira = contract.components.find((c) => c.term === '2023.1')!;
    expect(d.periodos[0].disciplinas[0]).toEqual({
      codigo: primeira.code,
      nome: primeira.name,
      natureza: primeira.kind,
      carga: primeira.hours,
      nota: primeira.grade,
      situacao: primeira.status,
    });
    expect(d.pendentes[0]).toEqual({
      codigo: contract.pendingMandatory.items[0].code,
      nome: contract.pendingMandatory.items[0].name,
      carga: contract.pendingMandatory.items[0].hours,
      matriculado: contract.pendingMandatory.items[0].enrolled,
    });
    expect(d.equivalencias).toEqual(contract.equivalences);
    expect(d.observacoes).toEqual(contract.notes);
    expect(d.importadoEm).toBe('2026-11-15T12:00:00-03:00');
  });

  it('meu_progresso sem foco: só o resumo, marcado como estimativa', async () => {
    const { reader } = await leitorReal();
    const d = dado(await (await connect(reader)).callTool({ name: 'meu_progresso', arguments: {} }));
    expect(d.estimativa).toBe(true);
    expect(d.componentes).toBeUndefined();
    expect(d.resumo.curriculo).toBe('G20251');
    expect(d.resumo.prazos).toEqual({ minimo: 12, medio: 12, maximo: 18 });
    expect(Object.keys(d.resumo.horas).sort()).toEqual(['complementares', 'obrigatorias', 'optativas', 'total']);
    expect(Object.keys(d.resumo.horas.total).sort()).toEqual(['faltantes', 'feitas', 'fonte', 'necessarias']);
    expect(d.resumo.horas.total.fonte).toBe('historico');
    expect(d.resumo).toHaveProperty('percentualConcluido');
    expect(d.resumo).toHaveProperty('horasObrigatoriasACursar');
    expect(d.resumo).toHaveProperty('periodoAtual');
    expect(Object.keys(d.resumo.divergencias).sort()).toEqual(['cumpridasPelaAdequacao', 'novasNoCurriculo', 'pendentesObsoletas', 'pendentesSubstituidas']);
    expect(d.importadoEm).toBe('2026-11-15T12:00:00-03:00');
  });

  it('meu_progresso foco bloqueadas: só os obrigatórios bloqueados, com os pré-requisitos que faltam', async () => {
    const { reader } = await leitorReal();
    const d = dado(await (await connect(reader)).callTool({ name: 'meu_progresso', arguments: { foco: 'bloqueadas' } }));
    expect(d.componentes).toEqual([
      expect.objectContaining({ codigo: 'NEW001', situacao: 'bloqueada', natureza: 'obrigatoria', periodo: 9, preRequisitosFaltantes: ['ZZZ999'], ultimaTentativa: null }),
    ]);
  });

  it('meu_progresso foco disponiveis / em_curso / optativas', async () => {
    const { reader } = await leitorReal();
    const client = await connect(reader);
    const disp = dado(await client.callTool({ name: 'meu_progresso', arguments: { foco: 'disponiveis' } }));
    expect(disp.componentes.map((c: { codigo: string }) => c.codigo)).toEqual(['NEW002']);
    const cursando = dado(await client.callTool({ name: 'meu_progresso', arguments: { foco: 'em_curso' } }));
    expect(cursando.componentes.length).toBeGreaterThan(0);
    expect(cursando.componentes.every((c: { situacao: string }) => c.situacao === 'em_curso')).toBe(true);
    const opt = dado(await client.callTool({ name: 'meu_progresso', arguments: { foco: 'optativas' } }));
    expect(opt.componentes.map((c: { codigo: string }) => c.codigo)).toContain('OPT001');
  });

  it('meu_progresso foco cumpridas: só obrigatórias cumpridas, com a situação explícita; o resumo lista as adiantadas', async () => {
    const { reader } = await leitorReal();
    const client = await connect(reader);
    const d = dado(await client.callTool({ name: 'meu_progresso', arguments: { foco: 'cumpridas' } }));
    expect(d.componentes.length).toBeGreaterThan(0);
    expect(d.componentes.every((c: { situacao: string; natureza: string }) => c.natureza === 'obrigatoria' && c.situacao.startsWith('cumprida'))).toBe(true);
    const adiantadas = d.componentes.filter((c: { situacao: string }) => c.situacao === 'cumprida_adiantada').map((c: { codigo: string }) => c.codigo);
    expect([...d.resumo.cumpridasAdiantadas].sort()).toEqual([...adiantadas].sort());
    const sem = dado(await client.callTool({ name: 'meu_progresso', arguments: {} }));
    expect(Array.isArray(sem.resumo.cumpridasAdiantadas)).toBe(true);
  });

  it('ver_grade sem período: só os obrigatórios, por período; com período: os daquele período', async () => {
    const { reader, comps } = await leitorReal();
    const client = await connect(reader);
    const d = dado(await client.callTool({ name: 'ver_grade', arguments: {} }));
    expect(d.curriculo).toMatchObject({
      codigo: 'G20251',
      cargaTotal: 3610,
      cargaObrigatoria: 3150,
      optativaMinima: 360,
      complementarMinima: 100,
      periodos: { minimo: 12, medio: 12, maximo: 18 },
    });
    expect(d.componentes.every((c: { natureza: string }) => c.natureza === 'obrigatoria')).toBe(true);
    expect(d.componentes.some((c: { codigo: string }) => c.codigo === 'OPT001')).toBe(false);
    const periodos = d.componentes.map((c: { periodo: number }) => c.periodo);
    expect(periodos).toEqual([...periodos].sort((a: number, b: number) => a - b));
    const seg = d.componentes.find((c: { codigo: string }) => c.codigo === comps[1].code);
    expect(seg).toEqual(expect.objectContaining({ nome: comps[1].name, carga: comps[1].hours, preRequisito: comps[0].code, coRequisito: null }));
    const p9 = dado(await client.callTool({ name: 'ver_grade', arguments: { periodo: 9 } }));
    const noventa = comps.filter((c) => c.term === 9).map((c) => c.code);
    expect(p9.componentes.map((c: { codigo: string }) => c.codigo).sort()).toEqual([...noventa, 'NEW001', 'NEW002'].sort());
    expect(p9.componentes.every((c: { periodo: number }) => c.periodo === 9)).toBe(true);
  });

  it('ver_componente', async () => {
    const { reader, comps } = await leitorReal();
    const d = dado(await (await connect(reader)).callTool({ name: 'ver_componente', arguments: { codigo: comps[0].code.toLowerCase() } }));
    expect(d).toMatchObject({ codigo: comps[0].code, nome: comps[0].name, carga: comps[0].hours, natureza: 'obrigatoria', preRequisito: null, coRequisito: null });
    expect(d.libera).toEqual([{ codigo: comps[1].code, nome: comps[1].name }]);
    expect(d.minhaSituacao).toMatchObject({ situacao: 'cumprida', preRequisitosFaltantes: [] });
    expect(d.minhaSituacao.ultimaTentativa).toMatchObject({ situacao: 'APR' });
    expect(d.importadoEm).toBe('2026-11-15T12:00:00-03:00');
  });
});
