import { validateOriginConfig, webEnv } from './web-auth';

describe('LOGIN_REDIRECT_ORIGINS', () => {
  const env = (login: string, auth = 'https://auth.ufba.app') =>
    ({ LOGIN_REDIRECT_ORIGINS: login, AUTH_ORIGIN: auth }) as NodeJS.ProcessEnv;

  it('aceita a origem do login mais http em loopback, mesmo em produção', () => {
    expect(() => validateOriginConfig(env('https://auth.ufba.app,http://localhost:3002'), true)).not.toThrow();
  });
  it('recusa lista que não inclui a origem do login (quebraria o login da casa)', () => {
    expect(() => validateOriginConfig(env('http://localhost:3002'), true)).toThrow(/precisa incluir/);
  });
  it('em produção recusa http fora do loopback, curinga e caminho', () => {
    expect(() => validateOriginConfig(env('https://auth.ufba.app,http://example.com'), true)).toThrow(/https/);
    expect(() => validateOriginConfig(env('https://auth.ufba.app,https://*.example.com'), true)).toThrow(/curinga/);
    expect(() => validateOriginConfig(env('https://auth.ufba.app,https://dev.example.com/x'), true)).toThrow();
  });
  it('sem a variável vale só a origem do login; a lista não entra no CORS', () => {
    const keep = { l: process.env.LOGIN_REDIRECT_ORIGINS, a: process.env.AUTH_ORIGIN };
    process.env.AUTH_ORIGIN = 'https://auth.ufba.app';
    delete process.env.LOGIN_REDIRECT_ORIGINS;
    expect(webEnv().loginRedirectOrigins).toEqual(['https://auth.ufba.app']);
    process.env.LOGIN_REDIRECT_ORIGINS = 'https://auth.ufba.app,http://localhost:3002';
    expect(webEnv().loginRedirectOrigins).toEqual(['https://auth.ufba.app', 'http://localhost:3002']);
    expect(webEnv().origins).not.toContain('http://localhost:3002');
    for (const [k, v] of [['LOGIN_REDIRECT_ORIGINS', keep.l], ['AUTH_ORIGIN', keep.a]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
});
