import { classificarOfertas, type Opcao } from '../../domain/academic/enrollment-options';
import type { Progress } from '../../domain/academic/progress';
import { aulasDaSemana, conflitosDaEscolha, encaixe, type AulaDaGrade, type Conflito, type TurmaParaGrade } from '../../domain/academic/schedule-grid';
import type { SemestreDaMatriculaService } from '../calendar/enrollment-term';
import { ConsultaService, type Quem } from '../live/consulta.service';
import type { TurmaDetalhe, TurmaOfertada, TurmasOfertadas } from '../ports/offered-classes';
import { AcademicNotReadyError } from './academic-reader';
import { avisoDeBloqueioPorEmCurso, avisoDeSimulacao, type LeitorDeProgresso } from './enrollment-options';

/** Teto de turmas numa grade: o que cabe numa semana de verdade e limita a resposta. */
export const MAX_TURMAS_NA_GRADE = 12;

export interface TurmaEscolhida {
  turmaId: string;
  codigo: string;
  nome: string;
  turma: string;
  local: string;
  /** Código de horário do SIGAA ("24N12"); nulo se o SIGAA ainda não publicou. */
  horario: string | null;
  carga: number | null;
  /** `livre` quando a disciplina não está na estrutura do curso (ou não há histórico importado). */
  natureza: 'obrigatoria' | 'optativa' | 'complementar' | 'livre';
  /** Obrigatória de semestre anterior ao atual que ainda falta. */
  atrasada: boolean;
  /** Dias e horas já decodificados do código de horário (dia 1 domingo ... 7 sábado; HH:mm de Salvador). */
  blocos: { dia: number; inicio: string; fim: string }[];
}

export interface OpcaoQueCabe {
  codigo: string;
  nome: string;
  semestreSugerido: number | null;
  atrasada: boolean;
  refazer: boolean;
  /** Só está disponível na simulação (`assumirAprovadas`). */
  dependeDeSimulacao: boolean;
  /** Só as turmas que cabem na escolha. */
  turmas: { turmaId: string; turma: string; horario: string | null; local: string }[];
}

export interface GradeMontada {
  periodo: string | null;
  ofertaPublicada: boolean;
  turmas: TurmaEscolhida[];
  /** Ids que não são turmas ofertadas ao curso da pessoa neste semestre. */
  naoEncontradas: string[];
  /** As aulas da semana em ordem de dia e hora, para desenhar o calendário. */
  aulas: AulaDaGrade[];
  conflitos: Conflito[];
  semConflitos: boolean;
  /** Soma das cargas horárias; nula se alguma não é conhecida (sem histórico importado ou fora da estrutura do curso). */
  cargaTotal: number | null;
  /** Disciplinas que ainda cabem na escolha, por natureza (só as que a pessoa pode cursar). */
  opcoesQueCabem: { obrigatorias: OpcaoQueCabe[]; optativas: OpcaoQueCabe[]; complementares: OpcaoQueCabe[]; livres: OpcaoQueCabe[] };
  /** Disciplinas que a pessoa pode cursar mas cujas turmas batem todas com a escolha. */
  semTurmaQueCaiba: { codigo: string; nome: string }[];
  avisos: string[];
  /** Só com `assumirAprovadas`. */
  simulacao?: { assumidas: string[]; ignoradas: string[] };
}

const paraGrade = (c: { codigo: string; nome: string }, t: TurmaOfertada): TurmaParaGrade => ({
  turmaId: t.turmaId,
  codigo: c.codigo,
  nome: c.nome,
  turma: t.turma,
  local: t.local,
  blocos: t.horario?.blocos ?? [],
  periodoLetivo: t.horario?.periodoLetivo ?? null,
});

/**
 * Monta a grade do semestre da matrícula a partir das turmas que a pessoa escolheu: confere os choques de horário, lista a semana e
 * mostra o que ainda cabe. A oferta é a ao vivo do SIGAA (curso da pessoa); a situação das disciplinas vem do histórico importado.
 */
