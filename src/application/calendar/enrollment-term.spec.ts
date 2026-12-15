import type { CalendarLogRepository, CalendarLogRow } from '../ports/calendar';
import { SemestreDaMatriculaService } from './enrollment-term';

const log = (term: string, termEnd: string, trancamentoFim: string) =>
  ({
    term,
    status: 'NOT_VERIFIED',
    contract: {
      keyDates: { termEnd },
      events: [{ section: 'TRANCAMENTO', when: { type: 'between', start: '2027-04-14', end: trancamentoFim } }],
    },
  }) as unknown as CalendarLogRow;

const repo = (rows: CalendarLogRow[] | Error) =>
  ({ listWithContract: async () => (rows instanceof Error ? Promise.reject(rows) : rows) }) as unknown as CalendarLogRepository;

const logs = [log('2026.2', '2026-12-19', '2026-11-13'), log('2027.1', '2027-07-22', '2027-05-15')];
const em = (iso: string) => () => new Date(`${iso}T15:00:00Z`);

describe('SemestreDaMatriculaService', () => {
  it('lê a janela de cada calendário e escolhe o semestre pela data de hoje (Bahia)', async () => {
    expect(await new SemestreDaMatriculaService(repo(logs), em('2026-12-15')).resolver()).toBe('2027.1');
    expect(await new SemestreDaMatriculaService(repo(logs), em('2027-05-15')).resolver()).toBe('2027.1');
    expect(await new SemestreDaMatriculaService(repo(logs), em('2027-05-16')).resolver()).toBe('2027.2');
  });

  it('sem calendário, ou se a leitura falhar: nulo (o leitor usa a regra de reserva)', async () => {
    expect(await new SemestreDaMatriculaService(repo([])).resolver()).toBeNull();
    expect(await new SemestreDaMatriculaService(repo(new Error('banco fora'))).resolver()).toBeNull();
  });
});
