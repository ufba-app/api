import { MailValidationError, normalizeAddress, normalizeMail } from '../../../application/gmail/outgoing-mail';
import type { OutgoingMail } from '../../../application/ports/gmail';

export type { OutgoingMail };

const CRLF = '\r\n';
/** Message-ID no formato `<...>` sem espaço, controle nem colchetes extras. */
const MESSAGE_ID = /^<[\x21-\x3b\x3d\x3f-\x7e]{1,255}>$/;
const MAX_REFERENCES = 20;
const FOLD_AT = 76;
/** 39 bytes -> 52 chars base64 -> palavra de 64 colunas; com "Subject: " dá 73 (<= 75). */
const WORD_BYTES = 39;

function encodeSubject(subject: string): string {
  // ASCII imprimível: texto puro (o assunto já foi validado sem CR/LF/controle)
  if (/^[ -~]*$/.test(subject) && !subject.includes('=?')) return subject;
  const words: string[] = [];
  let chunk = '';
  let bytes = 0;
  for (const ch of Array.from(subject)) {
    const n = Buffer.byteLength(ch, 'utf8');
    if (bytes + n > WORD_BYTES) {
      words.push(chunk);
      chunk = '';
      bytes = 0;
    }
    chunk += ch;
    bytes += n;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`).join(CRLF + ' ');
}

/** Dobra uma lista de itens separados por `sep` em linhas de até ~76 colunas (itens nunca são cortados). */
function foldList(name: string, items: string[], sep: string): string {
  const lines: string[] = [];
  let line = `${name}: `;
  items.forEach((item, i) => {
    const piece = item + (i < items.length - 1 ? sep.trimEnd() : '');
    if (line.length > name.length + 2 && line.length + 1 + piece.length > FOLD_AT) {
      lines.push(line.trimEnd());
      line = ' ' + piece;
    } else {
      line += (line.endsWith(' ') ? '' : ' ') + piece;
    }
  });
  lines.push(line);
  return lines.join(CRLF);
}

function wrap76(b64: string): string {
  return b64.replace(/.{1,76}/g, '$&' + CRLF).replace(/\r\n$/, '');
}

/**
 * Monta a mensagem RFC 2822 (texto puro, UTF-8) em base64url, pronta para `users.messages.send`.
 * Revalida tudo (endereços, assunto, limites) ANTES de montar: CR/LF em assunto ou endereço é recusado. Sem Bcc.
 * `reply`: cabeçalhos da mensagem respondida (vêm de terceiros: Message-ID inválido é recusado e referências
 * inválidas são descartadas).
 */
export function buildRawMessage(from: string, m: OutgoingMail, reply?: { messageId: string; references: string }): string {
  const sender = normalizeAddress(from);
  const mail = normalizeMail(m);

  let replyHeaders: string[] = [];
  // O assunto já vem FINAL (o serviço deriva "Re: <assunto da conversa>" e o resumo/hash cobrem exatamente ele).
  const subject = mail.subject;
  if (reply) {
    if (typeof reply.messageId !== 'string' || !MESSAGE_ID.test(reply.messageId)) {
      throw new MailValidationError('A conversa respondida não tem um Message-ID válido');
    }
    const refs = (typeof reply.references === 'string' ? reply.references : '')
      .split(/\s+/)
      .filter((r) => MESSAGE_ID.test(r))
      .filter((r) => r !== reply.messageId);
    const all = [...refs.slice(-(MAX_REFERENCES - 1)), reply.messageId];
    replyHeaders = [`In-Reply-To: ${reply.messageId}`, foldList('References', all, ' ')];
  }

  const headers = [
    `From: ${sender}`,
    foldList('To', mail.to, ', '),
    ...(mail.cc.length ? [foldList('Cc', mail.cc, ', ')] : []),
    `Subject: ${encodeSubject(subject)}`,
    ...replyHeaders,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  ];
  const body = wrap76(Buffer.from(mail.text.replace(/\n/g, CRLF), 'utf8').toString('base64'));
  return Buffer.from(headers.join(CRLF) + CRLF + CRLF + body + CRLF, 'utf8').toString('base64url');
}
