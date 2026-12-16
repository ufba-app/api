import type { Secret } from '../../../application/shared/secret';
import {
  AuthCode,
  ClassroomLinkPort,
  ClientLogo,
  GoogleLinkPort,
  LinkError,
  MoodleLinkPort,
  OAuthClient,
  OAuthStore,
  PendingAuthorization,
  SigaaLinkPort,
  TokenRecord,
  UserDirectory,
} from '../../../application/oauth/oauth-ports';

/** Store em memória (testes). Pedidos expirados voltam como estão: quem chama decide (ver OAuthStore). */
export class MemoryOAuthStore implements OAuthStore {
  private clients = new Map<string, OAuthClient>();
  private logos = new Map<string, ClientLogo>();
  private pending = new Map<string, PendingAuthorization>();
  private codes = new Map<string, AuthCode>();
  private tokens = new Map<string, TokenRecord>();

  async saveClient(c: OAuthClient) {
    this.clients.set(c.clientId, c);
  }
  async upsertClient(c: OAuthClient) {
    const prev = this.clients.get(c.clientId);
    const { logo, ...rest } = c;
    let logoHash = prev?.logoHash;
    if (logo === null) logoHash = undefined;
    if (logo) {
      this.logos.set(logo.hash, logo);
      logoHash = logo.hash;
    }
    this.clients.set(c.clientId, { ...rest, createdAt: prev?.createdAt ?? c.createdAt, ...(logoHash ? { logoHash } : {}) });
  }
  async getClient(id: string) {
    return this.clients.get(id) ?? null;
  }
  async getClientLogo(hash: string) {
    const l = this.logos.get(hash);
    return l ? { mime: l.mime, bytes: l.bytes } : null;
  }
  async savePending(p: PendingAuthorization) {
    this.pending.set(p.id, p);
  }
  async getPending(id: string) {
    return this.pending.get(id) ?? null;
  }
  async claimPending(id: string, userId: string, now: number) {
    const p = this.pending.get(id);
    if (!p || p.expiresAt <= now || (p.userId && p.userId !== userId)) return false;
    this.pending.set(id, { ...p, userId });
    return true;
  }
  async takePending(id: string) {
    const p = this.pending.get(id) ?? null;
    this.pending.delete(id);
    return p;
  }
  async deletePending(id: string) {
    this.pending.delete(id);
  }
  async saveCode(c: AuthCode) {
    this.codes.set(c.code, c);
  }
  async takeCode(code: string) {
    const c = this.codes.get(code);
    this.codes.delete(code);
    return c && c.expiresAt > Date.now() ? c : null;
  }
  async saveToken(t: TokenRecord) {
    this.tokens.set(t.tokenHash, { createdAt: Date.now(), ...t });
  }
  async getToken(hash: string) {
    const t = this.tokens.get(hash);
    return t && t.expiresAt > Date.now() ? t : null;
  }
  async deleteToken(hash: string) {
    this.tokens.delete(hash);
  }
  async listTokens(userId: string) {
    return [...this.tokens.values()].filter((t) => t.userId === userId && t.expiresAt > Date.now());
  }
  async deleteTokensOfClient(userId: string, clientId: string) {
    for (const [h, t] of this.tokens) if (t.userId === userId && t.clientId === clientId) this.tokens.delete(h);
  }
  async touchToken(hash: string, lastUsedAt: number, expiresAt?: number) {
    const t = this.tokens.get(hash);
    if (t) this.tokens.set(hash, { ...t, lastUsedAt, ...(expiresAt ? { expiresAt } : {}) });
  }
}

/** Usuários em memória (testes). */
export class MemoryUserDirectory implements UserDirectory {
  private byEmail = new Map<string, string>();
  async findOrCreateByEmail(email: string) {
    const key = email.trim().toLowerCase();
    let id = this.byEmail.get(key);
    if (!id) {
      id = `user-${this.byEmail.size + 1}`;
      this.byEmail.set(key, id);
    }
    return { id };
  }
  async findByEmail(email: string) {
    const id = this.byEmail.get(email.trim().toLowerCase());
    return id ? { id } : null;
  }
  async findProfile(userId: string) {
    for (const [email, id] of this.byEmail) if (id === userId) return { id, email, name: null };
    return null;
  }
  async deleteAccount(userId: string): Promise<void> {
    for (const [email, id] of this.byEmail) if (id === userId) this.byEmail.delete(email);
  }
}

/** Placeholder: o módulo Google ainda não entregou o vínculo. */
export class StubGoogleLink implements GoogleLinkPort {
  loginEnabled(): boolean {
    return false;
  }
  async startLoginUrl(): Promise<string> {
    throw new Error('Login com Google ainda não disponível');
  }
  async handleLoginCallback(): Promise<{ email: string; name?: string }> {
    throw new Error('Login com Google ainda não disponível');
  }
}

/** Classroom configurado, sem conta conectada. */
export class StubClassroomLink implements ClassroomLinkPort {
  enabled() {
    return true;
  }
  apps(): ('ufba' | 'convidado')[] {
    return ['ufba', 'convidado'];
  }
  async startUrl(): Promise<string> {
    throw new Error('Vínculo com o Classroom ainda não disponível');
  }
  async handleCallback(): Promise<{ email: string }> {
    throw new Error('Vínculo com o Classroom ainda não disponível');
  }
}

/** Placeholder: o módulo Moodle ainda não entregou o vínculo (spike do redirect aberto). */
export class StubMoodleLink implements MoodleLinkPort {
  scheme() {
    return 'web+ufba';
  }
  async launchUrl(): Promise<string> {
    return 'https://moodle.example/admin/tool/mobile/launch.php';
  }
  async verify(): Promise<never> {
    throw new Error('Vínculo com o Moodle ainda não disponível');
  }
}

/** Stub do SIGAA: aceita qualquer coisa, exceto a senha "errada". */
export class StubSigaaLink implements SigaaLinkPort {
  async validar(_chave: string, login: string, senha: Secret): Promise<string> {
    if (!login.trim() || senha.reveal() === 'errada') {
      throw new LinkError('Não foi possível entrar: usuário ou senha do SIGAA incorretos.');
    }
    return login.trim();
  }
}
