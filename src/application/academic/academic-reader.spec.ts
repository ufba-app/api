import { InMemoryAcademic, perfectTranscript } from '../../../test/support/academic-fake';
import { InMemoryCatalog, FakeCatalogSource } from '../../../test/support/catalog-fake';
import type { ImportState } from '../ports/academic';
import { AcademicNotReadyError, AcademicReader } from './academic-reader';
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
  const reader = new AcademicReader(repo, catalog);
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
