/**
 * O que as ferramentas MCP precisam dos casos de uso. Tudo é leitura AO VIVO na fonte, com o token guardado da
 * pessoa, na hora da pergunta; nada é gravado (ver docs/MCP.md), salvo as `McpClinicaWrite` do SIASB (só com `confirmado` e a permissão do app). Cada consulta lê UMA conta de UMA fonte. Exceção:
 * `clinica_sessoes` lê por padrão a cópia da última sincronização do SIASB.
 */

import type { AcademicReader } from '../../application/academic/academic-reader';
import type { PublishedCalendar } from '../../application/calendar/published-calendar';
import type {
  BookingDeadline,
  DisciplineSituation,
  PatientsByDiscipline,
  SchedulingContext,
} from '../../application/siasb/siasb-reader';
import type { FiltroTurmas } from '../../application/ports/offered-classes';
import type { CalendarItem } from '../../application/siasb/siasb-copy-reader';
import type { Progress } from '../../application/siasb/progress';
import type { SiasbWriter } from '../../application/siasb/siasb-writer';
import type { ClinicalSession } from '../../domain/siasb/types';

export const MCP_USE_CASES = Symbol('MCP_USE_CASES');
export const MCP_AUTH = Symbol('MCP_AUTH');
export const MCP_MEMORY = Symbol('MCP_MEMORY');
export const MCP_CLINICA = Symbol('MCP_CLINICA');
export const MCP_ACADEMIC = Symbol('MCP_ACADEMIC');
export const MCP_CALENDAR = Symbol('MCP_CALENDAR');
export const MCP_REGRAS = Symbol('MCP_REGRAS');

/** Regras da graduação (`regras_ufba`): pasta dos textos. Opcional: sem ela a ferramenta não aparece. Só lê arquivo, sem rede nem banco. */
export type McpRegras = { readonly dir: string };

/** Calendário acadêmico já publicado (`calendario_academico`). Opcional: sem ele a ferramenta não aparece. Só lê o banco. */
export type McpCalendar = Pick<PublishedCalendar, 'get'>;

/**
 * Perfil, histórico e grade do curso (`meu_perfil`, `meu_historico`, `meu_progresso`, `ver_grade`, `ver_componente`). Opcional:
 * sem ele o /mcp não oferece essas ferramentas. Lê só o que a importação "Vida acadêmica" já gravou e a grade guardada do
 * curso; nunca consulta o SIGAA e não precisa de permissão do app.
 */
export type McpAcademic = Pick<AcademicReader, 'profile' | 'history' | 'progress' | 'grade' | 'component'>;

/**
 * Clínicas do SIASB (`clinica_*`). Opcional: sem ele o /mcp não oferece essas ferramentas. A leitura é AO VIVO com a
 * conexão da pessoa, exceto `copySessions` (cópia da última sincronização); a leitura não grava nada no SIASB (a escrita é a `McpClinicaWrite`, opt-in por permissão).
 */
export interface McpClinica {
  /** A pessoa tem conexão SIASB em qualquer estado (conectada ou a reconectar). */
  hasConnection(userId: string): Promise<boolean>;
  situation(userId: string): Promise<DisciplineSituation[]>;
  sessions(userId: string, range?: { from: Date; to: Date }): Promise<ClinicalSession[]>;
  /**
   * Sessões lidas da cópia da última sincronização (não consulta o SIASB). Mesmas regras de período de `sessions`
   * (`resolveSessionPeriod`; `de` depois de `ate` lança `InvalidPeriodError`). `syncedAt` nulo e sem itens = nunca
   * sincronizou. `null` = a cópia não cobre o período (começa antes da janela sincronizada ou está além do alcance):
   * quem chama lê ao vivo.
   */
  copySessions(
    userId: string,
    range?: { from: Date; to: Date },
  ): Promise<{ syncedAt: Date | null; stale: boolean; items: CalendarItem[] } | null>;
  bookingDeadline(userId: string, input: { disciplineId: string } | { sessionStart: Date }): Promise<BookingDeadline>;
  patients(userId: string): Promise<PatientsByDiscipline[]>;
  vacancies(userId: string): Promise<{ disciplineId: string; disciplineName: string; count: number }[]>;
  schedulingContext(userId: string, attendanceId: string, term?: string): Promise<SchedulingContext>;
  progress(userId: string, range?: { from: Date; to: Date }): Promise<Progress>;
  /** Escrita no SIASB (agenda e procedimentos previstos); `undefined` quando o serviço não tem o escritor. */
  writes?(): McpClinicaWrite | undefined;
}