export class MontarGradeService {
  constructor(
    private readonly consulta: ConsultaService,
    private readonly progresso: LeitorDeProgresso,
    private readonly semestre?: SemestreDaMatriculaService,
  ) {}

  async montar(quem: Quem, conta: string | undefined, turmaIds: readonly string[], assumir: readonly string[] = [], disciplinas: ReadonlyMap<string, string> = new Map(), porNumero: readonly { disciplina: string; turma: string }[] = []): Promise<GradeMontada> {
    const ids = [...new Set(turmaIds)].slice(0, MAX_TURMAS_NA_GRADE);
    const naoResolvidas: string[] = [];
    const alvo = (await this.semestre?.resolver()) ?? undefined;
    // A oferta é a do curso da pessoa (uma busca com filtro, que o SIGAA atende). Turma de OUTRO curso não aparece nela: é buscada
    // pelo id logo abaixo. Uma busca geral sem nenhum filtro não serve aqui (o SIGAA devolve vazio, e a grade dizia "sem oferta").
    const oferta: TurmasOfertadas = await this.consulta.consultarTurmas(quem, conta, alvo ? { periodo: alvo } : {});
    const periodo = alvo ?? oferta.componentes[0]?.turmas[0]?.periodo ?? null;
    const avisos: string[] = [];
    if (turmaIds.length > MAX_TURMAS_NA_GRADE) avisos.push(`Só as ${MAX_TURMAS_NA_GRADE} primeiras turmas entraram na grade.`);

    if (oferta.total === 0) {
      return vazia(periodo, false, [], [...avisos, `Ainda não há oferta de turmas publicada para ${periodo ?? 'o semestre da matrícula'}.`]);
    }
    if (oferta.truncado) avisos.push('A oferta passou do limite de turmas e foi cortada: a lista pode estar incompleta.');

    const todas = new Map<string, { codigo: string; nome: string; turma: TurmaOfertada }>();
    for (const c of oferta.componentes) for (const t of c.turmas) todas.set(t.turmaId, { codigo: c.codigo, nome: c.nome, turma: t });

    // Cada turma que a pessoa quer na grade é CONFERIDA no SIGAA ao vivo pelo código da disciplina (uma busca por disciplina, com filtro,
    // em todos os cursos): o id tem que aparecer no resultado e o código tem que bater. É o que valida turma de outro curso.
    const codigos = [...new Set([...ids.flatMap((i) => (disciplinas.has(i) ? [disciplinas.get(i)!.trim().toUpperCase()] : [])), ...porNumero.map((x) => x.disciplina.trim().toUpperCase())])];
    for (const codigo of codigos) {
      try {
        const achadas = await this.consulta.consultarTurmas(quem, conta, { ...(alvo ? { periodo: alvo } : {}), disciplina: codigo, geral: true });
        for (const c of achadas.componentes) for (const t of c.turmas) todas.set(t.turmaId, { codigo: c.codigo, nome: c.nome, turma: t });
      } catch {
        avisos.push(`Não consegui conferir a disciplina ${codigo} no SIGAA agora.`);
      }
    }

    // Turma dita por "disciplina + número" (MATA63 turma 01): o número só vale DENTRO da disciplina, então se resolve no resultado da busca dela.
    const mesmoNumero = (a: string, b: string) => (/^\d+$/.test(a.trim()) && /^\d+$/.test(b.trim()) ? Number(a) === Number(b) : a.trim().toUpperCase() === b.trim().toUpperCase());
    for (const { disciplina, turma } of porNumero) {
      const achada = [...todas.entries()].find(([, v]) => v.codigo.toUpperCase() === disciplina.trim().toUpperCase() && mesmoNumero(v.turma.turma, turma));
      if (achada) {
        if (!ids.includes(achada[0])) ids.push(achada[0]);
      } else {
        naoResolvidas.push(`${disciplina.trim().toUpperCase()} turma ${turma}`);
      }
    }
    if (naoResolvidas.length) avisos.push(`Não achei no SIGAA, no semestre da matrícula: ${naoResolvidas.join(', ')}.`);

    // Ids fora da oferta do curso: o painel da turma (1 requisição por id) diz de que disciplina e semestre ela é. Só entra a do semestre
    // da matrícula: turma de semestre passado ou futuro continua recusada.
    for (const id of ids.filter((i) => !todas.has(i))) {
      const achada = await this.dePainel(quem, conta, id, periodo);
      if (achada === 'outro_periodo') avisos.push(`A turma ${id} não é de ${periodo}: só entram turmas do semestre da matrícula.`);
      else if (achada) todas.set(id, achada);
    }

    // O código informado tem que ser o da turma: id de uma disciplina com o código de outra é recusado.
    for (const id of ids) {
      const dito = disciplinas.get(id)?.trim().toUpperCase();
      const achada = todas.get(id);
      if (dito && achada && achada.codigo.toUpperCase() !== dito) {
        avisos.push(`A turma ${id} é de ${achada.codigo}, não de ${dito}: confira o código da disciplina e o \`turmaId\`.`);
        todas.delete(id);
      }
    }

    let progress: Progress | null = null;
    try {
      progress = (await this.progresso.progress(quem.userId, assumir)).progress;
    } catch (e) {
      if (!(e instanceof AcademicNotReadyError)) throw e;
      avisos.push(`${e.message} Enquanto isso, nada foi verificado contra o seu histórico.`);
    }
    const cargas = new Map<string, number>();
    const situacao = new Map<string, { natureza: TurmaEscolhida['natureza']; atrasada: boolean }>();
    const NATUREZA = { REQUIRED: 'obrigatoria', ELECTIVE: 'optativa', COMPLEMENTARY: 'complementar' } as const;
    for (const c of [...(progress?.required ?? []), ...(progress?.electives ?? []), ...(progress?.complementary ?? [])]) {
      cargas.set(c.code, c.hours);
      situacao.set(c.code, { natureza: NATUREZA[c.nature], atrasada: c.late });
    }

    const achadas = ids.filter((id) => todas.has(id)).map((id) => todas.get(id)!);
    const naoEncontradas = [...ids.filter((id) => !todas.has(id)), ...naoResolvidas];
    const escolha = achadas.map((a) => paraGrade(a, a.turma));
    const codigosEscolhidos = new Set(achadas.map((a) => a.codigo));

    const duplicadas = [...codigosEscolhidos].filter((c) => achadas.filter((a) => a.codigo === c).length > 1);
    if (duplicadas.length) avisos.push(`Mais de uma turma da mesma disciplina na escolha: ${duplicadas.join(', ')}.`);
    if (naoEncontradas.length) avisos.push(`Estas turmas não estão na oferta deste semestre: ${naoEncontradas.join(', ')}.`);

    const classificadas = classificarOfertas(oferta.componentes, progress);
    const simulacao = assumir.length > 0 && progress ? avisoDeSimulacao(progress.simulation, avisos) : undefined;
    if (progress) avisoDeBloqueioPorEmCurso(progress, classificadas.indisponiveis.filter((i) => i.motivo === 'bloqueada'), avisos);
    const simuladasEscolhidas = [...classificadas.obrigatorias, ...classificadas.optativas, ...classificadas.complementares].filter((o) => o.dependeDeSimulacao && codigosEscolhidos.has(o.codigo)).map((o) => o.codigo);
    if (simuladasEscolhidas.length) avisos.push(`${simuladasEscolhidas.join(', ')} só vale(m) se a pessoa for aprovada em ${progress?.simulation.assumed.join(', ')}: depende(m) da simulação.`);
    for (const i of classificadas.indisponiveis) {
      if (!codigosEscolhidos.has(i.codigo)) continue;
      avisos.push(i.motivo === 'bloqueada' ? `${i.codigo} está bloqueada: faltam ${i.faltam.join(', ') || 'pré-requisitos'}.` : `${i.codigo} você já está cursando.`);
    }

    const conflitos = conflitosDaEscolha(escolha);
    const cargasEscolhidas = achadas.map((a) => cargas.get(a.codigo) ?? null);
    const cargaTotal = cargasEscolhidas.length > 0 && cargasEscolhidas.every((c) => c !== null) ? cargasEscolhidas.reduce<number>((s, c) => s + (c ?? 0), 0) : null;

    const semTurmaQueCaiba: { codigo: string; nome: string }[] = [];
    const cabem = (opcoes: Opcao<TurmaOfertada>[]): OpcaoQueCabe[] =>
      opcoes
        .filter((o) => !codigosEscolhidos.has(o.codigo))
        .flatMap((o) => {
          const turmas = o.turmas.filter((t) => encaixe(paraGrade(o, t), escolha).cabe);
          if (turmas.length === 0) {
            semTurmaQueCaiba.push({ codigo: o.codigo, nome: o.nome });
            return [];
          }
          return [{ codigo: o.codigo, nome: o.nome, semestreSugerido: o.semestreSugerido, atrasada: o.atrasada, refazer: o.refazer, dependeDeSimulacao: o.dependeDeSimulacao, turmas: turmas.map((t) => ({ turmaId: t.turmaId, turma: t.turma, horario: t.horario?.codigo ?? null, local: t.local })) }];
        });

    return {
      periodo,
      ofertaPublicada: true,
      turmas: achadas.map((a) => ({ turmaId: a.turma.turmaId, codigo: a.codigo, nome: a.nome, turma: a.turma.turma, local: a.turma.local, horario: a.turma.horario?.codigo ?? null, carga: cargas.get(a.codigo) ?? null, natureza: situacao.get(a.codigo)?.natureza ?? 'livre', atrasada: situacao.get(a.codigo)?.atrasada ?? false, blocos: a.turma.horario?.blocos ?? [] })),
      naoEncontradas,
      aulas: aulasDaSemana(escolha),
      conflitos,
      semConflitos: conflitos.length === 0,
      cargaTotal,
      opcoesQueCabem: { obrigatorias: cabem(classificadas.obrigatorias), optativas: cabem(classificadas.optativas), complementares: cabem(classificadas.complementares), livres: cabem(classificadas.livres) },
      semTurmaQueCaiba,
      avisos,
      ...(simulacao ? { simulacao } : {}),
    };
  }

