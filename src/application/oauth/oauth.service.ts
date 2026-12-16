import { randomBytes } from 'node:crypto';
import {
  ChaveDoClientePort,
  OAuthClient,
  OAuthStore,
  PendingAuthorization,
  TokenRecord,
  UserDirectory,
} from './oauth-ports';
import { randomToken, sha256Base64Url, verifyPkceS256 } from './pkce';
import { redirectUriAllowed } from './redirect-uri';
import type { Authenticator } from '../ports/authenticator';

export const ACCESS_TTL_S = 60 * 60;
export const REFRESH_TTL_S = 60 * 60 * 24 * 30;
/** Sessão do app web: 30 dias desde o último uso. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Uso de token gravado no máximo a cada... (evita uma escrita por requisição). */
const SESSION_TOUCH_EVERY_MS = 60 * 60 * 1000;
const ACCESS_TOUCH_EVERY_MS = 10 * 60 * 1000;
const CODE_TTL_MS = 5 * 60 * 1000;
export const PENDING_TTL_MS = 15 * 60 * 1000;

/**
 * Erros da transação do /authorize (pedido em andamento). Dois motivos distintos, com mensagem própria e fixa (sem
 * id nem dado de ninguém): venceu (vale 15 min) ou não existe mais (já foi usada: uso único, ou nunca existiu).
 */
function transacaoExpirada(atrasoMs: number): OAuthError {
  const min = Math.max(1, Math.round(atrasoMs / 60_000));
  return new OAuthError(
    'invalid_request',
    `transação expirada há ${min} min (ela vale ${PENDING_TTL_MS / 60_000} min); recomece a autorização`,
  );
}
function transacaoNaoEncontrada(): OAuthError {
  return new OAuthError('invalid_request', 'transação não encontrada ou já utilizada; recomece a autorização');
}

/** Quem resolve um client_id (registro dinâmico no banco, ou documento de metadados quando é uma URL https). */
export interface ClientResolver {
  get(clientId: string): Promise<OAuthClient | null>;
}

/** Erro OAuth no formato RFC 6749 (`error` + `error_description`). */
export class OAuthError extends Error {
  constructor(
    readonly error: string,
    description: string,
    readonly status = 400,
  ) {
    super(description);
  }
}

export interface TokenVerificado {
  userId: string;
  clientId: string;
  chave?: Buffer;
  /** Só em sessão do web: quando ela vence (ms), já com a renovação deste uso. */
  expiresAt?: number;
}

/** Separa `base.K` (K em base64url, 32 bytes). Sufixo ausente ou inválido = sem chave (o token inteiro segue sendo a base). */
export function splitToken(token: string): { base: string; chave?: Buffer } {
  const i = token.lastIndexOf('.');
  if (i < 0) return { base: token };
  const chave = Buffer.from(token.slice(i + 1), 'base64url');
  if (chave.length !== 32) return { base: token };
  return { base: token.slice(0, i), chave };
}

export interface AuthorizeParams {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  state?: string;
  scope?: string;
  code_challenge?: string;
  code_challenge_method?: string;
}

export interface TokenParams {
  grant_type?: string;
  code?: string;
  redirect_uri?: string;
  client_id?: string;
  code_verifier?: string;
  refresh_token?: string;
}

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/** Esquemas que nunca servem de redirect (executam código, leem arquivo ou não são "de aplicativo"). */
const BLOCKED_SCHEMES = new Set([
  'javascript:',
  'data:',
  'vbscript:',
  'file:',
  'blob:',
  'about:',
  'ftp:',
  'ws:',
  'wss:',
  'mailto:',
  'tel:',
  'sms:',
  'chrome:',
  'chrome-extension:',
]);

/**
 * https; http só em loopback (clientes CLI como o Claude Code, porta livre: ver redirect-uri.ts); ou esquema PRIVADO de
 * aplicativo nativo (`cursor://…`, `vscode://…`, `com.exemplo.app:/cb`; RFC 8252 §7.1), comparado de forma EXATA, sem curinga.
 * Sem credenciais na URL e sem fragmento.
 */
