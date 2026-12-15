/** Turmas ofertadas (busca "Consultar Turma" do SIGAA, de dentro do portal). Leitura ao vivo: nada é gravado. */

/** O curso NÃO é filtro: a busca é sempre travada no curso da pessoa, lido do portal dela. */
export interface FiltroTurmas {
  /** "2027.1". Padrão: o que o formulário do SIGAA traz preenchido (o semestre atual). */
  periodo?: string;
  /** Nome (ou parte) da unidade (departamento, coordenação). */
  unidade?: string;
  /** Código ("ENGC32") ou nome da disciplina. */
  disciplina?: string;
  docente?: string;
  /** Código de horário do SIGAA, ex.: "24N12". */
  horario?: string;
  situacao?: 'aberta' | 'a_definir_docente' | 'consolidada';
  /** Texto do local, ex.: "PAF 1". */
  local?: string;
  tipo?: 'regular' | 'ferias' | 'ensino_individual';
}

export interface BlocoHorario {
  /** 1 domingo ... 7 sábado. */
  dia: number;
  /** HH:mm (hora da Bahia). */
  inicio: string;
  fim: string;
}

export interface HorarioTurma {
  /** O código como o SIGAA mostra ("35N12"). */
  codigo: string;
  periodoLetivo: { inicio: string; fim: string } | null;
  blocos: BlocoHorario[];
}

export interface TurmaOfertada {
  /** Id interno da turma no SIGAA (`PainelTurma.show(<id>)`). */
  turmaId: string;
  /** "01". */
  turma: string;
  periodo: string;
  docentes: { nome: string; horas: number | null }[];
  tipo: string;
  modalidade: string;
  situacao: string;
  local: string;
  vagas: { matriculados: number; capacidade: number } | null;
  /** Nulo quando o SIGAA não traz horário para a turma. */
  horario: HorarioTurma | null;
}

export interface ComponenteOfertado {
  codigo: string;
  nome: string;
  turmas: TurmaOfertada[];
}

export interface TurmasOfertadas {
  /** Quantas turmas o SIGAA encontrou. */
  total: number;
  /** `true` quando passou do teto e a lista foi cortada: estreite os filtros. */
  truncado: boolean;
  componentes: ComponenteOfertado[];
}

/** Painel "Informações da Turma" do SIGAA: o que a lista não traz (capacidade, carga horária, vagas reservadas por curso). */
export interface TurmaDetalhe {
  turmaId: string;
  periodo: string;
  periodoLetivo: { inicio: string; fim: string } | null;
  componente: { codigo: string; nome: string };
  /** "01". */
  turma: string;
  tipo: string;
  cargaHoraria: number | null;
  /** Vagas no total. */
  capacidade: number | null;
  local: string;
  horario: HorarioTurma | null;
  docentes: { nome: string; horas: number | null }[];
  /**
   * Vagas reservadas por curso, como o painel as mostra: `(0/40)` = matriculados / vagas reservadas àquele curso. Atenção: nas
   * turmas lotadas que conferimos (41/45 e 45/46) o painel mostra 0 matriculados em todos os cursos, então `matriculados` por
   * curso não serve para saber se há vaga; para a ocupação da turma use `vagas` de `consultar_turmas`.
   */
  vagasReservadas: { curso: string; matriculados: number; vagas: number }[];
}