/**
 * Escrita no SIASB em nome da pessoa, em duas etapas (resumo e depois `confirmed: true`). As mesmas assinaturas do
 * `SiasbWriter`; as ferramentas só aparecem com a permissão de agenda ou de procedimentos do app.
 */
export interface McpClinicaWrite {
  scheduleSession: SiasbWriter['scheduleSession'];
  unscheduleSession: SiasbWriter['unscheduleSession'];
  addProcedure: SiasbWriter['addProcedure'];
  removeProcedure: SiasbWriter['removeProcedure'];
}

/** Ferramentas `memory_*` (proxy do ai-memory + `memory_status`). Opcional: sem ele o /mcp só tem as ferramentas da casa. */
export interface McpMemory {
  enabled(): boolean;
  listTools(userId: string, client?: { name?: string | null }): Promise<{ name: string; title?: string; description?: string; inputSchema: Record<string, unknown>; annotations?: Record<string, unknown> }[]>;
  /** `null` quando o nome não é de memória. */
  call(userId: string, name: string, args: Record<string, unknown>, client?: { name?: string | null }): Promise<{ content: unknown[]; structuredContent?: Record<string, unknown>; isError?: boolean } | null>;
}

export type Fonte = 'moodle' | 'classroom' | 'sigaa';

/** Quem está chamando; resolvido a partir do Bearer. */
export interface McpPrincipal {
  userId: string;
  /** URL pública do serviço (para montar links de download). */
  baseUrl?: string;
  /** Cliente OAuth do token e a chave K (só em tokens OAuth emitidos com credencial do SIGAA). */
  cliente?: { clientId: string; chave?: Buffer };
  /** Chaves de permissão concedidas ao APP que chama (`client_permissions`); sem a chave, a ferramenta de escrita nem é registrada. */
  permissions?: ReadonlySet<string>;
  /** A pessoa tem conexão SIASB (qualquer estado), decidido por requisição. Liga as ferramentas `clinica_*`. */
  siasb?: boolean;
  /** `clientInfo.name` do `initialize` deste token (guardado entre as requisições); ausente = cliente desconhecido. */
  clientName?: string;
}

/** Autenticação do /mcp: os mesmos autenticadores do REST (chave de API `plt_` e token OAuth do serviço). */
export interface McpAuth {
  /** Recebe o valor do header Authorization; devolve o principal ou null se ausente/inválido (-> 401). */
  authenticate(authorizationHeader: string | undefined): Promise<McpPrincipal | null>;
}

/** Fonte + conta. Sem `conta`, vale a única conta conectada naquela fonte. */
export interface Alvo {
  fonte?: Fonte;
  conta?: string;
}

/** Filtros da consulta de turmas ofertadas (SIGAA). Todos opcionais. */
export interface ConsultarTurmasInput extends FiltroTurmas {
  conta?: string;
  /** Várias disciplinas (códigos) numa chamada só: uma busca por disciplina na MESMA navegação do SIGAA (2 + N requisições). */
  disciplinas?: string[];
}

/** As turmas escolhidas (`turmaId` de `consultar_turmas` ou `opcoes_de_matricula`); o semestre é o da matrícula e o curso é o da pessoa. */
export interface MontarGradeInput {
  conta?: string;
  /** Cada turma com o código da disciplina: a leitura ao vivo confere no SIGAA, por esse código, que a turma existe. Preferível a `turmaIds`. */
  turmas?: { disciplina: string; turma?: string; turmaId?: string }[];
  /** Só os ids (sem o código da disciplina, a conferência é mais fraca). */
  turmaIds?: string[];
  /** Matérias que a pessoa cursa agora e que devem valer como aprovadas (simulação). */
  assumirAprovadas?: string[];
}

