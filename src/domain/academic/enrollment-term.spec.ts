import { semestreDaMatricula, ultimaDataDaJanela } from './enrollment-term';

const cal = (events: { section: string; when: { type: string; date?: string; start?: string; end?: string } }[]) => ({ keyDates: { termEnd: '2027-07-22' }, events });

describe('ultimaDataDaJanela', () => {
  it('é a última data dos eventos de trancamento (intervalo vale pelo fim), sem acento nem caixa', () => {
    expect(
      ultimaDataDaJanela(
        cal([
          { section: 'TRANCAMENTO', when: { type: 'between', start: '2027-04-14', end: '2027-05-15' } },
          { section: 'Trancamento', when: { type: 'until', date: '2027-05-10' } },
          { section: 'MATRÍCULA GRADUAÇÃO', when: { type: 'until', date: '2027-07-27' } },
        ]),
      ),
    ).toBe('2027-05-15');
  });

  it('sem trancamento com data, vale o fim do semestre', () => {
    expect(ultimaDataDaJanela(cal([{ section: 'TRANCAMENTO', when: { type: 'undetermined' } }]))).toBe('2027-07-22');
    expect(ultimaDataDaJanela(cal([]))).toBe('2027-07-22');
  });
});

describe('semestreDaMatricula', () => {
  const janelas = [
    { term: '2026.2', ultimaData: '2026-11-13' },
    { term: '2027.1', ultimaData: '2027-05-15' },
  ];

  it('dezembro, fevereiro e a janela de trancamento do semestre: o semestre cuja janela não passou', () => {
    expect(semestreDaMatricula('2026-10-01', janelas)).toBe('2026.2');
    expect(semestreDaMatricula('2026-12-15', janelas)).toBe('2027.1');
    expect(semestreDaMatricula('2027-02-10', janelas)).toBe('2027.1');
    expect(semestreDaMatricula('2027-05-15', janelas)).toBe('2027.1');
  });

  it('passada a última janela, o seguinte ao último conhecido', () => {
    expect(semestreDaMatricula('2027-05-16', janelas)).toBe('2027.2');
  });

  it('sem calendário, nulo', () => {
    expect(semestreDaMatricula('2026-12-15', [])).toBeNull();
  });
});
