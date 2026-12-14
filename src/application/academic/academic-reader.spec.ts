import { InMemoryAcademic, curriculumOf, perfectTranscript } from '../../../test/support/academic-fake';
import { InMemoryCatalog, FakeCatalogSource } from '../../../test/support/catalog-fake';
import { buildProgress } from '../../domain/academic/progress';
import type { ImportState } from '../ports/academic';
import type { CatalogProgram } from '../ports/catalog';
import { DRAFT_TTL_MS, STALE_RUNNING_MS, toProgressInput } from './academic-imports';
import { AcademicNotReadyError, AcademicReader, ComponentNotFoundError } from './academic-reader';
import { CatalogService } from './catalog.service';
import { programLabelFor } from './program-label';
import type { TranscriptContract } from './transcript/contract';

const U = 'u1';
const IMPORTED_AT = new Date('2026-11-15T12:00:00Z');

const contract = (): TranscriptContract => ({
  ...perfectTranscript(),
  contractVersion: '1',
  verification: { verified: true, warnings: [], reader: 'ai' },
});

const importState = (status: ImportState['status'], extra: Partial<ImportState> = {}): ImportState => ({
  userId: U,
  status,
  failure: null,
  programId: null,
  draft: null,
  profile: null,
  verified: null,
  reader: null,
  componentsCount: null,
  startedAt: IMPORTED_AT,
  finishedAt: IMPORTED_AT,
  importedAt: null,
  ...extra,
});

function montar() {
  const repo = new InMemoryAcademic();
  const catalog = new CatalogService(new InMemoryCatalog(), new FakeCatalogSource());
  // O relógio do teste fica 1 minuto depois da importação: um RUNNING recém-iniciado não está vencido.
  const reader = new AcademicReader(repo, catalog, () => new Date(IMPORTED_AT.getTime() + 60_000));
  const gravar = async (c: TranscriptContract = contract()) => {
    await repo.replaceTranscript(U, c);
    await repo.saveProfile(U, { registration: '202310001', program: 'ENGENHARIA DA COMPUTAÇÃO/EPOLI - Salvador', entryTerm: '2023.1' });
    await repo.saveImport(importState('READY', { importedAt: IMPORTED_AT }));
  };
  return { repo, reader, gravar };
}

describe('AcademicReader.profile', () => {
  it('devolve matrícula, curso, ingresso, índices e a data da importação', async () => {
    const m = montar();
    await m.gravar();
    const c = contract();
    const v = await m.reader.profile(U);
    expect(v.registration).toBe('202310001');
    expect(v.entryTerm).toBe('2023.1');
    expect(v.program.name).toBe(c.program.name);
    expect(v.program.label).toEqual(programLabelFor(c.program.name));
    expect(v.currentTerm).toBe(c.program.currentTerm);
    expect(v.curriculum).toBe(c.program.curriculum);
    expect(v.completionDeadline).toEqual(c.program.completionDeadline);
    expect(v.indices).toEqual(c.indices);
    expect(v.hours).toEqual(c.hours);
    expect(v.verified).toBe(true);
    expect(v.importedAt).toEqual(IMPORTED_AT);
  });

  it('sem histórico e sem importação: NEVER_IMPORTED, com mensagem que manda importar no painel', async () => {
    const { reader } = montar();
    const e = await reader.profile(U).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AcademicNotReadyError);
    expect((e as AcademicNotReadyError).reason).toBe('NEVER_IMPORTED');
    expect((e as AcademicNotReadyError).message).toContain('Vida acadêmica');
    expect((e as AcademicNotReadyError).message).toContain('meu.ufba.app');
  });

  it.each([
    ['RUNNING', 'IMPORT_RUNNING', 'andamento'],
    ['NEEDS_CONFIRMATION', 'NEEDS_CONFIRMATION', 'confirme'],
    ['FAILED', 'NEVER_IMPORTED', 'Vida acadêmica'],
  ] as const)('sem histórico gravado e importação %s: reason %s', async (status, reason, trecho) => {
    const m = montar();
    await m.repo.saveImport(importState(status));
    const e = (await m.reader.profile(U).catch((x: unknown) => x)) as AcademicNotReadyError;
    expect(e).toBeInstanceOf(AcademicNotReadyError);
    expect(e.reason).toBe(reason);
    expect(e.message.toLowerCase()).toContain(trecho.toLowerCase());
  });

  it('RUNNING parado há mais de STALE_RUNNING_MS (o processo morreu) não promete "tente em alguns minutos": NEVER_IMPORTED', async () => {
    const m = montar();
    await m.repo.saveImport(importState('RUNNING', { startedAt: new Date(IMPORTED_AT.getTime() - STALE_RUNNING_MS) }));
    await expect(m.reader.profile(U)).rejects.toMatchObject({ reason: 'NEVER_IMPORTED' });
  });

  it('rascunho esperando confirmação há mais de DRAFT_TTL_MS já venceu: NEVER_IMPORTED', async () => {
    const m = montar();
    await m.repo.saveImport(importState('NEEDS_CONFIRMATION', { finishedAt: new Date(IMPORTED_AT.getTime() - DRAFT_TTL_MS) }));
    await expect(m.reader.profile(U)).rejects.toMatchObject({ reason: 'NEVER_IMPORTED' });
  });

  it('com histórico gravado, um Atualizar em andamento não derruba a leitura', async () => {
    const m = montar();
    await m.gravar();
    await m.repo.saveImport(importState('RUNNING', { importedAt: IMPORTED_AT }));
    await expect(m.reader.profile(U)).resolves.toMatchObject({ importedAt: IMPORTED_AT });
    await expect(m.reader.history(U)).resolves.toMatchObject({ importedAt: IMPORTED_AT });
  });

  it('matrícula e ingresso nulos (o portal não trouxe) viram null', async () => {
    const m = montar();
    await m.gravar();
    await m.repo.saveProfile(U, { registration: null, program: null, entryTerm: null });
    const v = await m.reader.profile(U);
    expect(v.registration).toBeNull();
    expect(v.entryTerm).toBeNull();
  });

  it('sem perfil gravado (só o histórico), matrícula e ingresso são null', async () => {
    const m = montar();
    await m.repo.replaceTranscript(U, contract());
    const v = await m.reader.profile(U);
    expect(v.registration).toBeNull();
    expect(v.entryTerm).toBeNull();
    expect(v.importedAt).toBeNull();
  });
});

