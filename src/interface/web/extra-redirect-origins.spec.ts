import { validateOriginConfig, webEnv } from './web-auth';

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
