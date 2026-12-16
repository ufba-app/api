import { Injectable } from '@nestjs/common';
import type { AgendaSigaa } from '../../application/ports/live-source';
import { SecretCipher } from '../../application/ports/secret-cipher';
import { SigaaAgendaStore, type SavedAgenda } from '../../application/ports/sigaa-agenda-store';
import { PrismaService } from './prisma.service';

/** Guarda a agenda cifrada (AES-256-GCM, amarrada ao userId: a linha de uma pessoa não abre como se fosse de outra). */
@Injectable()
export class PrismaSigaaAgendaStore extends SigaaAgendaStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cipher: SecretCipher,
  ) {
    super();
  }

  async get(userId: string): Promise<SavedAgenda | null> {
    const row = await this.prisma.sigaaAgendaSnapshot.findUnique({ where: { userId } });
    if (!row) return null;
    try {
      const plain = this.cipher.decrypt({ ciphertext: row.ciphertext, iv: row.iv, authTag: row.authTag }, userId);
      const parsed = JSON.parse(plain) as AgendaSigaa;
      // `quando` é Date na leitura ao vivo; no JSON vira texto.
      return { agenda: { ...parsed, prazos: parsed.prazos.map((p) => ({ ...p, quando: new Date(p.quando) })) }, readAt: row.readAt };
    } catch {
      // Cópia ilegível (chave trocada, linha corrompida): é como se não houvesse; a próxima leitura ao vivo a refaz.
      return null;
    }
  }

  async put(userId: string, agenda: AgendaSigaa, readAt: Date): Promise<void> {
    const sealed = this.cipher.encrypt(JSON.stringify(agenda), userId);
    const data = { ciphertext: sealed.ciphertext, iv: sealed.iv, authTag: sealed.authTag, readAt };
    await this.prisma.sigaaAgendaSnapshot.upsert({ where: { userId }, create: { userId, ...data }, update: data });
  }
}