describe('AcademicReader.history', () => {
  it('agrupa as disciplinas por semestre, em ordem, e traz pendentes, equivalências e observações', async () => {
    const m = montar();
    await m.gravar();
    const c = contract();
    const h = await m.reader.history(U);
    expect(h.terms.map((t) => t.term)).toEqual(['2023.1', '2023.2', '2024.1', '2024.2', '2025.1', '2025.2', '2026.1', '2026.2']);
    expect(h.terms[0].components).toEqual(c.components.filter((x) => x.term === '2023.1'));
    expect(h.pending).toEqual(c.pendingMandatory.items);
    expect(h.equivalences).toEqual(c.equivalences);
    expect(h.notes).toEqual(c.notes);
    expect(h.importedAt).toEqual(IMPORTED_AT);
  });

  it('filtra por semestre', async () => {
    const m = montar();
    await m.gravar();
    const h = await m.reader.history(U, '2023.1');
    expect(h.terms).toHaveLength(1);
    expect(h.terms[0].term).toBe('2023.1');
    expect(h.terms[0].components).toHaveLength(5);
  });

  it('semestre sem disciplinas: lista vazia, sem erro', async () => {
    const m = montar();
    await m.gravar();
    await expect(m.reader.history(U, '1999.1')).resolves.toMatchObject({ terms: [] });
  });

  it('as linhas sem semestre ("--") vêm por último e são achadas por periodo "--"', async () => {
    const m = montar();
    const c = contract();
    c.components.unshift({ term: '--', kind: 'OB', code: 'APR001', name: 'APROVEITAMENTO', hours: 60, grade: null, status: 'CUMP' });
    await m.gravar(c);
    const todos = await m.reader.history(U);
    expect(todos.terms.at(-1)?.term).toBe('--');
    const so = await m.reader.history(U, '--');
    expect(so.terms).toEqual([{ term: '--', components: [expect.objectContaining({ code: 'APR001' })] }]);
  });

  it('sem histórico: o mesmo erro do perfil', async () => {
    const { reader } = montar();
    await expect(reader.history(U)).rejects.toBeInstanceOf(AcademicNotReadyError);
  });
});

const PROGRAM: CatalogProgram = { sigaaId: '10', name: 'ENGENHARIA DA COMPUTAÇÃO', campus: 'SALVADOR', level: 'G' };

/** Histórico gravado + grade do curso guardada (o segundo obrigatório exige o primeiro como pré-requisito). */
async function montarComGrade() {
  const m = montar();
  const catalogRepo = new InMemoryCatalog();
  const source = new FakeCatalogSource();
  source.programs = [PROGRAM];
  const comps = curriculumOf(perfectTranscript());
  comps[1] = { ...comps[1], prerequisiteExpr: comps[0].code };
  source.components = comps;
  const catalog = new CatalogService(catalogRepo, source);
  await catalog.ensureCurriculum(PROGRAM.sigaaId);
  const reader = new AcademicReader(m.repo, catalog);
  await m.repo.replaceTranscript(U, contract());
  await m.repo.saveImport(importState('READY', { programId: PROGRAM.sigaaId, importedAt: IMPORTED_AT }));
  return { ...m, reader, catalog, comps };
}