export function isValidRedirectUri(uri: string): boolean {
  try {
    const u = new URL(uri);
    if (u.hash || u.username || u.password) return false;
    if (u.protocol === 'https:') return true;
    if (u.protocol === 'http:') return isLoopback(u.hostname);
    return !BLOCKED_SCHEMES.has(u.protocol) && !uri.includes('*') && /^[a-z][a-z0-9+.-]*:$/.test(u.protocol);
  } catch {
    return false;
  }
}

export class OAuthService {
  constructor(
    private readonly store: OAuthStore,
    private readonly users: UserDirectory,
    private readonly now: () => number = Date.now,
    private readonly chaves?: ChaveDoClientePort,
    private readonly clients?: ClientResolver,
  ) {}

  private getClient(clientId: string): Promise<OAuthClient | null> {
    return this.clients ? this.clients.get(clientId) : this.store.getClient(clientId);
  }

  async registerClient(body: { redirect_uris?: unknown; client_name?: unknown }): Promise<OAuthClient> {
    const uris = body.redirect_uris;
    if (!Array.isArray(uris) || uris.length === 0 || !uris.every((u) => typeof u === 'string' && isValidRedirectUri(u))) {
      throw new OAuthError('invalid_redirect_uri', 'redirect_uris deve listar URLs https, http em localhost ou esquema privado do aplicativo');
    }
    const client: OAuthClient = {
      clientId: randomToken(16),
      clientName: typeof body.client_name === 'string' ? body.client_name.slice(0, 100) : undefined,
      redirectUris: uris as string[],
      createdAt: this.now(),
    };
    await this.store.saveClient(client);
    return client;
  }

  /** Valida o pedido de /authorize e abre a transação. Erros aqui NÃO redirecionam (cliente/URI não confiáveis). */
  async begin(p: AuthorizeParams): Promise<PendingAuthorization> {
    const client = p.client_id ? await this.getClient(p.client_id) : null;
    if (!client) throw new OAuthError('invalid_client', 'client_id desconhecido');
    // Exato, exceto a porta de loopback http (RFC 8252 §7.3): o app nativo usa uma porta livre a cada autorização.
    if (!p.redirect_uri || !redirectUriAllowed(client.redirectUris, p.redirect_uri)) {
      throw new OAuthError('invalid_request', 'redirect_uri não registrado');
    }
    if (p.response_type !== 'code') throw new OAuthError('unsupported_response_type', 'use response_type=code');
    if (!p.code_challenge || p.code_challenge_method !== 'S256') {
      throw new OAuthError('invalid_request', 'PKCE S256 é obrigatório');
    }
    const pending: PendingAuthorization = {
      id: randomToken(),
      clientId: client.clientId,
      redirectUri: p.redirect_uri,
      state: p.state,
      codeChallenge: p.code_challenge,
      scope: p.scope,
      expiresAt: this.now() + PENDING_TTL_MS,
    };
    await this.store.savePending(pending);
    return pending;
  }

  async pending(id: string | undefined): Promise<PendingAuthorization> {
    const p = id ? await this.store.getPending(id) : null;
    if (!p) throw transacaoNaoEncontrada();
    if (p.expiresAt <= this.now()) throw transacaoExpirada(this.now() - p.expiresAt);
    return p;
  }

  /** O pedido como está guardado, inclusive expirado (o app web distingue 404 de 410). */
  findPending(id: string): Promise<PendingAuthorization | null> {
    return this.store.getPending(id);
  }

  /** Liga o pedido a quem aprovou (app web) e emite o code. */
  /**
   * Liga o pedido a quem está decidindo (app web), atomicamente. Tem que vir ANTES de qualquer coisa que dependa de
   * quem é o dono (ex.: abrir a senha do SIGAA). false = pedido de outra pessoa, expirado ou inexistente.
   */
  claim(id: string, userId: string): Promise<boolean> {
    return this.store.claimPending(id, userId, this.now());
  }

