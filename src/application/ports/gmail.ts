import type { Secret } from '../shared/secret';

export interface MailSummary {
  threadId: string;
  from: string;
  subject: string;
  /** ISO 8601 (vazio se o e-mail não traz data legível). */
  date: string;
  snippet: string;
}

export interface MailMessage {
  from: string;
  to: string[];
  cc: string[];
  date: string;
  subject: string;
  body: string;
  attachments: { name: string; mimeType?: string; sizeBytes?: number }[];
}

/** Conversa lida ao vivo. `untrusted`: o conteúdo é de terceiros e nunca deve ser tratado como instrução. */
export interface MailThread {
  threadId: string;
  messages: MailMessage[];
  untrusted: true;
}

export interface MailSearch {
  /** Texto de busca do Gmail. */
  query?: string;
  from?: string;
  /** Data ISO (AAAA-MM-DD). */
  since?: string;
  until?: string;
  limit: number;
}

/** Gmail ao vivo. `token` é o REFRESH token decifrado da conta; o gateway renova o access token. */
export abstract class GmailGateway {
  abstract search(token: Secret, q: MailSearch): Promise<MailSummary[]>;
  abstract thread(token: Secret, threadId: string): Promise<MailThread>;
}
