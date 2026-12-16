import { isAdvanced, type ComponentProgress } from './progress';

/** Natureza vista pelo aluno. `livre` = ofertada ao curso mas fora da estrutura curricular dele (ou natureza desconhecida). */
export type Natureza = 'obrigatoria' | 'optativa' | 'complementar' | 'livre';

export interface ComponenteComTurmas<T> {
  codigo: string;
  nome: string;
  turmas: T[];
}

/** Um componente que a pessoa pode cursar neste semestre, com as turmas ofertadas. */
export interface Opcao<T> {
  codigo: string;
  nome: string;
  natureza: Natureza;
  /** Semestre sugerido na grade (só obrigatórias). */
  semestreSugerido: number | null;
  /** Obrigatória de semestre anterior ao atual que ainda falta. */
  atrasada: boolean;
  /** Reprovou ou trancou da última vez: vai refazer. */
  refazer: boolean;
  carga: number | null;
  /** `disponivel`: pré-requisitos atendidos; `nao_verificado`: sem histórico, ou fora da estrutura do curso. */
  situacao: 'disponivel' | 'nao_verificado';
  /** Só está disponível na SIMULAÇÃO: depende de a pessoa ser aprovada em matéria que cursa agora (`assumirAprovadas`). */
  dependeDeSimulacao: boolean;
  /** O pré-requisito não é uma lista de códigos verificável: confira no SIGAA. */
  preRequisitoNaoVerificavel: boolean;
  turmas: T[];
}

/** Ofertada, mas a pessoa não pode (ainda) cursar. */
export interface Indisponivel {
  codigo: string;
  nome: string;
  natureza: Natureza;
  motivo: 'bloqueada' | 'em_curso';
  /** Pré-requisitos que faltam (só em `bloqueada`). */
  faltam: string[];
  preRequisitoNaoVerificavel: boolean;
}

/** Obrigatória que a pessoa já cumpriu. `cumprida_adiantada` = de período à frente do atual: NÃO falta, não é erro da lista. */
export interface Cumprida {
  codigo: string;
  semestreSugerido: number | null;
  status: 'cumprida' | 'cumprida_adiantada' | 'cumprida_por_equivalencia';
}

export interface Classificacao<T> {
  obrigatorias: Opcao<T>[];
  optativas: Opcao<T>[];
  complementares: Opcao<T>[];
  livres: Opcao<T>[];
  indisponiveis: Indisponivel[];
  /** Ofertadas que a pessoa já cumpriu (só a contagem). */
  jaCumpridas: number;
  /**
   * TODAS as obrigatórias já cumpridas (ofertadas ou não), compactas, com status explícito. Quem não está em `obrigatorias` nem em
   * `indisponiveis` pode estar aqui: ausência da lista de pendentes não significa que falta.
   */
  cumpridas: Cumprida[];
}

export interface ProgressoParaOpcoes {
  required: readonly ComponentProgress[];
  electives: readonly ComponentProgress[];
  complementary: readonly ComponentProgress[];
  /** Período atual da pessoa; define o que é adiantada. */
  currentTerm?: number | null;
}

/** Mantém só uma natureza: os outros grupos ficam vazios e `indisponiveis` só traz a dela. `jaCumpridas` continua sendo o total. */
export function filtrarPorNatureza<T>(c: Classificacao<T>, natureza: Natureza): Classificacao<T> {
  return {
    obrigatorias: natureza === 'obrigatoria' ? c.obrigatorias : [],
    optativas: natureza === 'optativa' ? c.optativas : [],
    complementares: natureza === 'complementar' ? c.complementares : [],
    livres: natureza === 'livre' ? c.livres : [],
    indisponiveis: c.indisponiveis.filter((i) => i.natureza === natureza),
    jaCumpridas: c.jaCumpridas,
    cumpridas: natureza === 'obrigatoria' ? c.cumpridas : [],
  };
}

const NATUREZA = { REQUIRED: 'obrigatoria', ELECTIVE: 'optativa', COMPLEMENTARY: 'complementar' } as const;