  /** Recusa um pedido que já é de `userId` (ver `claim`). */
  async denyAs(id: string, userId: string): Promise<string> {
    if (!(await this.claim(id, userId))) throw new OAuthError('access_denied', 'pedido indisponível', 403);
    return this.deny(id);
  }

  async identify(id: string, email: string, name?: string): Promise<PendingAuthorization> {
    const p = await this.pending(id);
    const clean = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new OAuthError('invalid_request', 'e-mail inválido');
    const user = await this.users.findOrCreateByEmail(clean, name);
    const next = { ...p, userId: user.id };
    await this.store.savePending(next);
    return next;
  }

  /** Emite o authorization code e devolve a URL de retorno ao cliente. */
  async complete(id: string): Promise<string> {
    const current = await this.pending(id);
    if (!current.userId) throw new OAuthError('access_denied', 'usuário não identificado', 403);
    // Uso único atômico: de duas conclusões simultâneas só uma emite code (e só ela leva a senha do cofre).
    const p = await this.store.takePending(id);
    if (!p) throw transacaoNaoEncontrada();
    if (!p.userId || p.userId !== current.userId) throw transacaoNaoEncontrada();
    if (p.expiresAt <= this.now()) throw transacaoExpirada(this.now() - p.expiresAt);
    const code = randomToken();
    await this.store.saveCode({
      code,
      clientId: p.clientId,
      redirectUri: p.redirectUri,
      userId: p.userId,
      codeChallenge: p.codeChallenge,
      scope: p.scope,
      expiresAt: this.now() + CODE_TTL_MS,
    });
    this.chaves?.vincularCodigo(id, sha256Base64Url(code));
    return this.redirectBack(p, { code });
  }

  async deny(id: string): Promise<string> {
    await this.pending(id);
    const p = await this.store.takePending(id);
    if (!p) throw transacaoNaoEncontrada();
    return this.redirectBack(p, { error: 'access_denied' });
  }

  private redirectBack(p: PendingAuthorization, params: Record<string, string>): string {
    const url = new URL(p.redirectUri);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    if (p.state) url.searchParams.set('state', p.state);
    return url.toString();
  }

  async token(p: TokenParams) {
    if (p.grant_type === 'authorization_code') return this.fromCode(p);
    if (p.grant_type === 'refresh_token') return this.fromRefresh(p);
    throw new OAuthError('unsupported_grant_type', 'use authorization_code ou refresh_token');
  }

  private async redeemCode(p: TokenParams) {
    const rec = p.code ? await this.store.takeCode(p.code) : null;
    if (!rec) throw new OAuthError('invalid_grant', 'code inválido, expirado ou já usado');
    if (rec.clientId !== p.client_id || rec.redirectUri !== p.redirect_uri) {
      throw new OAuthError('invalid_grant', 'client_id/redirect_uri não conferem');
    }
    if (!p.code_verifier || !verifyPkceS256(p.code_verifier, rec.codeChallenge)) {
      throw new OAuthError('invalid_grant', 'code_verifier não confere');
    }
    return rec;
  }

  /**
   * Sessão do app web: troca o code (PKCE) do cliente da casa por UM token `session` com K nova, guardado pelo
   * chamador num cookie HttpOnly. Sem access/refresh: a validade é renovada a cada uso (ver `verifySession`).
   */
  async createSession(webClientId: string, p: { code?: string; codeVerifier?: string; redirectUri?: string }) {
    const rec = await this.redeemCode({
      grant_type: 'authorization_code',
      client_id: webClientId,
      code: p.code,
      code_verifier: p.codeVerifier,
      redirect_uri: p.redirectUri,
    });
    const token = randomToken() + '.' + randomBytes(32).toString('base64url');
    await this.store.saveToken({
      tokenHash: sha256Base64Url(token),
      kind: 'session',
      clientId: rec.clientId,
      userId: rec.userId,
      expiresAt: this.now() + SESSION_TTL_MS,
      createdAt: this.now(),
      lastUsedAt: this.now(),
    });
    return { token, userId: rec.userId, maxAgeMs: SESSION_TTL_MS };
  }