describe('AcademicReader.progress', () => {
  it('é o cruzamento do histórico com a grade (buildProgress) mais a data da importação', async () => {
    const m = await montarComGrade();
    const view = (await m.catalog.readView(PROGRAM.sigaaId))!;
    const esperado = buildProgress(toProgressInput(contract()), { ...view.curriculum, components: view.components });
    const r = await m.reader.progress(U);
    expect(r.progress).toEqual(esperado);
    expect(r.progress.estimate).toBe(true);
    expect(r.importedAt).toEqual(IMPORTED_AT);
  });

  it('não vai ao SIGAA: nunca chama ensureCurriculum', async () => {
    const m = await montarComGrade();
    const espia = jest.spyOn(m.catalog, 'ensureCurriculum');
    await m.reader.progress(U);
    await m.reader.grade(U);
    await m.reader.component(U, m.comps[0].code);
    expect(espia).not.toHaveBeenCalled();
  });

  it('sem grade guardada: CURRICULUM_UNAVAILABLE, com mensagem que manda abrir a Trajetória', async () => {
    const m = montar();
    await m.repo.replaceTranscript(U, contract());
    await m.repo.saveImport(importState('READY', { programId: '10', importedAt: IMPORTED_AT }));
    const e = (await m.reader.progress(U).catch((x: unknown) => x)) as AcademicNotReadyError;
    expect(e).toBeInstanceOf(AcademicNotReadyError);
    expect(e.reason).toBe('CURRICULUM_UNAVAILABLE');
    expect(e.message).toContain('Trajetória');
  });

  it('curso não resolvido (programId nulo): CURRICULUM_UNAVAILABLE, mas perfil e histórico funcionam', async () => {
    const m = montar();
    await m.gravar();
    await expect(m.reader.progress(U)).rejects.toMatchObject({ reason: 'CURRICULUM_UNAVAILABLE' });
    await expect(m.reader.grade(U)).rejects.toMatchObject({ reason: 'CURRICULUM_UNAVAILABLE' });
    await expect(m.reader.component(U, 'FISD36')).rejects.toMatchObject({ reason: 'CURRICULUM_UNAVAILABLE' });
    await expect(m.reader.profile(U)).resolves.toBeDefined();
    await expect(m.reader.history(U)).resolves.toBeDefined();
  });

  it('sem histórico: os erros da importação, não o da grade', async () => {
    const { reader } = montar();
    await expect(reader.progress(U)).rejects.toMatchObject({ reason: 'NEVER_IMPORTED' });
  });
});

describe('AcademicReader.grade', () => {
  it('sem período devolve o currículo e todos os componentes', async () => {
    const m = await montarComGrade();
    const g = await m.reader.grade(U);
    expect(g.curriculum).toMatchObject({ code: 'G20251', totalHours: 3610, minTerms: 12, avgTerms: 12, maxTerms: 18 });
    expect(g.components.map((c) => c.code).sort()).toEqual(m.comps.map((c) => c.code).sort());
  });

  it('com período devolve só os componentes dele', async () => {
    const m = await montarComGrade();
    const g = await m.reader.grade(U, 3);
    expect(g.components.length).toBeGreaterThan(0);
    expect(g.components.every((c) => c.term === 3)).toBe(true);
    expect(g.components).toHaveLength(m.comps.filter((c) => c.term === 3).length);
  });
});

describe('AcademicReader.component', () => {
  it('acha o código com espaços e minúsculas, traz o que ele libera e a situação da pessoa', async () => {
    const m = await montarComGrade();
    const [primeiro, segundo] = m.comps;
    const r = await m.reader.component(U, `  ${primeiro.code.toLowerCase()} `);
    expect(r.component.code).toBe(primeiro.code);
    expect(r.unlocks).toEqual([{ code: segundo.code, name: segundo.name }]);
    expect(r.mine).toMatchObject({ code: primeiro.code, state: 'DONE' });
    expect(r.mine?.lastAttempt).not.toBeNull();
    expect(r.importedAt).toEqual(IMPORTED_AT);
  });

  it('código fora da grade: ComponentNotFoundError em pt-BR, citando o código', async () => {
    const m = await montarComGrade();
    const e = (await m.reader.component(U, 'XXXX99').catch((x: unknown) => x)) as ComponentNotFoundError;
    expect(e).toBeInstanceOf(ComponentNotFoundError);
    expect(e.code).toBe('component_not_found');
    expect(e.message).toContain('XXXX99');
    expect(e.message).toContain('grade');
  });
});
