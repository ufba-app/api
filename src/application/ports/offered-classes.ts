/** Turmas ofertadas (busca "Consultar Turma" do SIGAA, de dentro do portal). Leitura ao vivo: nada é gravado. */

/** Padrão: o curso da pessoa (lido do portal). `geral: true` tira o filtro de curso e busca em todos os cursos. */
export interface FiltroTurmas {
  /** "2027.1". Padrão: o que o formulário do SIGAA traz preenchido (o semestre atual). */
  periodo?: string;
  /** `true`: busca geral, em todos os cursos. Padrão: o curso da pessoa. */
  geral?: boolean;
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
  /** Vagas reservadas por curso, como o SIGAA as mostra em "Ingressantes/Demais": `(0/40)` = 0 para ingressantes, 40 para os demais. */
  vagasReservadas: { curso: string; ingressantes: number; demais: number }[];
}

export interface OfertaDoSemestre {
  periodo: string;
  ofertada: boolean;
  turmas: number;
  /** Soma das capacidades das turmas. */
  capacidade: number;
  /** Horários distintos: o código ("24N12") e os blocos já decodificados (dia 1 domingo ... 7 sábado; HH:mm). */
  horarios: { codigo: string; blocos: BlocoHorario[] }[];
}

/** Como uma disciplina foi ofertada nos últimos semestres, em qualquer curso (busca geral). */
export interface HistoricoOfertas {
  disciplina: { codigo: string; nome: string | null };
  /** O semestre em que a janela termina (o da matrícula) e se o SIGAA já publicou oferta de turmas do curso para ele. */
  semestreDaMatricula: { periodo: string; ofertaPublicada: boolean };
  /** Presente quando ainda não há oferta publicada para o semestre da matrícula. */
  aviso?: string;
  /** Do mais recente para o mais antigo. */
  semestres: OfertaDoSemestre[];
  resumo: {
    consultados: number;
    comOferta: number;
    /** O padrão DENTRO da janela consultada, não uma garantia para os próximos semestres. */
    periodicidade: 'todo_semestre' | 'so_primeiro_semestre' | 'so_segundo_semestre' | 'irregular' | 'nunca_ofertada';
  };
}
