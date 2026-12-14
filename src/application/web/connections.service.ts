import { moodleBelongsTo, moodleSubject, sigaaSubject } from '../../domain/identity/source-binding';
import type { IdentityService } from '../identity/identity.service';
import type { SourceBindings } from '../identity/source-bindings';
import {
  LinkError,
  type AppClassroom,
  type ClassroomLinkPort,
  type GmailLinkPort,
  type MoodleLinkPort,
  type SigaaLinkPort,
  type UserDirectory,
} from '../oauth/oauth-ports';
import { randomToken } from '../oauth/pkce';
import type { SigaaMasterSlotRepository, SourceAccountRepository } from '../ports/repositories';
import { Secret } from '../shared/secret';
import { CredencialSigaaInvalidaError, type CofreSigaa } from '../sigaa/cofre-sigaa';
import { RateWindow } from '../memory/rate-window';
import { ApiError, sessionExpired, webCopyOf, MAX_WEB_COPIES, WEB_COPY_PREFIX, type GuestApp, type WebPrincipal } from './web-api';
import type { SiasbLink } from '../siasb/siasb-link';
import type { SyncOutcome } from '../siasb/siasb-syncer';

const STATE_TTL_MS = 10 * 60 * 1000;
const GMAIL_STATE_PREFIX = 'web.gmail.';
const toApp = (a: GuestApp): AppClassroom => (a === 'guest' ? 'convidado' : 'ufba');

/**
 * Conectar e desconectar as fontes da pessoa (SIGAA, Moodle, Classroom). As contas são da pessoa e ficam ligadas a
 * ela pelo vínculo fixo (domain/identity/source-binding).
 */
export class ConnectionsService {
  /** `state` do Google para conectar o Classroom pelo web: aleatório, de uso único, preso à pessoa. */
  private readonly keyRate: RateWindow;
  private readonly unlockRate: RateWindow;
  private readonly siasbRate: RateWindow;
  private readonly siasbSyncRate: RateWindow;
  private readonly classroomStates = new Map<string, { userId: string; app: AppClassroom; expiresAt: number }>();
  /** `state` do Gmail (`web.gmail.<random>`): mesmo desenho do Classroom, num mapa próprio. */
  private readonly gmailStates = new Map<string, { userId: string; expiresAt: number }>();

  constructor(
    private readonly users: UserDirectory,
    private readonly cofre: CofreSigaa,
    private readonly sigaa: SigaaLinkPort,
    private readonly moodle: MoodleLinkPort,
    private readonly classroom: ClassroomLinkPort,
    private readonly accounts: SourceAccountRepository,
    private readonly identity: IdentityService,
    private readonly bindings: SourceBindings,
    private readonly slots: SigaaMasterSlotRepository,
    private readonly siasb: SiasbLink,
    private readonly cfg: { webOrigin: string; institutionalDomain: string },
    private readonly now: () => number = Date.now,
    /** Chamado depois de desconectar uma fonte inteira (as permissões dela somem). */
    private readonly onSourceDisconnected: (userId: string, source: string) => Promise<void> = async () => undefined,
    /** Disparado (sem esperar) depois de conectar o SIASB: a primeira sincronização. */
    private readonly onSiasbConnected: (userId: string) => Promise<void> = async () => undefined,
    /** "Sincronizar agora": uma sincronização da pessoa e o resultado dela. */
    private readonly runSiasbSync: (userId: string) => Promise<SyncOutcome> = async () => 'OK',
    /** Ausente = Gmail desligado. */
    private readonly gmail?: GmailLinkPort,
  ) {
    // Premissa: a API roda em UMA instância (como o RateWindow do resto da casa).
    this.keyRate = new RateWindow(10, 60 * 60_000, this.now);
    this.unlockRate = new RateWindow(10, 60_000, this.now);
    // Cada tentativa é um login real no SIASB: poucas por pessoa, para não virar tentativa de adivinhar senha.
    this.siasbRate = new RateWindow(5, 10 * 60_000, this.now);
    // Cada sincronização lê o SIASB de verdade: poucas por pessoa.
    this.siasbSyncRate = new RateWindow(3, 10 * 60_000, this.now);
  }

  // ---- SIGAA ----

