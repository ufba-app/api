import { Injectable } from '@nestjs/common';
import { GmailSendAuditRepository, type GmailSendAuditEntry } from '../../application/ports/gmail-send-audit';
import { PrismaService } from './prisma.service';

@Injectable()
export class PrismaGmailSendAuditRepository extends GmailSendAuditRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async record(e: GmailSendAuditEntry): Promise<void> {
    // lista explícita: nenhum campo extra do objeto recebido chega ao banco
    await this.prisma.gmailSendAudit.create({
      data: { userId: e.userId, clientId: e.clientId, at: e.at, recipientCount: e.recipientCount, result: e.result },
    });
  }
}
