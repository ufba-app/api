export type GmailSendResult = 'sent' | 'error';

/** Só metadados do envio: nunca assunto, destinatário, texto nem id de conversa. */
export interface GmailSendAuditEntry {
  userId: string;
  /** Aplicativo (cliente OAuth) que pediu o envio. */
  clientId: string;
  at: Date;
  recipientCount: number;
  result: GmailSendResult;
}

export abstract class GmailSendAuditRepository {
  abstract record(e: GmailSendAuditEntry): Promise<void>;
}