  async connectSigaa(p: WebPrincipal, body: { login?: unknown; password?: unknown }): Promise<void> {
    if (!p.chave) throw sessionExpired();
    const login = typeof body.login === 'string' ? body.login : '';
    const password = Secret.of(typeof body.password === 'string' ? body.password : '');
    // Conta já ligada a outro CPF: recusa antes de falar com o SIGAA (não gasta tentativa nem revela nada de ninguém).
    await this.bindings.assertCompatible(p.userId, sigaaSubject(login));
    const usuario = await this.sigaa.validar(`web:${p.userId}`, login, password, p.userId);
    // Senha certa provou que o CPF é desta pessoa: só agora o vínculo (e a recusa se o CPF for de outra conta).
    await this.bindings.bind(p.userId, sigaaSubject(usuario));
    const { novaDk } = await this.cofre.gravar(webCopyOf(p), { login: usuario, senha: password }, p.chave);
    await this.cofre.podarCopias(p.userId, WEB_COPY_PREFIX, MAX_WEB_COPIES);
    // DK nova (a pessoa digitou a senha sem ter a DK nesta sessão): as cópias das passkeys guardam a DK velha e morrem.
    if (novaDk) await this.slots.deleteAll(p.userId);
  }

  /**
   * Para o navegador cifrar a DK com a passkey (ativar). Só com o SIGAA aberto nesta sessão. A DK passa pelo JavaScript
   * do painel por um instante (como a senha digitada), e o chamador a descarta logo depois.
   */
  async sigaaKey(p: WebPrincipal): Promise<{ dk: string }> {
    if (!p.chave) throw sessionExpired();
    if (!this.keyRate.take(p.userId)) throw tooMany();
    const dk = await this.cofre.chaveDeDados(webCopyOf(p), p.chave);
    if (!dk) throw new ApiError(409, 'source_not_connected', 'Conecte o SIGAA nesta sessão antes de guardar a chave com a passkey.');
    return { dk: dk.reveal() };
  }

  /** Desbloqueio: a DK veio da passkey (ou do pacote do QR). Se abre o cofre, o SIGAA fica conectado nesta sessão. */
  async unlockSigaa(p: WebPrincipal, dkB64: string): Promise<void> {
    if (!p.chave) throw sessionExpired();
    if (!this.unlockRate.take(p.userId)) throw tooMany();
    if (!(await this.cofre.cofre(p.userId))) {
      throw new ApiError(409, 'source_not_connected', 'Não há senha do SIGAA guardada. Digite a senha do SIGAA.');
    }
    try {
      await this.cofre.desbloquear(webCopyOf(p), p.chave, Secret.of(dkB64));
      await this.cofre.podarCopias(p.userId, WEB_COPY_PREFIX, MAX_WEB_COPIES);
    } catch (e) {
      if (e instanceof CredencialSigaaInvalidaError) {
        throw new ApiError(422, 'invalid_credentials', 'A chave não abriu a senha guardada. Digite a senha do SIGAA.');
      }
      throw e;
    }
  }

  async disconnectSigaa(p: WebPrincipal): Promise<void> {
    // A pessoa quis tirar a senha: o cofre, as cópias da DK (painel e apps) e as das passkeys vão juntos.
    await this.cofre.apagarCofre(p.userId);
    await this.slots.deleteAll(p.userId);
    await this.onSourceDisconnected(p.userId, 'sigaa');
  }

  // ---- Moodle ----

  async moodleStart(p: WebPrincipal): Promise<{ launchUrl: string; scheme: string }> {
    return { launchUrl: await this.moodle.launchUrl(p.userId, 'web'), scheme: this.moodle.scheme() };
  }

  async connectMoodle(p: WebPrincipal, body: { link?: unknown }): Promise<void> {
    const acc = await this.moodle.verify(p.userId, 'web', typeof body.link === 'string' ? body.link : '');
    const profile = await this.users.findProfile(p.userId);
    if (!profile?.email || !moodleBelongsTo({ auth: acc.auth, username: acc.username }, profile.email, this.cfg.institutionalDomain)) {
      throw new LinkError(
        `Essa conta do AVA não é a sua. Entre no AVA com o login institucional de ${profile?.email ?? 'sua conta'} e tente de novo.`,
        'source_account_not_owned',
      );
    }
    await this.bindings.bind(p.userId, moodleSubject(acc.host, acc.moodleUserId));
    await this.identity.conectarConta({
      userId: p.userId,
      provider: 'MOODLE',
      accountKey: `${acc.host}:${acc.username}`,
      siteUrl: acc.siteUrl,
      secretPlain: acc.token,
    });
  }

  async disconnectMoodle(p: WebPrincipal): Promise<void> {
    for (const a of await this.accounts.findByUserAndProvider(p.userId, 'MOODLE')) await this.accounts.delete(a.id);
    await this.onSourceDisconnected(p.userId, 'moodle');
  }

