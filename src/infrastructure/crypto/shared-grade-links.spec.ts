import { HmacSharedGradeLinks } from './shared-grade-links';

const KEY = 'a'.repeat(64);
const USER = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const agora = new Date('2026-12-16T12:00:00Z');

describe('HmacSharedGradeLinks', () => {
  const links = new HmacSharedGradeLinks(KEY);

  it('assina e confere; vale 48 horas', () => {
    const { token, validUntil } = links.sign(USER, agora);
    expect(validUntil.toISOString()).toBe('2026-12-18T12:00:00.000Z');
    expect(links.verify(token, new Date('2026-12-18T11:59:59Z'))).toEqual({ status: 'ok', userId: USER, validUntil });
  });

  it('depois das 48 h, vencido (e não inválido)', () => {
    const { token } = links.sign(USER, agora);
    expect(links.verify(token, new Date('2026-12-18T12:00:00Z')).status).toBe('expired');
  });

  it('adulterado, de outra chave ou malformado: inválido', () => {
    const { token } = links.sign(USER, agora);
    const [u, exp, sig] = token.split('.');
    expect(links.verify(`${u}.${Number(exp) + 3600}.${sig}`, agora).status).toBe('invalid');
    expect(links.verify(`${USER.replace('0193', '0194')}.${exp}.${sig}`, agora).status).toBe('invalid');
    expect(new HmacSharedGradeLinks('b'.repeat(64)).verify(token, agora).status).toBe('invalid');
    for (const lixo of ['', 'x', 'a.b.c', `${USER}.1.x`, `${token}.extra`, `${USER}.9e9.${sig}`]) {
      expect(links.verify(lixo, agora).status).toBe('invalid');
    }
  });

  it('o token não carrega nada além do id da pessoa e da validade', () => {
    expect(links.sign(USER, agora).token).toMatch(/^[0-9a-f-]{36}\.\d+\.[A-Za-z0-9_-]{43}$/);
  });
});
