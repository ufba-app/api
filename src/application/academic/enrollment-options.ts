import { classificarOfertas, filtrarPorNatureza, type Classificacao, type Natureza } from '../../domain/academic/enrollment-options';
import type { Progress } from '../../domain/academic/progress';
import type { SemestreDaMatriculaService } from '../calendar/enrollment-term';
import { ConsultaService, type Quem } from '../live/consulta.service';
import type { TurmaOfertada } from '../ports/offered-classes';
import { AcademicNotReadyError } from './academic-reader';

/** O que este serviço lê da vida acadêmica (o `AcademicReader` serve). */
export interface LeitorDeProgresso {
  progress(userId: string, assume?: readonly string[]): Promise<{ progress: Progress }>;
}

export interface OpcoesDeMatricula extends Classificacao<TurmaOfertada> {
  /** Só com `assumirAprovadas`: o que foi assumido e o que foi ignorado (não estava em curso). */
  simulacao?: { assumidas: string[]; ignoradas: string[] };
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

  async opcoes(quem: Quem, conta?: string, natureza?: Natureza, assumir: readonly string[] = []): Promise<OpcoesDeMatricula> {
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
      progress = (await this.progresso.progress(quem.userId, assumir)).progress;
    } catch (e) {
      if (!(e instanceof AcademicNotReadyError)) throw e;
      avisos.push(`${e.message} Enquanto isso, nenhuma turma foi verificada contra o seu histórico.`);
    }
    if (progress?.sameCurriculum === false) avisos.push('O seu histórico é de outro currículo que o ativo do curso: a situação de cada disciplina é uma estimativa.');

    const classificadas = classificarOfertas(oferta.componentes, progress);
    const simulacao = assumir.length > 0 && progress ? avisoDeSimulacao(progress.simulation, avisos) : undefined;
    if (progress) avisoDeBloqueioPorEmCurso(progress, classificadas.indisponiveis.filter((i) => i.motivo === 'bloqueada'), avisos);
    return {
      ...(simulacao ? { simulacao } : {}),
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

/**
 * Sem simulação: se há disciplina bloqueada SÓ porque falta matéria que a pessoa cursa agora, avisa o agente para perguntar se ela
 * espera (ou já sabe que tem) aprovação e chamar de novo com `assumirAprovadas`. Não faz nada quando já há simulação pedida.
 */
export function avisoDeBloqueioPorEmCurso(progress: Progress, bloqueadas: readonly { codigo: string; faltam: string[] }[], avisos: string[]): void {
  if (progress.simulation.assumed.length > 0 || progress.simulation.ignored.length > 0) return;
  const emCurso = new Set([...progress.required, ...progress.electives, ...progress.complementary].filter((c) => c.state === 'ENROLLED').map((c) => c.code));
  const porMateria = new Map<string, string[]>();
  for (const b of bloqueadas) {
    for (const f of b.faltam.filter((x) => emCurso.has(x))) porMateria.set(f, [...(porMateria.get(f) ?? []), b.codigo]);
  }
  if (porMateria.size === 0) return;
  const lista = [...porMateria].map(([f, deps]) => `${deps.join(', ')} depende(m) de ${f}`).join('; ');
  avisos.push(
    `Bloqueadas porque dependem de matéria que a pessoa CURSA AGORA: ${lista}. O SIGAA só as libera depois que a matéria for fechada. ` +
      'PERGUNTE à pessoa se já sabe que foi (ou espera ser) aprovada nelas e, se sim, chame de novo com `assumirAprovadas`; não assuma por conta própria.',
  );
}

/** Texto do que a simulação fez (ou não pôde fazer); devolve o resumo para o campo `simulacao`. */
export function avisoDeSimulacao(sim: { assumed: string[]; ignored: string[] }, avisos: string[]): { assumidas: string[]; ignoradas: string[] } {
  if (sim.assumed.length > 0) {
    avisos.push(`SIMULAÇÃO: assumindo aprovação em ${sim.assumed.join(', ')} (matérias em curso). As opções marcadas com \`dependeDeSimulacao\` só valem se ela for aprovada de fato; o SIGAA ainda não as libera.`);
  }
  if (sim.ignored.length > 0) {
    avisos.push(`Não foi possível assumir aprovação em ${sim.ignored.join(', ')}: só vale para matéria que a pessoa cursa agora (e que ainda não está cumprida).`);
  }
  return { assumidas: sim.assumed, ignoradas: sim.ignored };
}
