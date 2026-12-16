import { buildProgress, type ComponentProgress, type Progress } from '../../domain/academic/progress';
import type { ProgramLabel } from '../../domain/academic/program-label';
import { AcademicRepository } from '../ports/academic';
import type { CatalogComponent, CatalogCurriculum } from '../ports/catalog';
import { DRAFT_TTL_MS, STALE_RUNNING_MS, toProgressInput } from './academic-imports';
import { CatalogService } from './catalog.service';
import type { CurriculumView } from './curriculum-graph-cache';
import { programLabelFor } from './program-label';
import type { TranscriptContract } from './transcript/contract';

export type NotReadyReason = 'NEVER_IMPORTED' | 'IMPORT_RUNNING' | 'NEEDS_CONFIRMATION' | 'CURRICULUM_UNAVAILABLE';

const MESSAGES: Record<NotReadyReason, string> = {
  NEVER_IMPORTED: 'Você ainda não importou o seu histórico. Importe em meu.ufba.app, em Vida acadêmica, e tente de novo.',
  IMPORT_RUNNING: 'A importação do seu histórico está em andamento. Tente de novo em alguns minutos.',
  NEEDS_CONFIRMATION:
    'O seu histórico foi lido, mas ainda não foi confirmado. Confirme o que foi lido em meu.ufba.app, em Vida acadêmica, e tente de novo.',
  CURRICULUM_UNAVAILABLE:
    'A grade do seu curso ainda não está disponível. Abra a Trajetória em meu.ufba.app e tente de novo em alguns minutos.',
};

/** A vida acadêmica da pessoa ainda não pode ser lida (nada gravado, ou falta a grade do curso). A mensagem já é para a pessoa. */
export class AcademicNotReadyError extends Error {
  constructor(readonly reason: NotReadyReason) {
    super(MESSAGES[reason]);
    this.name = 'AcademicNotReadyError';
  }
}

export interface ProfileView {
  registration: string | null;
  program: { name: string; label: ProgramLabel };
  entryTerm: string | null;
  currentTerm: number;
  curriculum: string;
  completionDeadline: { standard: string; maximum: string };
  indices: { cr: number | null; iap: number | null };
  hours: TranscriptContract['hours'];
  verified: boolean;
  importedAt: Date | null;
}

export interface HistoryView {
  importedAt: Date | null;
  /** Em ordem cronológica; as linhas sem semestre (`"--"`) por último. */
  terms: { term: string; components: TranscriptContract['components'] }[];
  pending: TranscriptContract['pendingMandatory']['items'];
  equivalences: string[];
  notes: string[];
}

export interface ProgressResult {
  importedAt: Date | null;
  progress: Progress;
}

export interface GradeResult {
  /** Totais de horas e prazos (mínimo, médio e máximo de períodos) do currículo Ativo. */
  curriculum: CatalogCurriculum;
  components: CatalogComponent[];
}

export interface ComponentResult {
  importedAt: Date | null;
  component: CatalogComponent;
  unlocks: { code: string; name: string }[];
  /** A situação da pessoa neste componente; nulo se o cálculo do progresso não o trouxe. */
  mine: ComponentProgress | null;
}

/** O código não existe na grade do curso da pessoa. A mensagem já é para a pessoa. */
export class ComponentNotFoundError extends Error {
  readonly code = 'component_not_found';
  constructor(componentCode: string) {
    super(`O componente ${componentCode} não está na grade do seu curso.`);
    this.name = 'ComponentNotFoundError';
  }
}

const NO_TERM = '--';

/**
 * Leitura, para o MCP, do que a pessoa já tem gravado da vida acadêmica (histórico e perfil importados) e da grade do curso.
 * Só lê o banco: nunca toca o SIGAA nem dispara importação.
 */