  // ---- SIASB ----

  /** A senha chega como texto no corpo: vira Secret já na entrada e só é aberta no login do SIASB. */
  async connectSiasb(p: WebPrincipal, body: { password?: unknown }): Promise<void> {
    if (!this.siasbRate.take(p.userId)) throw tooMany();
    const password = Secret.of(typeof body.password === 'string' ? body.password : '');
    await this.siasb.connect(p.userId, password);
    // Primeira sincronização em segundo plano: a conexão não espera por ela e a falha dela nunca chega à pessoa.
    try {
      void Promise.resolve(this.onSiasbConnected(p.userId)).catch(() => undefined);
    } catch {
      // falha síncrona do disparo também não derruba a conexão
    }
  }

  /** "Sincronizar agora". O limite vale antes de falar com o SIASB. */
  async syncSiasb(p: WebPrincipal): Promise<void> {
    if (!this.siasbSyncRate.take(p.userId)) throw tooMany();
    const outcome = await this.runSiasbSync(p.userId);
    switch (outcome) {
      case 'RECONNECT_REQUIRED':
        throw new ApiError(409, 'siasb_reconnect_required', 'A sessão do SIASB expirou. Conecte o SIASB de novo.');
      case 'UNAVAILABLE':
        throw new ApiError(503, 'siasb_unavailable', 'O SIASB está indisponível agora. Tente de novo em instantes.');
      case 'DISCONNECTED':
        throw new ApiError(404, 'not_found', 'O SIASB não está conectado.');
      default:
        return; // OK e BUSY (já há uma em andamento)
    }
  }

  async disconnectSiasb(p: WebPrincipal): Promise<void> {
    await this.siasb.disconnect(p.userId);
    await this.onSourceDisconnected(p.userId, 'siasb');
  }

  // ---- Classroom ----

  /** URL do Google para conectar uma conta; `callbackBase` = URL pública da API. */
  async classroomStart(p: WebPrincipal, app: unknown, callbackBase: string): Promise<string> {
    const qual: GuestApp = app === 'guest' ? 'guest' : 'ufba';
    const interno = toApp(qual);
    if (!this.classroom.apps().includes(interno)) {
      throw new ApiError(501, 'not_supported', 'Esse tipo de conta do Classroom não está disponível neste servidor.');
    }
    this.pruneStates();
    const state = `web.${randomToken()}`;
    this.classroomStates.set(state, { userId: p.userId, app: interno, expiresAt: this.now() + STATE_TTL_MS });
    return this.classroom.startUrl(interno, classroomCallback(callbackBase, interno), state);
  }

  isWebState(state: unknown): state is string {
    return typeof state === 'string' && state.startsWith('web.');
  }

  /**
   * Volta do Google (Classroom pelo web). O `state` precisa ser desta pessoa E o cookie de sessão da mesma pessoa
   * (senão alguém poderia ligar a conta dele na sessão de outro). Devolve para onde mandar o navegador.
   */
  async classroomCallback(
    q: { state: string; code?: string; error?: string },
    sessionUserId: string | undefined,
    callbackBase: string,
  ): Promise<string> {
    const back = (params: Record<string, string>) =>
      `${this.cfg.webOrigin.replace(/\/+$/, '')}/connections?${new URLSearchParams(params).toString()}`;
    this.pruneStates();
    const st = this.classroomStates.get(q.state);
    this.classroomStates.delete(q.state);
    if (!st || !sessionUserId || st.userId !== sessionUserId) {
      return back({ error: 'invalid_request', message: 'O pedido de conexão expirou. Tente de novo.' });
    }
    if (q.error || !q.code) {
      return back({ error: 'access_denied', message: 'Conexão com o Classroom cancelada na tela do Google.' });
    }
    try {
      await this.classroom.handleCallback(st.app, st.userId, q.code, classroomCallback(callbackBase, st.app));
      return back({ connected: 'classroom' });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Falha ao conectar o Classroom.';
      return back({ error: 'source_unavailable', message: msg });
    }
  }

  async disconnectClassroom(p: WebPrincipal, email: string): Promise<void> {
    const alvo = email.trim().toLowerCase();
    const contas = (await this.accounts.findByUserAndProvider(p.userId, 'CLASSROOM')).filter(
      (a) => a.accountKey.toLowerCase() === alvo,
    );
    if (contas.length === 0) throw new ApiError(404, 'not_found', 'Essa conta do Classroom não está conectada.');
    for (const a of contas) await this.accounts.delete(a.id);
  }

