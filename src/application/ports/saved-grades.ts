import type { GradeLetter } from '../../domain/academic/saved-grades';

/** Natureza como a página do link a mostra. */
export type SavedGradeNature = 'Obrigatória' | 'Optativa' | 'Complementar' | 'Livre';

/** Uma disciplina da grade salva: cópia dos dados PÚBLICOS de oferta tirada no salvamento (a página não relê o SIGAA). */
export interface SavedGradeCourse {
  code: string;
  name: string;
  /** Turma ("01"). */
  group: string;
  /** Código de horário do SIGAA ("24N12"); vazio se o SIGAA ainda não publicou. */
  schedule: string;
  place: string;
  /** Carga horária; 0 quando não é conhecida (sem histórico importado ou fora da estrutura do curso). */
  hours: number;
  nature: SavedGradeNature;
  late: boolean;
  /** weekday: 2 segunda ... 7 sábado (1 domingo); horas "HH:mm" de Salvador. */
  blocks: { weekday: number; start: string; end: string }[];
}

export interface SavedGradeRecord {
  letter: GradeLetter;
  description: string;
  term: string;
  courses: SavedGradeCourse[];
  savedAt: Date;
  expiresAt: Date;
}

export abstract class SavedGradeRepository {
  /** As grades da pessoa que ainda não expiraram, por letra. */
  abstract listActive(userId: string, now: Date): Promise<SavedGradeRecord[]>;
  /** Grava (ou sobrescreve) a letra e alinha a expiração de TODAS as grades da pessoa à mesma data. */
  abstract save(userId: string, g: Omit<SavedGradeRecord, 'savedAt'>, now: Date): Promise<SavedGradeRecord>;
  /** Apaga as expiradas (de todo mundo). Devolve quantas. */
  abstract purgeExpired(now: Date): Promise<number>;
}

export type SharedLinkCheck = { status: 'ok'; userId: string; validUntil: Date } | { status: 'expired' } | { status: 'invalid' };

/** Link assinado de leitura (HMAC), sem login. */
export abstract class SharedGradeLinks {
  abstract sign(userId: string, now: Date): { token: string; validUntil: Date };
  abstract verify(token: string, now: Date): SharedLinkCheck;
}
