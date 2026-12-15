import { classificarOfertas, filtrarPorNatureza, type Classificacao, type Natureza } from '../../domain/academic/enrollment-options';
import type { Progress } from '../../domain/academic/progress';
import type { SemestreDaMatriculaService } from '../calendar/enrollment-term';
import { ConsultaService, type Quem } from '../live/consulta.service';
import type { TurmaOfertada } from '../ports/offered-classes';
import { AcademicNotReadyError } from './academic-reader';

/** O que este serviço lê da vida acadêmica (o `AcademicReader` serve). */
export interface LeitorDeProgresso {
  progress(userId: string): Promise<{ progress: Progress }>;
}

export interface OpcoesDeMatricula extends Classificacao<TurmaOfertada> {
  /** O semestre da matrícula (calendário acadêmico); nulo só se nem o calendário nem o SIGAA o informaram. */
  periodo: string | null;
  ofertaPublicada: boolean;
  /** Horas que ainda faltam por natureza; nulo sem histórico importado. */
  horasQueFaltam: { obrigatorias: number; optativas: number; complementares: number } | null;
  avisos: string[];
}

/**
 * As turmas ofertadas para a matrícula, só as que a pessoa pode cursar e separadas por natureza. Junta a oferta ao vivo do SIGAA
 * (sempre do curso da pessoa) com o progresso do histórico que ela importou. Sem oferta publicada, só avisa isso.
 */
export class OpcoesDeMatriculaService {
  constructor(
    private readonly consulta: ConsultaService,
    private readonly progresso: LeitorDeProgresso,
    private readonly semestre?: SemestreDaMatriculaService,
  ) {}

  async opcoes(quem: Quem, conta?: string, natureza?: Natureza): Promise<OpcoesDeMatricula> {
    const alvo = (await this.semestre?.resolver()) ?? undefined;
    const oferta = await this.consulta.consultarTurmas(quem, conta, alvo ? { periodo: alvo } : {});
    const periodo = alvo ?? oferta.componentes[0]?.turmas[0]?.periodo ?? null;
    const vazio = classificarOfertas<TurmaOfertada>([], null);

    if (oferta.total === 0) {
      return { ...vazio, periodo, ofertaPublicada: false, horasQueFaltam: null, avisos: [`Ainda não há oferta de turmas publicada para ${periodo ?? 'o semestre da matrícula'}.`] };
    }

    const avisos: string[] = [];
    if (oferta.truncado) avisos.push('A oferta passou do limite de turmas e foi cortada: a lista pode estar incompleta.');
    let progress: Progress | null = null;
    try {
      progress = (await this.progresso.progress(quem.userId)).progress;
    } catch (e) {
      if (!(e instanceof AcademicNotReadyError)) throw e;
      avisos.push(`${e.message} Enquanto isso, nenhuma turma foi verificada contra o seu histórico.`);
    }
    if (progress?.sameCurriculum === false) avisos.push('O seu histórico é de outro currículo que o ativo do curso: a situação de cada disciplina é uma estimativa.');

    const classificadas = classificarOfertas(oferta.componentes, progress);
    return {
      ...(natureza ? filtrarPorNatureza(classificadas, natureza) : classificadas),
      periodo,
      ofertaPublicada: true,
      horasQueFaltam: progress
        ? { obrigatorias: progress.hours.required.remaining, optativas: progress.hours.elective.remaining, complementares: progress.hours.complementary.remaining }
        : null,
      avisos,
    };
  }
}