/**
 * Separa as turmas ofertadas pelo que a pessoa pode cursar e pela natureza do componente. Sem progresso (histórico não importado),
 * tudo vira `livre` e `nao_verificado`. Componente cumprido só conta; cursando ou bloqueado vai para `indisponiveis`.
 */
export function classificarOfertas<T>(ofertados: readonly ComponenteComTurmas<T>[], progresso: ProgressoParaOpcoes | null): Classificacao<T> {
  const porCodigo = new Map<string, ComponentProgress>();
  for (const c of [...(progresso?.required ?? []), ...(progresso?.electives ?? []), ...(progresso?.complementary ?? [])]) porCodigo.set(c.code, c);

  const out: Classificacao<T> = { obrigatorias: [], optativas: [], complementares: [], livres: [], indisponiveis: [], jaCumpridas: 0, cumpridas: cumpridasDe(progresso) };

  for (const o of ofertados) {
    const cp = porCodigo.get(o.codigo);
    if (!cp) {
      out.livres.push({ codigo: o.codigo, nome: o.nome, natureza: 'livre', semestreSugerido: null, atrasada: false, refazer: false, carga: null, situacao: 'nao_verificado', dependeDeSimulacao: false, preRequisitoNaoVerificavel: false, turmas: o.turmas });
      continue;
    }
    const natureza = NATUREZA[cp.nature];
    if (cp.state === 'DONE' || cp.state === 'DONE_VIA_EQUIVALENCE') {
      out.jaCumpridas += 1;
    } else if (cp.state === 'ENROLLED') {
      out.indisponiveis.push({ codigo: o.codigo, nome: o.nome, natureza, motivo: 'em_curso', faltam: [], preRequisitoNaoVerificavel: false });
    } else if (cp.state === 'BLOCKED') {
      out.indisponiveis.push({ codigo: o.codigo, nome: o.nome, natureza, motivo: 'bloqueada', faltam: cp.missingPrerequisites, preRequisitoNaoVerificavel: cp.prerequisiteUnverifiable });
    } else {
      const opcao: Opcao<T> = {
        codigo: o.codigo,
        nome: o.nome,
        natureza,
        semestreSugerido: cp.term,
        atrasada: cp.late,
        refazer: cp.toRedo,
        carga: cp.hours,
        situacao: 'disponivel',
        dependeDeSimulacao: cp.simulated === true,
        preRequisitoNaoVerificavel: cp.prerequisiteUnverifiable,
        turmas: o.turmas,
      };
      (natureza === 'obrigatoria' ? out.obrigatorias : natureza === 'optativa' ? out.optativas : out.complementares).push(opcao);
    }
  }

  const porNome = (a: { nome: string }, b: { nome: string }) => a.nome.localeCompare(b.nome, 'pt-BR');
  out.obrigatorias.sort((a, b) => Number(b.atrasada) - Number(a.atrasada) || (a.semestreSugerido ?? 99) - (b.semestreSugerido ?? 99) || porNome(a, b));
  out.optativas.sort(porNome);
  out.complementares.sort(porNome);
  out.livres.sort(porNome);
  return out;
}

/** Status da obrigatória cumprida; o de adiantada vale mesmo quando foi por equivalência. */
export function statusDaCumprida(c: ComponentProgress, currentTerm: number | null): Cumprida['status'] {
  return isAdvanced(c, currentTerm) ? 'cumprida_adiantada' : c.state === 'DONE_VIA_EQUIVALENCE' ? 'cumprida_por_equivalencia' : 'cumprida';
}

function cumpridasDe(progresso: ProgressoParaOpcoes | null): Cumprida[] {
  const atual = progresso?.currentTerm ?? null;
  return (progresso?.required ?? [])
    .filter((c) => c.state === 'DONE' || c.state === 'DONE_VIA_EQUIVALENCE')
    .map((c) => ({ codigo: c.code, semestreSugerido: c.term, status: statusDaCumprida(c, atual) }))
    .sort((a, b) => (a.semestreSugerido ?? 99) - (b.semestreSugerido ?? 99) || a.codigo.localeCompare(b.codigo));
}