/** Sem filtros: o semestre é o da matrícula e o curso é o da pessoa. */
export interface OpcoesDeMatriculaInput {
  conta?: string;
  /** Só esta natureza (os outros grupos vêm vazios). */
  natureza?: 'obrigatoria' | 'optativa' | 'complementar' | 'livre';
  /** Matérias que a pessoa cursa agora e que devem valer como aprovadas (simulação). */
  assumirAprovadas?: string[];
}

export interface SalvarGradeInput {
  conta?: string;
  /** Cada turma com o código da disciplina (conferido no SIGAA ao vivo). Preferível a `turmaIds`. */
  turmas?: { disciplina: string; turma?: string; turmaId?: string }[];
  turmaIds?: string[];
  /** Texto curto (até 40 caracteres) que identifica a grade ("Manhãs livres"). */
  descricao: string;
  /** Mesma simulação de `montar_grade`: a grade pode depender de aprovação em matéria em curso. */
  assumirAprovadas?: string[];
  /** A, B ou C. Sem ela, a menor letra livre; com ela, sobrescreve. */
  letra?: string;
}

/** Disciplina pelo CÓDIGO. A janela é fixa: os 4 últimos semestres, até o seguinte ao atual. */
export interface HistoricoOfertasInput {
  conta?: string;
  disciplina: string;
}

/** `turmaId` vem de `consultar_turmas`. */
export interface VerTurmaInput {
  conta?: string;
  turmaId: string;
}

export interface ListarCursosInput extends Alvo {
  todas?: boolean;
}

export type PrazosInput = Alvo;

export interface VerCursoInput extends Alvo {
  cursoId: string;
}

export interface VerForumInput extends Alvo {
  forumId: string;
}

/** Um tópico de fórum: todas as mensagens, com as respostas. */
export interface VerTopicoInput extends Alvo {
  discussaoId: string;
}

/** Os alunos de uma matéria (o `id` de `listar_cursos`). */
export interface ListarAlunosInput extends Alvo {
  cursoId: string;
}

export interface VerAvisoInput extends Alvo {
  avisoId: string;
}

/** Publicação no fórum do Moodle: `forumId` (nova discussão) ou `postId` (resposta), e sempre `titulo` e `mensagem`. */
export interface PostarForumInput {
  conta?: string;
  forumId?: string;
  postId?: string;
  titulo: string;
  mensagem: string;
}

export interface BaixarAnexoInput extends Alvo {
  /** Um anexo... */
  ref?: string;
  nome?: string;
  /** ...ou vários da mesma conta (no Classroom, liberados de uma vez no seletor do Google). */
  anexos?: { ref: string; nome?: string }[];
}

/** Uma tarefa do Moodle: o `cursoId` de `listar_cursos` e, como `tarefaId`, o `id` da atividade em `ver_curso` (o cmid do Moodle). */
export interface PrepararEnvioInput {
  conta?: string;
  cursoId: string;
  tarefaId: string;
}

/** Uma tarefa do Moodle, só para ler (entrega, nota, feedback): mesmos ids de `PrepararEnvioInput`. */
export type VerTarefaInput = PrepararEnvioInput;

/**
 * Entrega de tarefa em duas chamadas: sem `confirmacaoId` só devolve o resumo (não grava); com ele, grava.
 * Arquivos pelo link de upload (`uploadId`) ou pequenos em base64 (`arquivos`).
 */
export interface EnvioTarefaInput extends PrepararEnvioInput {
  texto?: string;
  uploadId?: string;
  arquivos?: { nome: string; conteudoBase64: string }[];
  confirmacaoId?: string;
}

export interface BuscarEmailsInput {
  consulta?: string;
  remetente?: string;
  desde?: string;
  ate?: string;
  limite?: number;
}

export interface VerEmailInput {
  threadId: string;
}

/** Envio de e-mail em duas etapas: sem `confirmado` devolve o resumo; com `confirmado: true` e o `resumoId`, envia. */
export interface EnviarEmailInput {
  para: string[];
  assunto: string;
  mensagem: string;
  cc?: string[];
  /** `threadId` da conversa a responder (o assunto final é derivado dela). */
  responderA?: string;
  confirmado?: boolean;
  resumoId?: string;
}

