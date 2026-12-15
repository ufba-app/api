import { periodicidade, proximoSemestre, semestresAte } from './offer-history';

describe('períodos', () => {
  it('próximo semestre', () => {
    expect(proximoSemestre('2026.2')).toBe('2027.1');
    expect(proximoSemestre('2027.1')).toBe('2027.2');
    expect(() => proximoSemestre('2027/1')).toThrow();
  });

  it('os n semestres até um período, do mais recente ao mais antigo', () => {
    expect(semestresAte('2027.1', 4)).toEqual(['2027.1', '2026.2', '2026.1', '2025.2']);
    expect(semestresAte('2026.2', 1)).toEqual(['2026.2']);
  });
});

describe('periodicidade', () => {
  const janela = semestresAte('2027.1', 6);
  it('nunca, todo semestre, só no 1º, só no 2º e irregular', () => {
    expect(periodicidade(janela, [])).toBe('nunca_ofertada');
    expect(periodicidade(janela, janela)).toBe('todo_semestre');
    expect(periodicidade(janela, ['2027.1', '2026.1', '2025.1'])).toBe('so_primeiro_semestre');
    expect(periodicidade(janela, ['2026.2', '2025.2'])).toBe('so_segundo_semestre');
    expect(periodicidade(janela, ['2027.1', '2026.2'])).toBe('irregular');
  });
});
