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

/** E-mail a enviar: só endereços simples, só texto. Validado e normalizado por `normalizeMail` antes de qualquer uso. */
export interface OutgoingMail {
  to: string[];
  cc: string[];
  subject: string;
  text: string;
  replyTo?: { threadId: string };
}

/** Cabeçalhos da última mensagem da conversa que se responde (valores vindos de terceiros: tratar como não confiáveis). */
export interface ReplyContext {
  messageId: string;
  references: string;
  subject: string;
}

/** Monta a mensagem RFC 2822 em base64url (implementada na infraestrutura: `buildRawMessage`). */
export type RawMessageBuilder = (from: string, m: OutgoingMail, reply?: { messageId: string; references: string }) => string;

/** Gmail ao vivo. `token` é o REFRESH token decifrado da conta; o gateway renova o access token. */
export abstract class GmailGateway {
  abstract search(token: Secret, q: MailSearch): Promise<MailSummary[]>;
  abstract thread(token: Secret, threadId: string): Promise<MailThread>;
  /** Cabeçalhos para responder à conversa. Conversa inexistente ou sem Message-ID: lança SourceError. */
  abstract replyContext(token: Secret, threadId: string): Promise<ReplyContext>;
  /** Envia a mensagem RFC 2822 (base64url). Nunca tenta de novo sozinho (evita e-mail duplicado). */
  abstract send(token: Secret, raw: string, threadId?: string): Promise<{ messageId: string; threadId: string }>;
}