  /** A turma (de qualquer curso) pelo id, a partir do painel dela; `null` se não existe, `'outro_periodo'` se não é do semestre da grade. */
  private async dePainel(quem: Quem, conta: string | undefined, turmaId: string, periodo: string | null): Promise<{ codigo: string; nome: string; turma: TurmaOfertada } | 'outro_periodo' | null> {
    let d: TurmaDetalhe;
    try {
      d = await this.consulta.verTurma(quem, conta, turmaId);
    } catch {
      return null;
    }
    if (periodo && d.periodo !== periodo) return 'outro_periodo';
    return {
      codigo: d.componente.codigo,
      nome: d.componente.nome,
      turma: { turmaId: d.turmaId, turma: d.turma, periodo: d.periodo, docentes: d.docentes, tipo: d.tipo, modalidade: '', situacao: '', local: d.local, vagas: null, horario: d.horario },
    };
  }
}

function vazia(periodo: string | null, ofertaPublicada: boolean, naoEncontradas: string[], avisos: string[]): GradeMontada {
  return {
    periodo,
    ofertaPublicada,
    turmas: [],
    naoEncontradas,
    aulas: [],
    conflitos: [],
    semConflitos: true,
    cargaTotal: null,
    opcoesQueCabem: { obrigatorias: [], optativas: [], complementares: [], livres: [] },
    semTurmaQueCaiba: [],
    avisos,
  };
}