export interface McpUseCases {
  /** Contas conectadas por fonte. Não chama fonte nenhuma. */
  listarContas(p: McpPrincipal): Promise<unknown>;
  listarCursos(p: McpPrincipal, input: ListarCursosInput): Promise<unknown>;
  prazos(p: McpPrincipal, input: PrazosInput): Promise<unknown>;
  verCurso(p: McpPrincipal, input: VerCursoInput): Promise<unknown>;
  verForum(p: McpPrincipal, input: VerForumInput): Promise<unknown>;
  /** Todas as mensagens de um tópico, com as respostas (`respostaA` liga cada uma à sua origem). */
  verTopico(p: McpPrincipal, input: VerTopicoInput): Promise<unknown>;
  /** Nomes dos alunos de uma matéria (só o nome; sem contato). */
  listarAlunos(p: McpPrincipal, input: ListarAlunosInput): Promise<unknown>;
  /** Estado da entrega, nota e feedback do professor de UMA tarefa do Moodle. Só lê (sem permissão de escrita). */
  verTarefa(p: McpPrincipal, input: VerTarefaInput): Promise<unknown>;
  /** Turmas ofertadas do SIGAA (horário, vagas, situação). Só leitura. */
  consultarTurmas(p: McpPrincipal, input: ConsultarTurmasInput): Promise<unknown>;
  /** A grade das turmas escolhidas: choques, semana e o que ainda cabe. Só leitura. */
  montarGrade(p: McpPrincipal, input: MontarGradeInput): Promise<unknown>;
  /** Salva a grade (até 3 por pessoa, A, B, C) e devolve o link de 48 h para ver. Grava só no banco da casa, nunca na fonte. */
  salvarGrade(p: McpPrincipal, input: SalvarGradeInput): Promise<unknown>;
  /** As grades salvas da pessoa e um link novo de 48 h. Não consulta fonte nenhuma. */
  minhasGrades(p: McpPrincipal): Promise<unknown>;
  /** As turmas do semestre da matrícula que a pessoa pode cursar, por natureza. Só leitura. */
  opcoesDeMatricula(p: McpPrincipal, input: OpcoesDeMatriculaInput): Promise<unknown>;
  /** Em quais semestres uma disciplina foi ofertada, em qualquer curso. Só leitura. */
  historicoOfertas(p: McpPrincipal, input: HistoricoOfertasInput): Promise<unknown>;
  /** Painel de uma turma ofertada (capacidade, vagas reservadas por curso). Só leitura. */
  verTurma(p: McpPrincipal, input: VerTurmaInput): Promise<unknown>;
  /** Texto completo de um aviso (hoje só SIGAA). */
  verAviso(p: McpPrincipal, input: VerAvisoInput): Promise<unknown>;
  /** Devolve um link temporário (uso único) para baixar o anexo na máquina de quem chama. */
  baixarAnexo(p: McpPrincipal, input: BaixarAnexoInput): Promise<unknown>;
  /** Busca e-mails no Gmail da pessoa, ao vivo (só com a permissão `gmail.read`). Conteúdo de terceiros. */
  buscarEmails(p: McpPrincipal, input: BuscarEmailsInput): Promise<unknown>;
  /** Lê uma conversa do Gmail ao vivo (só com a permissão `gmail.read`). Conteúdo de terceiros. */
  verEmail(p: McpPrincipal, input: VerEmailInput): Promise<unknown>;
  /** Envia e-mail pelo Gmail da pessoa, em duas etapas (só com a permissão `gmail.send`). */
  enviarEmail(p: McpPrincipal, input: EnviarEmailInput): Promise<unknown>;
  /** Publica no fórum do Moodle (escrita; só existe no MCP com a permissão `moodle.forum_write`). */
  postarForum(p: McpPrincipal, input: PostarForumInput): Promise<unknown>;
  /** O que a tarefa pede e, se aceita arquivo, o link de upload de uso único. Não grava (permissão `moodle.assignment_write`). */
  prepararEnvioTarefa(p: McpPrincipal, input: PrepararEnvioInput): Promise<unknown>;
  /** Salva como rascunho (só em tarefa com o botão de enviar), em duas chamadas (`confirmacaoId`). */
  salvarRascunhoTarefa(p: McpPrincipal, input: EnvioTarefaInput): Promise<unknown>;
  /** Entrega ao professor, em duas chamadas (`confirmacaoId`). */
  enviarTarefa(p: McpPrincipal, input: EnvioTarefaInput): Promise<unknown>;
}
