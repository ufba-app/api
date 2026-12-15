import { semestreDaMatricula, ultimaDataDaJanela } from '../../domain/academic/enrollment-term';
import { CalendarLogRepository } from '../ports/calendar';
import { todayInBahia } from './calendar-alerts';

/**
 * Em que semestre a matrícula e a grade olham HOJE, pelo calendário acadêmico: o primeiro semestre cuja janela (fim do período de
 * trancamento) ainda não passou; passadas todas, o seguinte ao último calendário conhecido. Usa também o calendário NOT_VERIFIED
 * (só as datas). Sem calendário nenhum ou se a leitura falhar, `null`: quem chama usa a regra de reserva.
 */
export class SemestreDaMatriculaService {
  constructor(
    private readonly logs: CalendarLogRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async resolver(): Promise<string | null> {
    try {
      const janelas = (await this.logs.listWithContract())
        .filter((r) => r.term && r.contract)
        .map((r) => ({ term: r.term!, ultimaData: ultimaDataDaJanela(r.contract!) }));
      return semestreDaMatricula(todayInBahia(this.now()), janelas);
    } catch {
      return null;
    }
  }
}
