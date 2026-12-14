import { createHash } from 'node:crypto';
import type { OutgoingMail } from '../ports/gmail';
import { isExternal, normalizeMail } from './outgoing-mail';

export const CONFIRM_TTL_MS = 10 * 60_000;
export const RATE_LIMIT = 10;
export const RATE_WINDOW_MS = 60 * 60_000;
const MAX_PENDING = 5_000;

export class ResumoInvalidoError extends Error {
  constructor() {
    super('Resumo inválido, vencido ou já usado: peça um novo resumo e confirme de novo');
    this.name = 'ResumoInvalidoError';
  }
}

export class RateLimitedError extends Error {
  constructor() {
    super(`Limite de ${RATE_LIMIT} e-mails por hora atingido: tente de novo mais tarde`);
    this.name = 'RateLimited';
  }
}
export { RateLimitedError as RateLimited };

/**
 * Envio em duas etapas, em memória (por instância): `summary` guarda o hash do conteúdo por 10 min; `confirm` exige o
 * mesmo conteúdo e CONSOME o resumo (uso único); `checkRate` limita 10 envios por hora por pessoa (janela deslizante).
 * Nada do conteúdo é guardado: só o hash e horários.
 */
export class SendGuard {
  private readonly pending = new Map<string, number>(); // resumoId -> vence em
  private readonly sent = new Map<string, number[]>(); // userId -> horários das tentativas

  constructor(private readonly now: () => number = Date.now) {}

  summary(userId: string, m: OutgoingMail, from = ''): { resumoId: string; externos: string[] } {
    const mail = normalizeMail(m);
    const resumoId = this.hash(userId, from, mail);
    this.prune();
    this.pending.set(resumoId, this.now() + CONFIRM_TTL_MS);
    return { resumoId, externos: [...mail.to, ...mail.cc].filter(isExternal) };
  }

  /** Lança se o resumo não existe, venceu ou o conteúdo difere; no sucesso o resumo é consumido. */
  confirm(userId: string, resumoId: string, m: OutgoingMail, from = ''): void {
    let hash: string;
    try {
      hash = this.hash(userId, from, normalizeMail(m));
    } catch {
      throw new ResumoInvalidoError();
    }
    const expires = this.pending.get(resumoId);
    if (typeof resumoId !== 'string' || hash !== resumoId || expires === undefined) throw new ResumoInvalidoError();
    this.pending.delete(resumoId);
    if (expires < this.now()) throw new ResumoInvalidoError();
  }

  /** Conta a tentativa (as que passaram do `confirm` e vão ao Google, mesmo que o Google falhe). */
  checkRate(userId: string): void {
    const now = this.now();
    const recent = (this.sent.get(userId) ?? []).filter((t) => t > now - RATE_WINDOW_MS);
    if (recent.length >= RATE_LIMIT) {
      this.sent.set(userId, recent);
      throw new RateLimitedError();
    }
    recent.push(now);
    this.sent.set(userId, recent);
  }

  private hash(userId: string, from: string, m: OutgoingMail): string {
    return createHash('sha256')
      .update(JSON.stringify([userId, from.toLowerCase(), m.to, m.cc, m.subject, m.text, m.replyTo?.threadId ?? '']))
      .digest('base64url');
  }

  private prune(): void {
    const now = this.now();
    for (const [k, exp] of this.pending) if (exp < now) this.pending.delete(k);
    while (this.pending.size >= MAX_PENDING) {
      const oldest = this.pending.keys().next().value;
      if (oldest === undefined) break;
      this.pending.delete(oldest);
    }
  }
}
