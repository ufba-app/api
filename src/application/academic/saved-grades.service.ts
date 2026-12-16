import { expiraEm, GRADE_LETTERS, isGradeLetter, MAX_GRADES, menorLetraLivre, normalizarDescricao, type GradeLetter } from '../../domain/academic/saved-grades';
import type { UserRepository } from '../ports/repositories';
import { SavedGradeRepository, SharedGradeLinks, type SavedGradeCourse, type SavedGradeRecord } from '../ports/saved-grades';

/** Grade que não pode ser salva (cheia, choque, letra inválida). A mensagem é para a pessoa; `code` aparece na falha da ferramenta. */
export class GradeInvalidaError extends Error {
  constructor(
    readonly code: 'grade_cheia' | 'grade_invalida',
    message: string,
  ) {
    super(message);
  }
}

export interface GradeParaSalvar {
  /** Semestre da grade ("2027.1"). */
  term: string;
  courses: SavedGradeCourse[];
  description: string;
  letter?: string;
  /** Última data (AAAA-MM-DD) da janela de trancamento do semestre da matrícula; nula se o calendário ainda não saiu. */
  ultimaDataDaJanela: string | null;
}

export interface GradeSalva {
  plan: { letter: GradeLetter; description: string; term: string; expiresAt: string; reserva: boolean; substituiu: boolean };
  /** Todas as grades da pessoa, para o agente mostrar o estado completo. */
  todas: { letter: GradeLetter; description: string }[];
  link: { url: string; validUntil: string };
}

export interface SharedGradesView {
  term: string;
  student: string;
  validUntil: string;
  plans: { letter: GradeLetter; description: string; savedAt: string; courses: SavedGradeCourse[] }[];
}

export type SharedGradesResult = { status: 'ok'; view: SharedGradesView } | { status: 'expired' } | { status: 'invalid' };

/**
 * Grades salvas da pessoa (no máximo 3, letras A, B, C) e o link assinado de leitura. A oferta que entra aqui já foi conferida
 * (sem choque) por quem chama; este serviço decide a letra, a expiração e grava.
 */
export class GradesSalvasService {
  constructor(
    private readonly repo: SavedGradeRepository,
    private readonly links: SharedGradeLinks,
    private readonly users: Pick<UserRepository, 'findById'>,
    /** Origem do painel (`WEB_ORIGIN`, a primeira), sem barra final. */
    private readonly webOrigin: () => string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async salvar(userId: string, g: GradeParaSalvar): Promise<GradeSalva> {
    const agora = this.now();
    // Limpeza oportunista: sem cron próprio, cada salvamento apaga o que já expirou (a leitura já filtra por `expiresAt`).
    await this.repo.purgeExpired(agora);
    const description = this.descricao(g.description);
    const existentes = await this.repo.listActive(userId, agora);
    const letter = this.escolherLetra(g.letter, existentes);
    const { expiresAt, reserva } = expiraEm(g.ultimaDataDaJanela, agora);
    const salva = await this.repo.save(userId, { letter, description, term: g.term, courses: g.courses, expiresAt }, agora);
    const todas = [...existentes.filter((e) => e.letter !== letter), salva].sort((a, b) => a.letter.localeCompare(b.letter));
    return {
      plan: { letter, description, term: g.term, expiresAt: salva.expiresAt.toISOString(), reserva, substituiu: existentes.some((e) => e.letter === letter) },
      todas: todas.map((t) => ({ letter: t.letter, description: t.description })),
      link: this.link(userId, agora),
    };
  }

  /** Só o link (e a lista das letras), sem salvar nada. */
  async linkDasGrades(userId: string) {
    const agora = this.now();
    const todas = await this.repo.listActive(userId, agora);
    return { todas: todas.map((t) => ({ letter: t.letter, description: t.description })), link: this.link(userId, agora) };
  }

  /** Página pública: tudo o que o token autoriza, ou o motivo de não autorizar. */
  async verCompartilhada(token: string): Promise<SharedGradesResult> {
    const agora = this.now();
    const c = this.links.verify(token, agora);
    if (c.status !== 'ok') return { status: c.status };
    const [plans, user] = await Promise.all([this.repo.listActive(c.userId, agora), this.users.findById(c.userId)]);
    if (!user) return { status: 'invalid' };
    return {
      status: 'ok',
      view: {
        term: plans[0]?.term ?? '',
        student: user.name?.trim() || 'Estudante da UFBA',
        validUntil: c.validUntil.toISOString(),
        plans: plans.map((p) => ({ letter: p.letter, description: p.description, savedAt: p.savedAt.toISOString(), courses: p.courses })),
      },
    };
  }

  private link(userId: string, agora: Date) {
    const { token, validUntil } = this.links.sign(userId, agora);
    return { url: `${this.webOrigin()}/g/${token}`, validUntil: validUntil.toISOString() };
  }

  private descricao(texto: string): string {
    try {
      return normalizarDescricao(texto);
    } catch (e) {
      throw new GradeInvalidaError('grade_invalida', (e as Error).message);
    }
  }

  private escolherLetra(pedida: string | undefined, existentes: readonly SavedGradeRecord[]): GradeLetter {
    const usadas = existentes.map((e) => e.letter);
    if (pedida !== undefined) {
      const letra = pedida.trim().toUpperCase();
      if (!isGradeLetter(letra)) throw new GradeInvalidaError('grade_invalida', `A letra deve ser ${GRADE_LETTERS.join(', ')}.`);
      return letra;
    }
    const livre = menorLetraLivre(usadas);
    if (livre) return livre;
    const lista = [...existentes].sort((a, b) => a.letter.localeCompare(b.letter)).map((e) => `${e.letter}: "${e.description}"`).join('; ');
    throw new GradeInvalidaError(
      'grade_cheia',
      `Já existem ${MAX_GRADES} grades salvas (${lista}). Pergunte à pessoa qual substituir e chame de novo com \`letra\`.`,
    );
  }
}
