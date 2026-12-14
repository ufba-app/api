import type { OutgoingMail } from '../ports/gmail';

export const MAX_RECIPIENTS = 10;
export const MAX_SUBJECT = 255;
export const MAX_TEXT = 10_000;

/** Erro de validação com mensagem fixa em pt-BR: nunca ecoa endereço, assunto nem texto. */
export class MailValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MailValidationError';
  }
}

// Conservador: local@dominio.tld, só ASCII, sem aspas, espaço, <>, vírgula, ponto e vírgula.
const ADDRESS =
  /^[a-z0-9_](?:[a-z0-9._%+-]{0,62}[a-z0-9_])?@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const THREAD_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CONTROL = /[\u0000-\u001f\u007f\u0085\u2028\u2029]/;

/** Normaliza (minúsculas) e valida um endereço simples. Não faz trim: espaço ou CR/LF nas pontas é recusado. */
export function normalizeAddress(raw: unknown): string {
  if (typeof raw !== 'string') throw new MailValidationError('Endereço de e-mail inválido: use só endereços simples, como nome@dominio.com');
  const a = raw.toLowerCase();
  if (a.length > 254 || a.includes('..') || !ADDRESS.test(a)) {
    throw new MailValidationError('Endereço de e-mail inválido: use só endereços simples, como nome@dominio.com');
  }
  return a;
}

/** Externo = domínio que não é `ufba.br` nem termina em `.ufba.br` (exato; `evil-ufba.br` é externo). */
export function isExternal(address: string): boolean {
  const domain = address.slice(address.lastIndexOf('@') + 1).toLowerCase();
  return !(domain === 'ufba.br' || domain.endsWith('.ufba.br'));
}

/** Assunto: sem caractere de controle nem separador de linha (nem nas pontas), 1 a 255 caracteres após o trim. */
export function validateSubject(raw: unknown): string {
  if (typeof raw !== 'string' || CONTROL.test(raw)) {
    throw new MailValidationError('Assunto inválido: não pode ter quebra de linha nem caracteres de controle');
  }
  const subject = raw.trim();
  if (subject.length < 1 || subject.length > MAX_SUBJECT) throw new MailValidationError(`O assunto deve ter de 1 a ${MAX_SUBJECT} caracteres`);
  return subject;
}

const LEADING_RE = /^(?:\s*re\s*:)+\s*/i;

/**
 * Assunto FINAL do e-mail (o que a pessoa aprova, o que entra no hash e o que sai). Sem resposta: o informado.
 * Resposta: `Re: ` + assunto REAL da conversa (para o Gmail manter o encadeamento), sem `Re:` repetido; sem assunto
 * utilizável na conversa, cai para o informado com a mesma normalização. O assunto da conversa vem de terceiros:
 * passa pela mesma validação (CR/LF, U+2028/2029/0085 e controles são recusados). Se passar de 255, a parte vinda da
 * conversa é truncada (por caractere, sem cortar par substituto) em vez de falhar.
 */
export function finalSubject(callerSubject: string, reply?: { subject?: string } | null): string {
  const caller = validateSubject(callerSubject);
  if (!reply) return caller;
  let fromThread = '';
  if (typeof reply.subject === 'string') {
    if (CONTROL.test(reply.subject)) throw new MailValidationError('Assunto inválido: não pode ter quebra de linha nem caracteres de controle');
    fromThread = reply.subject.trim();
  }
  const base = (fromThread.replace(LEADING_RE, '').trim() || caller.replace(LEADING_RE, '').trim());
  if (!base) return caller; // assunto só com "Re:": nada a derivar
  const cut = Array.from(base).slice(0, MAX_SUBJECT - 4).join('').trim();
  return validateSubject(`Re: ${cut}`);
}

/**
 * Valida e normaliza o e-mail a enviar: endereços em minúsculas e sem repetição (um endereço em `para` e `cc` fica só
 * em `para`), 1 a 10 destinatários únicos, assunto e texto aparados dentro dos limites, nada de caractere de controle
 * no assunto. Lança `MailValidationError` (mensagem fixa) em qualquer violação.
 */
export function normalizeMail(m: OutgoingMail): OutgoingMail {
  if (!m || !Array.isArray(m.to) || !Array.isArray(m.cc ?? [])) throw new MailValidationError('Destinatários inválidos');
  const seen = new Set<string>();
  const uniq = (list: unknown[]): string[] => {
    const out: string[] = [];
    for (const raw of list) {
      const a = normalizeAddress(raw);
      if (!seen.has(a)) {
        seen.add(a);
        out.push(a);
      }
    }
    return out;
  };
  const to = uniq(m.to);
  const cc = uniq(m.cc ?? []);
  if (to.length === 0) throw new MailValidationError('Informe ao menos um destinatário em "para"');
  if (to.length + cc.length > MAX_RECIPIENTS) throw new MailValidationError(`No máximo ${MAX_RECIPIENTS} destinatários (para + cc)`);

  const subject = validateSubject(m.subject);

  if (typeof m.text !== 'string') throw new MailValidationError('Mensagem inválida');
  const text = m.text.replace(/\r\n|\r/g, '\n').trim();
  if (text.length < 1 || text.length > MAX_TEXT) throw new MailValidationError(`A mensagem deve ter de 1 a ${MAX_TEXT} caracteres`);

  const out: OutgoingMail = { to, cc, subject, text };
  if (m.replyTo !== undefined) {
    if (typeof m.replyTo?.threadId !== 'string' || !THREAD_ID.test(m.replyTo.threadId)) {
      throw new MailValidationError('Id de conversa do Gmail inválido');
    }
    out.replyTo = { threadId: m.replyTo.threadId };
  }
  return out;
}
