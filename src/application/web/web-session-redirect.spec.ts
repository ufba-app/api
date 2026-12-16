import { redirectUriAllowed } from '../oauth/redirect-uri';
import { WebSessionService } from './web-session.service';

const service = (extra: string[] = []) =>
  new WebSessionService({} as never, {} as never, {} as never, {} as never, {} as never, 'https://auth.ufba.app', Date.now, undefined, extra);

describe('retorno do login (redirect_uri do cliente web)', () => {
  it('sem lista, só o da casa', () => {
    expect(service().webRedirectUris()).toEqual(['https://auth.ufba.app/sign-in/callback']);
  });

  it('com lista, registra exatamente a lista', () => {
    const uris = service(['https://auth.ufba.app', 'http://localhost:3002']).webRedirectUris();
    expect(uris).toEqual(['https://auth.ufba.app/sign-in/callback', 'http://localhost:3002/sign-in/callback']);
    expect(redirectUriAllowed(uris, 'http://localhost:3002/sign-in/callback')).toBe(true);
    expect(redirectUriAllowed(uris, 'https://auth.ufba.app/sign-in/callback')).toBe(true);
  });

  it('um host que não está na lista continua recusado', () => {
    const uris = service(['https://auth.ufba.app', 'http://localhost:3002']).webRedirectUris();
    expect(redirectUriAllowed(uris, 'https://evil.example/sign-in/callback')).toBe(false);
    expect(redirectUriAllowed(uris, 'http://127.0.0.1:3002/sign-in/callback')).toBe(false);
  });
});
