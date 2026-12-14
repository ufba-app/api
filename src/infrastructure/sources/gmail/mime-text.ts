import * as cheerio from 'cheerio';

export interface GmailPayload {
  mimeType?: string;
  filename?: string;
  headers?: { name?: string; value?: string }[];
  body?: { data?: string; size?: number; attachmentId?: string };
  parts?: GmailPayload[];
}

export const MAX_BODY_CHARS = 20_000;
export const TRUNCATED_MARK = '…[truncado]';

const MAX_DEPTH = 20;
const MAX_HTML_CHARS = 200_000;

const BLOCKS = 'p,div,li,tr,h1,h2,h3,h4,h5,h6,blockquote,pre,table,ul,ol,section,article,header,footer';

function decode(data: string | undefined): string {
  return data ? Buffer.from(data, 'base64url').toString('utf8') : '';
}

function htmlToText(html: string): string {
  const $ = cheerio.load(html.slice(0, MAX_HTML_CHARS));
  $('script,style,head,noscript,template').remove();
  $('br').replaceWith('\n');
  $(BLOCKS).each((_, el) => {
    $(el).append('\n');
  });
  return $.root()
    .text()
    .replace(/\r/g, '')
    .replace(/[ \t ]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Textos (já decodificados) das partes `mime` do corpo, descendo em qualquer multipart; anexos ficam de fora. */
function collect(p: GmailPayload, mime: string, out: string[], depth = 0): void {
  if (depth > MAX_DEPTH) return;
  if (p.parts?.length) {
    for (const child of p.parts) collect(child, mime, out, depth + 1);
    return;
  }
  if (p.filename) return;
  if ((p.mimeType ?? '').toLowerCase() === mime) {
    const t = decode(p.body?.data);
    if (t) out.push(t);
  }
}

/** Corpo legível: text/plain se houver; senão text/html convertido. Truncado em 20000 caracteres. */
export function mimeToText(payload: GmailPayload): string {
  const plain: string[] = [];
  collect(payload, 'text/plain', plain);
  let text = plain.join('\n').trim();
  if (!text) {
    const htmls: string[] = [];
    collect(payload, 'text/html', htmls);
    text = htmls.map(htmlToText).filter(Boolean).join('\n');
  }
  return text.length > MAX_BODY_CHARS ? text.slice(0, MAX_BODY_CHARS) + TRUNCATED_MARK : text;
}

/** Anexos (partes com nome de arquivo), em qualquer nível. */
export function attachmentsOf(p: GmailPayload, out: { name: string; mimeType?: string; sizeBytes?: number }[] = [], depth = 0) {
  if (depth > MAX_DEPTH) return out;
  if (p.filename) {
    out.push({
      name: p.filename.replace(/[\r\n]/g, ' '),
      ...(p.mimeType ? { mimeType: p.mimeType } : {}),
      ...(typeof p.body?.size === 'number' ? { sizeBytes: p.body.size } : {}),
    });
  }
  for (const c of p.parts ?? []) attachmentsOf(c, out, depth + 1);
  return out;
}
