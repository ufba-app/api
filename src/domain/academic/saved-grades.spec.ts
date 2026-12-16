import { expiraEm, menorLetraLivre, normalizarDescricao } from './saved-grades';

describe('menorLetraLivre', () => {
  it('começa em A e preenche o buraco deixado por quem foi apagada', () => {
    expect(menorLetraLivre([])).toBe('A');
    expect(menorLetraLivre(['A', 'C'])).toBe('B');
    expect(menorLetraLivre(['B'])).toBe('A');
  });
  it('com as três ocupadas, nulo', () => {
    expect(menorLetraLivre(['A', 'B', 'C'])).toBeNull();
  });
});

describe('normalizarDescricao', () => {
  it('apara e colapsa espaços', () => {
    expect(normalizarDescricao('  manhã   livre ')).toBe('manhã livre');
  });
  it('recusa vazia e acima de 40 caracteres (conta caracteres, não bytes)', () => {
    expect(() => normalizarDescricao('   ')).toThrow(/vazia/);
    expect(() => normalizarDescricao('a'.repeat(41))).toThrow(/40/);
    expect(normalizarDescricao('ã'.repeat(40))).toHaveLength(40);
  });
});

describe('expiraEm', () => {
  const agora = new Date('2026-12-16T15:00:00Z');
  it('é o fim do dia da última data da janela, em Salvador', () => {
    const r = expiraEm('2027-05-15', agora);
    expect(r.reserva).toBe(false);
    expect(r.expiresAt.toISOString()).toBe('2027-05-16T02:59:59.999Z');
  });
  it('sem data, ou com a data já passada, vale a reserva de 3 meses', () => {
    expect(expiraEm(null, agora)).toEqual({ expiresAt: new Date('2027-03-16T15:00:00Z'), reserva: true });
    expect(expiraEm('2026-10-17', agora).reserva).toBe(true);
  });
});