  // ---- Gmail ----

  /** URL do Google para conectar o Gmail; `callbackBase` = URL pública da API. Desligado: 503. */
  async gmailStart(p: WebPrincipal, callbackBase: string): Promise<string> {
    if (!this.gmail || !this.gmail.enabled()) {
      throw new ApiError(503, 'not_supported', 'A conexão com o Gmail não está disponível neste servidor.');
    }
    this.pruneStates();
    const state = `${GMAIL_STATE_PREFIX}${randomToken()}`;
    this.gmailStates.set(state, { userId: p.userId, expiresAt: this.now() + STATE_TTL_MS });
    return this.gmail.startUrl(googleCallback(callbackBase), state);
  }

  isGmailState(state: unknown): state is string {
    return typeof state === 'string' && state.startsWith(GMAIL_STATE_PREFIX);
  }

  /** Volta do Google (Gmail). Mesmas regras do Classroom: `state` de uso único, da mesma pessoa e da mesma sessão. */
  async gmailCallback(
    q: { state: string; code?: string; error?: string },
    sessionUserId: string | null | undefined,
    callbackBase: string,
  ): Promise<string> {
    const back = (params: Record<string, string>) =>
      `${this.cfg.webOrigin.replace(/\/+$/, '')}/connections?${new URLSearchParams(params).toString()}`;
    this.pruneStates();
    const st = this.gmailStates.get(q.state);
    this.gmailStates.delete(q.state);
    if (!st || !sessionUserId || st.userId !== sessionUserId || !this.gmail) {
      return back({ error: 'invalid_request', message: 'O pedido de conexão expirou. Tente de novo.' });
    }
    if (q.error || !q.code) {
      return back({ error: 'access_denied', message: 'Conexão com o Gmail cancelada na tela do Google.' });
    }
    try {
      const { email } = await this.gmail.handleCallback(st.userId, q.code, googleCallback(callbackBase));
      const profile = await this.users.findProfile(st.userId);
      const login = profile?.email?.toLowerCase();
      const escolhida = email.toLowerCase();
      const mine = await this.accounts.findByUserAndProvider(st.userId, 'GMAIL');
      if (!login || login !== escolhida) {
        // O link já guardou a conta: desfaz, nada fica.
        for (const a of mine.filter((a) => a.accountKey.toLowerCase() === escolhida)) await this.accounts.delete(a.id);
        return back({
          error: 'source_account_not_owned',
          message: `Use o Gmail do seu login${login ? ` (${login})` : ''}. A conta escolhida no Google é outra.`,
        });
      }
      // Uma conta por pessoa: reconectar substitui.
      for (const a of mine.filter((a) => a.accountKey.toLowerCase() !== login)) await this.accounts.delete(a.id);
      return back({ connected: 'gmail' });
    } catch (e) {
      // Só mensagens fixas do próprio link (LinkError/GoogleLinkError); qualquer outro erro vira texto genérico.
      const msg =
        e instanceof LinkError || (e instanceof Error && e.name === 'GoogleLinkError') ? e.message : 'Falha ao conectar o Gmail.';
      return back({ error: 'source_unavailable', message: msg });
    }
  }

  async disconnectGmail(p: WebPrincipal): Promise<void> {
    for (const a of await this.accounts.findByUserAndProvider(p.userId, 'GMAIL')) await this.accounts.delete(a.id);
    // Apaga também as permissões gmail.* (PermissionsService.sourceDisconnected → deleteBySource(userId, 'gmail')).
    await this.onSourceDisconnected(p.userId, 'gmail');
  }

  private pruneStates(): void {
    const t = this.now();
    for (const [k, v] of this.classroomStates) if (v.expiresAt <= t) this.classroomStates.delete(k);
    for (const [k, v] of this.gmailStates) if (v.expiresAt <= t) this.gmailStates.delete(k);
  }
}

function classroomCallback(base: string, app: AppClassroom): string {
  return `${base.replace(/\/+$/, '')}/oauth/callback/${app === 'ufba' ? 'google' : 'classroom'}`;
}

/** Redirect do app interno do Google (o mesmo do login e do Classroom @ufba.br). */
const googleCallback = (base: string): string => classroomCallback(base, 'ufba');

const tooMany = () => new ApiError(429, 'too_many_attempts', 'Muitas tentativas. Aguarde um pouco e tente de novo.');
