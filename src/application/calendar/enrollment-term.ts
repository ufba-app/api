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
    return (await this.janela()).term;
  }

  /**
   * O semestre da matrícula e a última data da janela dele (AAAA-MM-DD). `ultimaData` é nula quando o calendário desse semestre
   * ainda não foi publicado (o semestre é o seguinte ao último conhecido) ou a leitura falhou.
   */
  async janela(): Promise<{ term: string | null; ultimaData: string | null }> {
    try {
      const janelas = (await this.logs.listWithContract())
        .filter((r) => r.term && r.contract)
        .map((r) => ({ term: r.term!, ultimaData: ultimaDataDaJanela(r.contract!) }));
      const term = semestreDaMatricula(todayInBahia(this.now()), janelas);
      return { term, ultimaData: janelas.find((j) => j.term === term)?.ultimaData ?? null };
    } catch {
      return { term: null, ultimaData: null };
    }
  }
}
