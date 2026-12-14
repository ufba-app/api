import { Secret } from '../../../application/shared/secret';
import { GoogleLinkError } from '../google/google-oauth-flow';
import { GmailLink, GMAIL_LINK_SCOPES } from './gmail-link';

const READ = 'https://www.googleapis.com/auth/gmail.readonly';
const SEND = 'https://www.googleapis.com/auth/gmail.send';

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function build(
  cfg: { email?: string; refresh?: boolean; scope?: string; profileStatus?: number } = {},
) {
  const calls: string[] = [];
  const fetchFn = (async (url: string | URL | Request) => {
    const u = String(url);
    calls.push(u);
    if (u.includes('/token')) {
      return jsonRes({
        access_token: 'AT',
        scope: cfg.scope ?? `openid email ${READ} ${SEND}`,
        ...(cfg.refresh === false ? {} : { refresh_token: 'RT-SEGREDO' }),
      });
    }
    if (u.includes('userinfo')) return jsonRes({ email: cfg.email ?? 'Aluno@UFBA.br', email_verified: true });
    if (u.includes('gmail.googleapis.com')) return jsonRes({ emailAddress: 'x', corpo: 'SEGREDO-DO-CORPO' }, cfg.profileStatus ?? 200);
    return jsonRes({}, 404);
  }) as typeof fetch;
  const conectarConta = jest.fn().mockResolvedValue(undefined);
  const link = new GmailLink({ conectarConta } as never, {
    client: { clientId: 'cid-interno', clientSecret: 'sec' },
    enabled: 'true',
    fetchFn,
  });
  return { link, conectarConta, calls };
}

describe('GmailLink', () => {
  it("startUrl inclui os dois escopos do Gmail, access_type=offline, prompt 'consent select_account' e hd=ufba.br", async () => {
    const { link } = build();
    const u = new URL(await link.startUrl('http://localhost:3000/oauth/callback/google', 's1'));
    const scopes = u.searchParams.get('scope')!.split(' ');
    expect(scopes).toEqual(expect.arrayContaining([READ, SEND]));
    expect(u.searchParams.get('scope')).toBe(GMAIL_LINK_SCOPES.join(' '));
    expect(u.searchParams.get('client_id')).toBe('cid-interno');
    expect(u.searchParams.get('access_type')).toBe('offline');
    expect(u.searchParams.get('prompt')).toBe('consent select_account');
    expect(u.searchParams.get('hd')).toBe('ufba.br');
    expect(u.searchParams.get('state')).toBe('s1');
  });

  it('handleCallback guarda a conta (provider GMAIL, accountKey = e-mail em minúsculas) quando os dois escopos vieram', async () => {
    const { link, conectarConta } = build();
    await expect(link.handleCallback('u1', 'code', 'cb', 'aluno@ufba.br')).resolves.toEqual({ email: 'aluno@ufba.br' });
    expect(conectarConta).toHaveBeenCalledWith({
      userId: 'u1',
      provider: 'GMAIL',
      accountKey: 'aluno@ufba.br',
      secretPlain: expect.any(Secret),
    });
    expect((conectarConta.mock.calls[0][0] as { secretPlain: Secret }).secretPlain.reveal()).toBe('RT-SEGREDO');
  });

  it.each([
    ['gmail.send', `openid email ${READ}`],
    ['gmail.readonly', `openid email ${SEND}`],
  ])('recusa e não guarda nada se a resposta do token não traz %s', async (_n, scope) => {
    const { link, conectarConta, calls } = build({ scope });
    const p = link.handleCallback('u1', 'code', 'cb', 'aluno@ufba.br');
    await expect(p).rejects.toThrow(GoogleLinkError);
    await expect(p).rejects.toThrow(/todas as permissões/);
    expect(conectarConta).not.toHaveBeenCalled();
    expect(calls.some((c) => c.includes('gmail.googleapis.com'))).toBe(false);
  });

  it('recusa e-mail fora de @ufba.br', async () => {
    const { link, conectarConta } = build({ email: 'aluno@gmail.com' });
    await expect(link.handleCallback('u1', 'code', 'cb', 'aluno@ufba.br')).rejects.toThrow(GoogleLinkError);
    expect(conectarConta).not.toHaveBeenCalled();
  });

  it('recusa quando o e-mail da conta Google difere do esperado e não guarda nada', async () => {
    const { link, conectarConta, calls } = build({ email: 'outra@ufba.br' });
    const e = await link.handleCallback('u1', 'code', 'cb', 'aluno@ufba.br').catch((x: unknown) => x);
    expect(e).toMatchObject({ code: 'source_account_not_owned' });
    expect((e as Error).message).not.toContain('outra@ufba.br');
    expect(conectarConta).not.toHaveBeenCalled();
    expect(calls.some((u) => u.includes('gmail.googleapis.com'))).toBe(false);
  });

  it('recusa sem refresh_token', async () => {
    const { link, conectarConta } = build({ refresh: false });
    await expect(link.handleCallback('u1', 'code', 'cb', 'aluno@ufba.br')).rejects.toThrow(GoogleLinkError);
    expect(conectarConta).not.toHaveBeenCalled();
  });

  it('faz 1 leitura de teste em users/me/profile e recusa se 403', async () => {
    const ok = build();
    await ok.link.handleCallback('u1', 'code', 'cb', 'aluno@ufba.br');
    expect(ok.calls.filter((c) => c.includes('gmail.googleapis.com'))).toEqual([
      'https://gmail.googleapis.com/gmail/v1/users/me/profile',
    ]);

    const { link, conectarConta } = build({ profileStatus: 403 });
    const p = link.handleCallback('u1', 'code', 'cb', 'aluno@ufba.br');
    await expect(p).rejects.toThrow(GoogleLinkError);
    await expect(p).rejects.toThrow(/Gmail/);
    await expect(p).rejects.not.toThrow(/SEGREDO/);
    expect(conectarConta).not.toHaveBeenCalled();
  });

  it('enabled() é false sem GMAIL_ENABLED=true ou sem GOOGLE_CLIENT_ID/SECRET', () => {
    const c = { clientId: 'a', clientSecret: 'b' };
    expect(new GmailLink({} as never, { client: c, enabled: 'true' }).enabled()).toBe(true);
    expect(new GmailLink({} as never, { client: c, enabled: 'false' }).enabled()).toBe(false);
    expect(new GmailLink({} as never, { client: c }).enabled()).toBe(false);
    expect(new GmailLink({} as never, { enabled: 'true' }).enabled()).toBe(false);
  });
});
