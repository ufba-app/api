import type { AgendaSigaa } from './live-source';

/** A última leitura da agenda do SIGAA de uma pessoa e quando ela foi feita. */
export interface SavedAgenda {
  agenda: AgendaSigaa;
  readAt: Date;
}

/**
 * Cópia guardada da agenda do SIGAA (turmas e prazos), UMA por pessoa, para o calendário abrir sem esperar a leitura ao vivo.
 * Só a escrita feita por quem leu o SIGAA com a chave da sessão; nunca é preenchida por tarefa agendada.
 */
export abstract class SigaaAgendaStore {
  abstract get(userId: string): Promise<SavedAgenda | null>;
  abstract put(userId: string, agenda: AgendaSigaa, readAt: Date): Promise<void>;
}
