/**
 * Períodos letivos "AAAA.S" (S = 1 ou 2) e o resumo de em quais semestres uma disciplina foi ofertada. Puro, sem rede.
 */

const PERIODO = /^(\d{4})\.([12])$/;

export const isPeriodo = (p: string): boolean => PERIODO.test(p);

/** "2026.2" → "2027.1"; "2027.1" → "2027.2". */
export function proximoSemestre(p: string): string {
  const m = PERIODO.exec(p);
  if (!m) throw new Error(`período inválido: ${p}`);
  return m[2] === '1' ? `${m[1]}.2` : `${Number(m[1]) + 1}.1`;
}

/** Os `n` semestres que terminam em `ate`, do mais recente para o mais antigo ("2027.1", "2026.2", "2026.1"...). */
export function semestresAte(ate: string, n: number): string[] {
  const m = PERIODO.exec(ate);
  if (!m) throw new Error(`período inválido: ${ate}`);
  let ano = Number(m[1]);
  let sem = Number(m[2]);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    out.push(`${ano}.${sem}`);
    if (sem === 1) {
      ano -= 1;
      sem = 2;
    } else {
      sem = 1;
    }
  }
  return out;
}

export type Periodicidade = 'todo_semestre' | 'so_primeiro_semestre' | 'so_segundo_semestre' | 'irregular' | 'nunca_ofertada';

/** O padrão de oferta DENTRO da janela consultada (não é garantia para os próximos semestres). */
export function periodicidade(consultados: string[], comOferta: string[]): Periodicidade {
  if (comOferta.length === 0) return 'nunca_ofertada';
  if (comOferta.length === consultados.length) return 'todo_semestre';
  const semestres = new Set(comOferta.map((p) => p.slice(-1)));
  if (semestres.size === 1) return semestres.has('1') ? 'so_primeiro_semestre' : 'so_segundo_semestre';
  return 'irregular';
}
