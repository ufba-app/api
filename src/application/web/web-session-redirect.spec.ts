import { validateOriginConfig, webEnv } from '../../interface/web/web-auth';
import { redirectUriAllowed } from '../oauth/redirect-uri';
import { WebSessionService } from './web-session.service';

const service = (extra: string[] = []) =>
  new WebSessionService({} as never, {} as never, {} as never, {} as never, {} as never, 'https://auth.ufba.app', Date.now, undefined, extra);

describe('retorno do login (redirect_uri do cliente web)', () => {
  it('sem extras, só o da casa', () => {
    expect(service().webRedirectUris()).toEqual(['https://auth.ufba.app/sign-in/callback']);
  });

  it('com extras, registra o da casa e os extras', () => {
    const uris = service(['http://localhost:3002']).webRedirectUris();
    expect(uris).toEqual(['https://auth.ufba.app/sign-in/callback', 'http://localhost:3002/sign-in/callback']);
    expect(redirectUriAllowed(uris, 'http://localhost:3002/sign-in/callback')).toBe(true);
    expect(redirectUriAllowed(uris, 'https://auth.ufba.app/sign-in/callback')).toBe(true);
  });

  it('um host que não está na lista continua recusado', () => {
    const uris = service(['http://localhost:3002']).webRedirectUris();
    expect(redirectUriAllowed(uris, 'https://evil.example/sign-in/callback')).toBe(false);
    expect(redirectUriAllowed(uris, 'http://127.0.0.1:3002/sign-in/callback')).toBe(false);
  });
});

describe('EXTRA_REDIRECT_ORIGINS', () => {
  const env = (extra: string) => ({ EXTRA_REDIRECT_ORIGINS: extra }) as NodeJS.ProcessEnv;

  it('aceita http em loopback mesmo em produção', () => {
    expect(() => validateOriginConfig(env('http://localhost:3002'), true)).not.toThrow();
  });
  it('em produção recusa http fora do loopback, curinga e barra final', () => {
    expect(() => validateOriginConfig(env('http://example.com'), true)).toThrow(/https/);
    expect(() => validateOriginConfig(env('https://*.example.com'), true)).toThrow(/curinga/);
    expect(() => validateOriginConfig(env('https://dev.example.com/x'), true)).toThrow();
  });
  it('vazia por padrão e fora do CORS', () => {
    const before = process.env.EXTRA_REDIRECT_ORIGINS;
    delete process.env.EXTRA_REDIRECT_ORIGINS;
    expect(webEnv().extraRedirectOrigins).toEqual([]);
    process.env.EXTRA_REDIRECT_ORIGINS = 'http://localhost:3002';
    expect(webEnv().extraRedirectOrigins).toEqual(['http://localhost:3002']);
    expect(webEnv().origins).not.toContain('http://localhost:3002');
    if (before === undefined) delete process.env.EXTRA_REDIRECT_ORIGINS;
    else process.env.EXTRA_REDIRECT_ORIGINS = before;
  });
});
