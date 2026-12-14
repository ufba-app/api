import type { ProgramLabel } from '../../domain/academic/program-label';
import { AcademicRepository } from '../ports/academic';
import { CatalogService } from './catalog.service';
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

const NO_TERM = '--';

/**
 * Leitura, para o MCP, do que a pessoa já tem gravado da vida acadêmica (histórico e perfil importados) e da grade do curso.
 * Só lê o banco: nunca toca o SIGAA nem dispara importação.
 */
export class AcademicReader {
  constructor(
    private readonly repo: AcademicRepository,
    private readonly catalog: CatalogService,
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

  /** O histórico gravado e a data da importação. Sem histórico, o motivo sai do estado da importação. */
  private async stored(userId: string): Promise<{ transcript: TranscriptContract; importedAt: Date | null }> {
    const transcript = await this.repo.findTranscript(userId);
    const imp = await this.repo.getImport(userId);
    if (!transcript) {
      if (imp?.status === 'RUNNING') throw new AcademicNotReadyError('IMPORT_RUNNING');
      if (imp?.status === 'NEEDS_CONFIRMATION') throw new AcademicNotReadyError('NEEDS_CONFIRMATION');
      throw new AcademicNotReadyError('NEVER_IMPORTED');
    }
    return { transcript, importedAt: imp?.importedAt ?? null };
  }
}
