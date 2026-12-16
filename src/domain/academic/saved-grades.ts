/**
 * Regras puras das grades salvas: no máximo 3 por pessoa (letras A, B, C), a letra nova é a menor livre, a descrição tem até 40
 * caracteres e todas expiram na MESMA data (fim da janela de trancamento do semestre da matrícula).
 */

export const GRADE_LETTERS = ['A', 'B', 'C'] as const;
export type GradeLetter = (typeof GRADE_LETTERS)[number];
export const MAX_GRADES = GRADE_LETTERS.length;
export const MAX_DESCRIPTION = 40;
/** Sem calendário publicado para o semestre, as grades valem este tanto de meses (corrige-se no próximo salvamento). */
export const FALLBACK_MONTHS = 3;

export const isGradeLetter = (s: string): s is GradeLetter => (GRADE_LETTERS as readonly string[]).includes(s);

/** A menor letra que não está em uso; `null` com as três ocupadas. */
export function menorLetraLivre(usadas: readonly string[]): GradeLetter | null {
  return GRADE_LETTERS.find((l) => !usadas.includes(l)) ?? null;
}

/** Descrição aparada e com espaços colapsados; vazia ou acima de 40 caracteres é erro. */
export function normalizarDescricao(texto: string): string {
  const d = texto.trim().replace(/\s+/g, ' ');
  if (d === '') throw new Error('A descrição da grade não pode ser vazia.');
  if ([...d].length > MAX_DESCRIPTION) throw new Error(`A descrição passa de ${MAX_DESCRIPTION} caracteres.`);
  return d;
}

/**
 * Quando as grades expiram: o fim do dia (hora de Salvador, UTC-3) da última data da janela de trancamento. Sem data da janela
 * (calendário do semestre ainda não publicado) ou já passada, a reserva: `agora` + 3 meses.
 */
export function expiraEm(ultimaDataDaJanela: string | null, agora: Date): { expiresAt: Date; reserva: boolean } {
  if (ultimaDataDaJanela) {
    const fim = new Date(`${ultimaDataDaJanela}T23:59:59.999-03:00`);
    if (!Number.isNaN(fim.getTime()) && fim.getTime() > agora.getTime()) return { expiresAt: fim, reserva: false };
  }
  const reserva = new Date(agora);
  reserva.setUTCMonth(reserva.getUTCMonth() + FALLBACK_MONTHS);
  return { expiresAt: reserva, reserva: true };
}
