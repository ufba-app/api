import { createHmac, timingSafeEqual } from 'node:crypto';
import { SharedGradeLinks, type SharedLinkCheck } from '../../application/ports/saved-grades';
import { deriveKey } from './keys';

/** Subir o `v1` invalida todos os links já emitidos (rotação da chave); eles duram só 48 h. */
const PURPOSE = 'ufba-platform/shared-grade-link/v1';
export const SHARED_GRADE_LINK_HOURS = 48;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Token do link de grades salvas: `<userId>.<validade em segundos>.<assinatura>`. A assinatura é um HMAC-SHA256 (chave derivada da
 * `SECRETS_KEY`) sobre os dois primeiros campos. Só dá leitura das grades da pessoa; não guarda nada no servidor.
 */
export class HmacSharedGradeLinks extends SharedGradeLinks {
  private key?: Buffer;

  constructor(private readonly rawKey: string | undefined = process.env.SECRETS_KEY) {
    super();
  }

  private sig(userId: string, exp: number): string {
    this.key ??= deriveKey(this.rawKey, PURPOSE);
    return createHmac('sha256', this.key).update(`${userId}|${exp}`).digest('base64url');
  }

  sign(userId: string, now: Date) {
    const exp = Math.floor(now.getTime() / 1000) + SHARED_GRADE_LINK_HOURS * 3600;
    return { token: `${userId}.${exp}.${this.sig(userId, exp)}`, validUntil: new Date(exp * 1000) };
  }

  verify(token: string, now: Date): SharedLinkCheck {
    const parts = token.split('.');
    if (parts.length !== 3) return { status: 'invalid' };
    const [userId, expRaw, sig] = parts;
    if (!UUID.test(userId) || !/^\d{1,12}$/.test(expRaw)) return { status: 'invalid' };
    const exp = Number(expRaw);
    const want = Buffer.from(this.sig(userId, exp));
    const got = Buffer.from(sig);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return { status: 'invalid' };
    if (exp * 1000 <= now.getTime()) return { status: 'expired' };
    return { status: 'ok', userId, validUntil: new Date(exp * 1000) };
  }
}
