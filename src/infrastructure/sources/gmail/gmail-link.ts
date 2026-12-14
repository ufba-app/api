import { Secret } from '../../../application/shared/secret';
import type { IdentityService } from '../../../application/identity/identity.service';
import { LinkError, type GmailLinkPort } from '../../../application/oauth/oauth-ports';
import type { FetchFn } from '../google/google-http';
import { exchangeCode, GOOGLE_AUTH_URL, GoogleLinkError, userInfo } from '../google/google-oauth-flow';

export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
/** Os dois escopos do Gmail são obrigatórios (a pessoa pode desmarcar um na tela do Google: o callback confere). */
export const GMAIL_LINK_SCOPES = ['openid', 'email', GMAIL_READONLY_SCOPE, GMAIL_SEND_SCOPE];

const TEST_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/profile';

export interface GmailClient {
  clientId: string;
  clientSecret: string;
}

/**
 * Conectar o Gmail pelo app OAuth INTERNO do login (`GOOGLE_CLIENT_ID/SECRET`), só contas do domínio; redirect
 * `<PUBLIC_URL>/oauth/callback/google` (já cadastrado). Uma conta por pessoa. Nada é logado e nenhuma mensagem de erro
 * ecoa o corpo de respostas do Google.
 */
export class GmailLink implements GmailLinkPort {
  private readonly dominio: string;

  constructor(
    private readonly identity: IdentityService,
    private readonly cfg: {
      client?: GmailClient;
      enabled?: string;
      dominio?: string;
      fetchFn?: FetchFn;
    } = {
      client:
        process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
          ? { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET }
          : undefined,
      enabled: process.env.GMAIL_ENABLED,
      dominio: process.env.GOOGLE_ALLOWED_DOMAIN,
    },
  ) {
    this.dominio = (cfg.dominio || 'ufba.br').toLowerCase();
  }

  enabled(): boolean {
    return this.cfg.enabled === 'true' && !!this.cfg.client;
  }

  private client() {
    const c = this.cfg.client;
    if (!c) {
      throw new GoogleLinkError('Gmail não configurado: defina GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET');
    }
    return { ...c, fetchFn: this.cfg.fetchFn };
  }

  async startUrl(callbackUrl: string, state: string): Promise<string> {
    const params = new URLSearchParams({
      client_id: this.client().clientId,
      redirect_uri: callbackUrl,
      response_type: 'code',
      scope: GMAIL_LINK_SCOPES.join(' '),
      access_type: 'offline',
      // consent: garante o refresh token; select_account: a pessoa escolhe a conta.
      prompt: 'consent select_account',
      state,
      hd: this.dominio, // dica de UI; a checagem é no callback
    });
    return `${GOOGLE_AUTH_URL}?${params.toString()}`;
  }

  async handleCallback(userId: string, code: string, callbackUrl: string, expectedEmail: string): Promise<{ email: string }> {
    const c = this.client();
    const tok = await exchangeCode(c, code, callbackUrl);
    const granted = new Set((tok.scope ?? '').split(/\s+/).filter(Boolean));
    if (!granted.has(GMAIL_READONLY_SCOPE) || !granted.has(GMAIL_SEND_SCOPE)) {
      throw new GoogleLinkError(
        'Faltou permissão: na tela do Google, marque todas as permissões do Gmail (ler e enviar e-mails) e tente de novo',
      );
    }
    if (!tok.refresh_token) {
      throw new GoogleLinkError(
        'O Google não devolveu refresh token; revogue o acesso em myaccount.google.com/permissions e tente de novo',
      );
    }
    const info = await userInfo(c, tok.access_token);
    const email = info.email?.toLowerCase();
    if (!email) throw new GoogleLinkError('Conta Google sem e-mail');
    if (!email.endsWith(`@${this.dominio}`)) {
      throw new GoogleLinkError(`Escolha uma conta @${this.dominio}`);
    }
    // Antes de ler ou guardar qualquer coisa: a conta tem de ser a do login da pessoa (mensagem fixa, sem ecoar o e-mail).
    if (email !== expectedEmail.trim().toLowerCase()) {
      throw new LinkError(
        'Use o Gmail do seu login. A conta escolhida no Google é outra.',
        'source_account_not_owned',
      );
    }
    await this.testarLeitura(c.fetchFn, tok.access_token);
    await this.identity.conectarConta({
      userId,
      provider: 'GMAIL',
      accountKey: email,
      secretPlain: Secret.of(tok.refresh_token),
    });
    return { email };
  }

  /** Leitura de teste antes de guardar: 1 chamada ao perfil. Não lê nem grava e-mail. */
  private async testarLeitura(fetchFn: FetchFn | undefined, accessToken: string): Promise<void> {
    const res = await (fetchFn ?? fetch)(TEST_URL, { headers: { authorization: `Bearer ${accessToken}` } });
    if (!res.ok) {
      throw new GoogleLinkError(
        res.status === 403
          ? 'O Google não liberou a leitura do Gmail (permissão negada na tela do Google, política do domínio, ou API do Gmail desativada no projeto)'
          : `Falha no teste de leitura do Gmail (${res.status})`,
      );
    }
  }
}
