import { PrismaGmailSendAuditRepository } from './prisma-gmail-send-audit.repository';
import type { PrismaService } from './prisma.service';

describe('PrismaGmailSendAuditRepository', () => {
  it('record grava só os campos permitidos, ignorando texto livre que chegue por engano', async () => {
    const prisma = { gmailSendAudit: { create: jest.fn().mockResolvedValue({}) } };
    const repo = new PrismaGmailSendAuditRepository(prisma as unknown as PrismaService);
    const at = new Date('2026-12-14T12:00:00Z');
    await repo.record({ userId: 'u', clientId: 'app', at, recipientCount: 2, result: 'sent', subject: 'X', to: ['a@b.c'] } as never);
    expect(prisma.gmailSendAudit.create).toHaveBeenCalledWith({
      data: { userId: 'u', clientId: 'app', at, recipientCount: 2, result: 'sent' },
    });
  });
});