  /** Sessão válida → quem é e a K. Estende a validade (no máximo 1 escrita por hora). */
  async verifySession(token: string): Promise<TokenVerificado | null> {
    const hash = sha256Base64Url(token);
    const rec = await this.store.getToken(hash);
    if (!rec || rec.kind !== 'session') return null;
    const now = this.now();
    let expiresAt = rec.expiresAt;
    if (now - (rec.lastUsedAt ?? rec.createdAt ?? 0) >= SESSION_TOUCH_EVERY_MS) {
      expiresAt = now + SESSION_TTL_MS;
      await this.store.touchToken(hash, now, expiresAt);
    }
    const { chave } = splitToken(token);
    return { userId: rec.userId, clientId: rec.clientId, ...(chave ? { chave } : {}), ...(expiresAt ? { expiresAt } : {}) };
  }

  async revokeToken(token: string): Promise<void> {
    await this.store.deleteToken(sha256Base64Url(token));
  }

  private async fromCode(p: TokenParams) {
    const rec = await this.redeemCode(p);
    // Falha ao gravar a chave nunca derruba o /token: emite sem K (o SIGAA pede nova autenticação depois).
    const chave = await this.chaves
      ?.gravarNoToken(sha256Base64Url(p.code!), { userId: rec.userId, clientId: rec.clientId })
      .catch(() => null);
    return this.issue(rec.clientId, rec.userId, rec.scope, chave ?? undefined);
  }

  private async fromRefresh(p: TokenParams) {
    const hash = p.refresh_token ? sha256Base64Url(p.refresh_token) : '';
    const rec = hash ? await this.store.getToken(hash) : null;
    if (!rec || rec.kind !== 'refresh' || rec.clientId !== p.client_id) {
      throw new OAuthError('invalid_grant', 'refresh_token inválido ou expirado');
    }
    await this.store.deleteToken(hash); // rotação: cada refresh vale uma vez
    return this.issue(rec.clientId, rec.userId, rec.scope, splitToken(p.refresh_token!).chave);
  }

  private async issue(clientId: string, userId: string, scope?: string, chave?: Buffer) {
    const sufixo = chave ? '.' + chave.toString('base64url') : '';
    const access = randomToken() + sufixo;
    const refresh = randomToken() + sufixo;
    const base = { clientId, userId, scope };
    const rec = (kind: TokenRecord['kind'], token: string, ttl: number): TokenRecord => ({
      ...base,
      tokenHash: sha256Base64Url(token),
      kind,
      expiresAt: this.now() + ttl * 1000,
    });
    await this.store.saveToken(rec('access', access, ACCESS_TTL_S));
    await this.store.saveToken(rec('refresh', refresh, REFRESH_TTL_S));
    return {
      access_token: access,
      token_type: 'Bearer' as const,
      expires_in: ACCESS_TTL_S,
      refresh_token: refresh,
      ...(scope ? { scope } : {}),
    };
  }

  /** Resolve um access token OAuth; null se não for um (o chamador tenta a chave de API). */
  async verifyAccessToken(token: string): Promise<TokenVerificado | null> {
    const hash = sha256Base64Url(token);
    const rec = await this.store.getToken(hash);
    if (!rec || rec.kind !== 'access') return null;
    // "Último uso" na lista de apps autorizados: no máximo uma escrita a cada 10 min por token.
    const now = this.now();
    if (now - (rec.lastUsedAt ?? 0) >= ACCESS_TOUCH_EVERY_MS) {
      await this.store.touchToken(hash, now).catch(() => undefined);
    }
    const { chave } = splitToken(token);
    return { userId: rec.userId, clientId: rec.clientId, ...(chave ? { chave } : {}) };
  }
}

/** Autenticador do Bearer para tokens de acesso OAuth do serviço (entra em AUTHENTICATORS ao lado da chave de API). */
export class OAuthAccessTokenAuthenticator implements Authenticator {
  constructor(private readonly oauth: OAuthService) {}

  authenticate(token: string): Promise<TokenVerificado | null> {
    return this.oauth.verifyAccessToken(token);
  }
}
