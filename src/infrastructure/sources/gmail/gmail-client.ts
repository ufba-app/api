import type { GmailGateway, MailMessage, MailSearch, MailSummary, MailThread } from '../../../application/ports/gmail';
import type { Secret } from '../../../application/shared/secret';
import { SourceError } from '../../../application/ports/source-gateway';
import { GoogleApiError, type FetchFn, type GoogleAuth } from '../google/google-http';
import { attachmentsOf, mimeToText, type GmailPayload } from './mime-text';

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';
export const MAX_RESULTS = 20;
const DEFAULT_QUERY = 'in:inbox newer_than:14d';
const PARALLEL = 5;
/** Ids do Gmail são hexadecimais; nada de barra, `?` ou `..` no caminho. */
const ID_OK = /^[A-Za-z0-9_-]{1,64}$/;

interface GmThread {
  id?: string;
  snippet?: string;
  messages?: GmMessage[];
}
interface GmMessage {
  internalDate?: string;
  payload?: GmailPayload;
}

const CONTROL = /[\u0000-\u001f\u007f]/g;
const clean = (s: string) => s.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();

/** `AAAA-MM-DD...` → `AAAA/MM/DD` (formato do Gmail). */
function gmailDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) throw new SourceError('UNSUPPORTED_SCOPE', 'Data inválida: use o formato AAAA-MM-DD');
  return `${m[1]}/${m[2]}/${m[3]}`;
}

function buildQuery(q: MailSearch): string {
  const query = q.query ? clean(q.query) : '';
  // Parênteses fora do valor de `from:(...)` não podem fechá-lo antes da hora.
  const from = q.from ? clean(q.from.replace(/[()]/g, ' ')) : '';
  const parts: string[] = [];
  if (query) parts.push(query);
  if (from) parts.push(`from:(${from})`);
  if (!query && !from) parts.push(DEFAULT_QUERY);
  if (q.since) parts.push(`after:${gmailDate(q.since)}`);
  if (q.until) parts.push(`before:${gmailDate(q.until)}`);
  return parts.join(' ');
}

function header(p: GmailPayload | undefined, name: string): string {
  const h = p?.headers?.find((x) => x.name?.toLowerCase() === name.toLowerCase());
  return clean(h?.value ?? '');
}

function isoDate(p: GmailPayload | undefined, internalDate?: string): string {
  const t = new Date(header(p, 'Date')).getTime();
  if (Number.isFinite(t)) return new Date(t).toISOString();
  const n = Number(internalDate);
  return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : '';
}

const addresses = (v: string): string[] => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);

/** Gmail v1 AO VIVO com o refresh token da conta (app interno). Mensagens de erro são fixas: nunca ecoam a resposta do Google. */
export class GmailClient implements GmailGateway {
  constructor(
    private readonly auth: GoogleAuth,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  /** 1 chamada de lista + 1 de metadados por conversa (no máximo 20). */
  async search(token: Secret, q: MailSearch): Promise<MailSummary[]> {
    const limit = Math.min(Math.max(Math.trunc(q.limit) || 1, 1), MAX_RESULTS);
    const url = new URL(`${BASE}/threads`);
    url.searchParams.set('q', buildQuery(q));
    url.searchParams.set('maxResults', String(limit));
    const list = await this.get<{ threads?: GmThread[] }>(token, url);
    const threads = (list.threads ?? []).filter((t): t is GmThread & { id: string } => !!t.id && ID_OK.test(t.id)).slice(0, limit);
    const out: MailSummary[] = [];
    for (let i = 0; i < threads.length; i += PARALLEL) {
      const lote = await Promise.all(
        threads.slice(i, i + PARALLEL).map(async (t) => {
          const u = new URL(`${BASE}/threads/${t.id}`);
          u.searchParams.set('format', 'metadata');
          for (const h of ['From', 'Subject', 'Date']) u.searchParams.append('metadataHeaders', h);
          const full = await this.get<GmThread>(token, u);
          const first = full.messages?.[0];
          const last = full.messages?.[full.messages.length - 1];
          return {
            threadId: t.id,
            from: header(last?.payload, 'From'),
            subject: header(first?.payload, 'Subject'),
            date: isoDate(last?.payload, last?.internalDate),
            snippet: clean(t.snippet ?? ''),
          };
        }),
      );
      out.push(...lote);
    }
    return out;
  }

  async thread(token: Secret, threadId: string): Promise<MailThread> {
    if (!ID_OK.test(threadId)) throw new SourceError('UNSUPPORTED_SCOPE', 'Id de conversa do Gmail inválido');
    const url = new URL(`${BASE}/threads/${threadId}`);
    url.searchParams.set('format', 'full');
    const t = await this.get<GmThread>(token, url);
    const messages: MailMessage[] = (t.messages ?? []).map((m) => ({
      from: header(m.payload, 'From'),
      to: addresses(header(m.payload, 'To')),
      cc: addresses(header(m.payload, 'Cc')),
      date: isoDate(m.payload, m.internalDate),
      subject: header(m.payload, 'Subject'),
      body: m.payload ? mimeToText(m.payload) : '',
      attachments: m.payload ? attachmentsOf(m.payload) : [],
    }));
    return { threadId, messages, untrusted: true };
  }

  private async get<T>(refreshToken: Secret, url: URL): Promise<T> {
    let access: Secret;
    try {
      access = await this.auth.accessToken(refreshToken);
    } catch (e) {
      // Renovação recusada (invalid_grant = 400, ou 401): a pessoa precisa conectar de novo.
      if (e instanceof GoogleApiError && (e.status === 400 || e.status === 401)) {
        throw new SourceError('REAUTH_NEEDED', 'O Gmail recusou o acesso guardado');
      }
      throw new SourceError('UNAVAILABLE', 'Gmail indisponível no momento');
    }
    let res: Response;
    try {
      res = await this.fetchFn(url, { headers: { authorization: `Bearer ${access.reveal()}` } });
    } catch {
      throw new SourceError('UNAVAILABLE', 'Gmail indisponível no momento');
    }
    if (!res.ok) throw erroDoGmail(res.status);
    return (await res.json()) as T;
  }
}

/** Mensagens fixas em pt-BR; o corpo da resposta nunca entra. */
function erroDoGmail(status: number): SourceError {
  if (status === 401) return new SourceError('REAUTH_NEEDED', 'O Gmail recusou o acesso guardado');
  if (status === 403) return new SourceError('CREDENTIAL_REJECTED', 'O Gmail negou a leitura: confira se a permissão de leitura foi concedida');
  if (status === 404) return new SourceError('UNSUPPORTED_SCOPE', 'Conversa não encontrada no Gmail');
  if (status === 400) return new SourceError('UNSUPPORTED_SCOPE', 'O Gmail não aceitou essa busca');
  if (status === 429) return new SourceError('UNAVAILABLE', 'O Gmail limitou as consultas: tente de novo em alguns minutos');
  return new SourceError('UNAVAILABLE', 'Gmail indisponível no momento');
}