export class AcademicReader {
  constructor(
    private readonly repo: AcademicRepository,
    private readonly catalog: CatalogService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async profile(userId: string): Promise<ProfileView> {
    const { transcript, importedAt } = await this.stored(userId);
    const profile = await this.repo.findProfile(userId);
    return {
      registration: profile?.registration ?? null,
      program: { name: transcript.program.name, label: programLabelFor(transcript.program.name) },
      entryTerm: profile?.entryTerm ?? null,
      currentTerm: transcript.program.currentTerm,
      curriculum: transcript.program.curriculum,
      completionDeadline: transcript.program.completionDeadline,
      indices: transcript.indices,
      hours: transcript.hours,
      verified: transcript.verification.verified,
      importedAt,
    };
  }

  async history(userId: string, term?: string): Promise<HistoryView> {
    const { transcript, importedAt } = await this.stored(userId);
    const byTerm = new Map<string, TranscriptContract['components']>();
    for (const c of transcript.components) {
      if (term !== undefined && c.term !== term) continue;
      byTerm.set(c.term, [...(byTerm.get(c.term) ?? []), c]);
    }
    const terms = [...byTerm.entries()]
      .sort(([a], [b]) => (a === NO_TERM ? 1 : b === NO_TERM ? -1 : a.localeCompare(b)))
      .map(([t, components]) => ({ term: t, components }));
    return {
      importedAt,
      terms,
      pending: transcript.pendingMandatory.items,
      equivalences: transcript.equivalences,
      notes: transcript.notes,
    };
  }

  /** O histórico cruzado com a grade do curso (currículo Ativo). Sempre uma estimativa. */
  async progress(userId: string, assume: readonly string[] = []): Promise<ProgressResult> {
    const { transcript, importedAt } = await this.stored(userId);
    const view = await this.curriculum(userId);
    return { importedAt, progress: this.cross(transcript, view, assume) };
  }

  /** A grade do curso da pessoa; com `term`, só os componentes daquele período. */
  async grade(userId: string, term?: number): Promise<GradeResult> {
    await this.stored(userId);
    const view = await this.curriculum(userId);
    const components = term === undefined ? view.components : view.components.filter((c) => c.term === term);
    return { curriculum: view.curriculum, components };
  }

  /** Um componente da grade: o que ele libera e a situação da pessoa nele. */
  async component(userId: string, code: string): Promise<ComponentResult> {
    const { transcript, importedAt } = await this.stored(userId);
    const view = await this.curriculum(userId);
    const wanted = code.trim().toUpperCase();
    const component = view.components.find((c) => c.code.toUpperCase() === wanted);
    if (!component) throw new ComponentNotFoundError(wanted);
    const names = new Map(view.components.map((c) => [c.code, c.name]));
    const unlocks = [...new Set(view.graph.unlocks(component.code))]
      .filter((c) => names.has(c))
      .map((c) => ({ code: c, name: names.get(c)! }));
    const p = this.cross(transcript, view);
    const mine = [...p.required, ...p.electives, ...p.complementary].find((c) => c.code === component.code) ?? null;
    return { importedAt, component, unlocks, mine };
  }

  /** O mesmo cálculo da rota da Trajetória (`AcademicImports.progress`), sem o grafo de arestas. */
  private cross(transcript: TranscriptContract, view: CurriculumView, assume: readonly string[] = []): Progress {
    return buildProgress(toProgressInput(transcript), { ...view.curriculum, components: view.components }, assume);
  }

  /** A grade guardada do curso da pessoa. Sem curso resolvido ou sem grade guardada, não vai ao SIGAA: pede a Trajetória. */
  private async curriculum(userId: string): Promise<CurriculumView> {
    const programId = (await this.repo.getImport(userId))?.programId;
    const view = programId ? await this.catalog.readView(programId) : null;
    if (!view) throw new AcademicNotReadyError('CURRICULUM_UNAVAILABLE');
    return view;
  }

  /** O histórico gravado e a data da importação. Sem histórico, o motivo sai do estado da importação. */
  private async stored(userId: string): Promise<{ transcript: TranscriptContract; importedAt: Date | null }> {
    const transcript = await this.repo.findTranscript(userId);
    const imp = await this.repo.getImport(userId);
    if (!transcript) {
      // Mesmos prazos de `AcademicImports.freshImport`, só que sem gravar: importação "rodando" parada (o processo morreu) e
      // rascunho vencido já não valem; senão o agente repetiria "aguarde" ou "confirme" para algo que o painel nem mostra mais.
      const age = (since: Date) => this.now().getTime() - since.getTime();
      if (imp?.status === 'RUNNING' && age(imp.startedAt) <= STALE_RUNNING_MS) throw new AcademicNotReadyError('IMPORT_RUNNING');
      if (imp?.status === 'NEEDS_CONFIRMATION' && imp.finishedAt && age(imp.finishedAt) <= DRAFT_TTL_MS) {
        throw new AcademicNotReadyError('NEEDS_CONFIRMATION');
      }
      throw new AcademicNotReadyError('NEVER_IMPORTED');
    }
    return { transcript, importedAt: imp?.importedAt ?? null };
  }
}
