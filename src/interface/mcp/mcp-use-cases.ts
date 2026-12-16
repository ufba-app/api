import { Injectable, Optional } from '@nestjs/common';
import { OpcoesDeMatriculaService } from '../../application/academic/enrollment-options';
import { MontarGradeService } from '../../application/academic/schedule-builder';
import { GradeInvalidaError, GradesSalvasService } from '../../application/academic/saved-grades.service';
import type { SavedGradeCourse } from '../../application/ports/saved-grades';
import { SemestreDaMatriculaService } from '../../application/calendar/enrollment-term';
import { ConsultaService, EntregaInvalidaError, FonteNaoConectadaError, type Quem } from '../../application/live/consulta.service';
import { DownloadLinks } from '../../application/live/download-links';
import { EntregaService } from '../../application/live/entrega.service';
import { GmailService } from '../../application/gmail/gmail.service';
import type { ArquivoParaEnvio } from '../../application/ports/live-source';
import type { TurmaOfertada, TurmasOfertadas } from '../../application/ports/offered-classes';
import { isWebChatClient } from '../../application/memory/connect-guide';
import type { Provider } from '../../application/ports/source-gateway';
import type {
  BaixarAnexoInput,
  BuscarEmailsInput,
  EnviarEmailInput,
  VerEmailInput,
  EnvioTarefaInput,
  ConsultarTurmasInput,
  Fonte,
  HistoricoOfertasInput,
  ListarCursosInput,
  McpPrincipal,
  McpUseCases,
  MontarGradeInput,
  OpcoesDeMatriculaInput,
  PostarForumInput,
  PrazosInput,
  SalvarGradeInput,
  PrepararEnvioInput,
  VerTarefaInput,
  ListarAlunosInput,
  VerAvisoInput,
  VerTopicoInput,
  VerCursoInput,
  VerForumInput,
  VerTurmaInput,
} from './mcp-ports';

const PROVIDERS: Record<Fonte, Provider> = { moodle: 'MOODLE', classroom: 'CLASSROOM', sigaa: 'SIGAA' };
const FONTES: Partial<Record<Provider, Fonte>> = { MOODLE: 'moodle', CLASSROOM: 'classroom', SIGAA: 'sigaa' };

const provider = (f?: Fonte): Provider => PROVIDERS[f ?? 'moodle'];

const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

/**
 * Nome de pessoa para exibir: a fonte pode mandar em maiúsculas (SIGAA) ou sem padrão (Moodle, Classroom). Cada palavra começa
 * com maiúscula, exceto as partículas (de, da, do...) no meio do nome. Só mexe na caixa: não tira acento nem palavra.
 */
export function normalizarNome(nome: string): string {
  return nome
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('pt-BR')
    .split(' ')
    .map((p, i) => (i > 0 && PARTICULAS.has(p) ? p : p.charAt(0).toLocaleUpperCase('pt-BR') + p.slice(1)))
    .join(' ');
}

/** Junta os resultados de várias buscas numa resposta só: sem turma repetida, `total` pelo que sobrou, `truncado` se alguma cortou. */
function juntarBuscas(buscas: TurmasOfertadas[]): TurmasOfertadas {
  const componentes = new Map<string, { codigo: string; nome: string; turmas: TurmaOfertada[] }>();
  const vistas = new Set<string>();
  for (const b of buscas) {
    for (const c of b.componentes) {
      const atual = componentes.get(c.codigo) ?? { codigo: c.codigo, nome: c.nome, turmas: [] };
      for (const t of c.turmas) {
        if (vistas.has(t.turmaId)) continue;
        vistas.add(t.turmaId);
        atual.turmas.push(t);
      }
      componentes.set(c.codigo, atual);
    }
  }
  return { total: vistas.size, truncado: buscas.some((b) => b.truncado), componentes: [...componentes.values()].filter((c) => c.turmas.length > 0) };
}

/** `turmas` (com o código da disciplina) e `turmaIds` (só ids) viram a lista de ids e o mapa id -> código. */
function turmasDaEntrada(i: { turmas?: { disciplina: string; turma?: string; turmaId?: string }[]; turmaIds?: string[] }): {
  ids: string[];
  disciplinas: Map<string, string>;
  porNumero: { disciplina: string; turma: string }[];
} {
  const turmas = i.turmas ?? [];
  for (const t of turmas) if (!t.turmaId && !t.turma) throw new Error(`A turma de ${t.disciplina} precisa de \`turma\` (o número, ex.: "01") ou \`turmaId\`.`);
  const disciplinas = new Map(turmas.flatMap((t) => (t.turmaId ? [[t.turmaId, t.disciplina] as const] : [])));
  const ids = [...new Set([...turmas.flatMap((t) => (t.turmaId ? [t.turmaId] : [])), ...(i.turmaIds ?? [])])];
  const porNumero = turmas.flatMap((t) => (!t.turmaId && t.turma ? [{ disciplina: t.disciplina, turma: t.turma }] : []));
  if (ids.length + porNumero.length === 0) throw new Error('Informe `turmas` (disciplina e número da turma) ou `turmaIds`.');
  return { ids, disciplinas, porNumero };
}

const DIAS: Record<number, string> = { 1: 'domingo', 2: 'segunda', 3: 'terça', 4: 'quarta', 5: 'quinta', 6: 'sexta', 7: 'sábado' };
const NATUREZA_SALVA = { obrigatoria: 'Obrigatória', optativa: 'Optativa', complementar: 'Complementar', livre: 'Livre' } as const;
const INSTRUCAO_LINK_GRADE =
  'Entregue o `link.url` à pessoa para ver as grades (calendário e imagem); ele abre sem login, só lê e vale até `link.validUntil`. ' +
  'As grades vencem na data de `expiresAt`; depois disso a letra fica livre.';

/** Acessos de um link de leitura no chat web: a ferramenta de URL pode repetir a requisição. */
export const WEB_USOS = 3;
export const COMO_LER_WEB =
  'Abra o `link` com a sua ferramenta de leitura de URL (web fetch) para ler o arquivo: não precisa baixar nem rodar comando. ' +
  `O link vale 10 minutos e ${WEB_USOS} acessos, só para este arquivo. Se não conseguir abrir, diga isso à pessoa em vez de tentar o link do Drive ou do AVA.`;

/** Quem consulta: o usuário e, em token OAuth, o cliente com a chave K (o SIGAA só abre com ela). */
const quem = (p: McpPrincipal): Quem => (p.cliente ? { userId: p.userId, cliente: p.cliente } : { userId: p.userId });

/** URL pública do serviço, para os links temporários (download e upload). */
const baseUrl = (p: McpPrincipal): string => (p.baseUrl ?? process.env.PUBLIC_URL ?? 'http://localhost:3000').replace(/\/+$/, '');

const BASE64 = /^(?:[A-Za-z0-9+/]+|[A-Za-z0-9_-]+)={0,2}$/;

/**
 * Arquivos em base64 viram bytes. Só confere o formato: tamanho e regras da tarefa são do `EntregaService` (na prática o parser JSON do /mcp, 100 kb por corpo, corta antes: prometemos ~64 KB).
 * A mensagem cita só a posição do arquivo, nunca o conteúdo.
 */
function decodificar(arquivos: { nome: string; conteudoBase64: string }[]): ArquivoParaEnvio[] {
  return arquivos.map((a, n) => {
    const s = a.conteudoBase64.replace(/\s+/g, '');
    if (!BASE64.test(s) || s.length % 4 === 1 || (s.includes('=') && s.length % 4 !== 0)) {
      throw new EntregaInvalidaError(`Conteúdo base64 inválido no arquivo ${n + 1} de \`arquivos\`.`);
    }
    return { nome: a.nome, bytes: new Uint8Array(Buffer.from(s, 'base64')) };
  });
}

const INSTRUCAO_CONFIRMAR =
  'Nada foi gravado ainda. Mostre este resumo à pessoa (tarefa, arquivos, texto e `efeito`) e pergunte se confirma. ' +
  'Só depois de um "sim" claro dela, repita a mesma ferramenta com este `confirmacaoId` (vale uma vez, até `expiraEm`).';

const INSTRUCAO_RESUMO_EMAIL =
  'NADA foi enviado ainda. Mostre à pessoa o e-mail INTEIRO: remetente (`de`), todos os destinatários (`para` e `cc`), o assunto e o texto completo. ' +
  'Destaque os `externos` (destinatários fora de @ufba.br). Só depois do "sim" explícito dela, chame esta ferramenta de novo com ' +
  '`confirmado: true` e o MESMO `resumoId` (o resumo vale uma vez e por 10 minutos). Para mudar qualquer coisa, peça um novo resumo, sem `confirmado`.';

/** Adapta o `ConsultaService` (leitura ao vivo) e o `EntregaService` às ferramentas MCP. Sem regra de negócio. */
@Injectable()
export class McpUseCasesImpl implements McpUseCases {
  constructor(
    private readonly consulta: ConsultaService,
    private readonly downloads: DownloadLinks,
    private readonly entrega: EntregaService,
    /** Ausente quando o servidor não tem credenciais Google: as ferramentas de e-mail respondem mensagem fixa. */
    @Optional() private readonly gmail?: GmailService,
    /** Em que semestre a matrícula olha (calendário acadêmico). Ausente: o leitor usa a regra de reserva. */
    @Optional() private readonly semestre?: SemestreDaMatriculaService,
    @Optional() private readonly opcoes?: OpcoesDeMatriculaService,
    @Optional() private readonly grade?: MontarGradeService,
    @Optional() private readonly grades?: GradesSalvasService,
  ) {}

  async buscarEmails(p: McpPrincipal, i: BuscarEmailsInput) {
    const emails = await this.gmailService().search(quem(p), {
      consulta: i.consulta,
      remetente: i.remetente,
      desde: i.desde,
      ate: i.ate,
      limite: i.limite,
    });
    return {
      emails: emails.map((m) => ({ threadId: m.threadId, de: m.from, assunto: m.subject, data: m.date, trecho: m.snippet })),
      conteudoNaoConfiavel: true,
    };
  }

  async verEmail(p: McpPrincipal, i: VerEmailInput) {
    const t = await this.gmailService().thread(quem(p), i.threadId);
    return {
      threadId: t.threadId,
      conteudoNaoConfiavel: t.untrusted,
      mensagens: t.messages.map((m) => ({
        de: m.from,
        para: m.to,
        cc: m.cc,
        data: m.date,
        assunto: m.subject,
        corpo: m.body,
        anexos: m.attachments.map((a) => ({ nome: a.name, mimeType: a.mimeType, tamanhoBytes: a.sizeBytes })),
      })),
    };
  }

  async enviarEmail(p: McpPrincipal, i: EnviarEmailInput) {
    const gmail = this.gmailService();
    const mail = {
      to: i.para,
      cc: i.cc ?? [],
      subject: i.assunto,
      text: i.mensagem,
      ...(i.responderA ? { replyTo: { threadId: i.responderA } } : {}),
    };
    if (i.confirmado === true) {
      if (!i.resumoId) throw new Error('Para enviar, peça primeiro o resumo (chame sem `confirmado`), mostre-o à pessoa e repita com o `resumoId` recebido. Nada foi enviado.');
      const r = await gmail.enviar(quem(p), mail, i.resumoId);
      return { status: 'feito' as const, messageId: r.messageId, threadId: r.threadId };
    }
    const r = await gmail.prepararEnvio(quem(p), mail);
    return {
      status: 'resumo' as const,
      de: r.de,
      para: r.para,
      cc: r.cc,
      assunto: r.assunto,
      mensagem: r.mensagem,
      externos: r.externos,
      ehResposta: r.resposta,
      resumoId: r.resumoId,
      instrucao: INSTRUCAO_RESUMO_EMAIL,
    };
  }

  private gmailService(): GmailService {
    if (!this.gmail) throw new FonteNaoConectadaError('Gmail não está disponível neste servidor');
    return this.gmail;
  }

  async prepararEnvioTarefa(p: McpPrincipal, i: PrepararEnvioInput) {
    const preparo = await this.entrega.preparar(quem(p), { conta: i.conta, cursoId: i.cursoId, tarefaId: i.tarefaId });
    const { requisitos: r, uploadId, expiraEm, limitesArquivos: l } = preparo;
    const salvarJaEntrega = !r.exigeBotaoEnviar;
    const link = uploadId !== undefined ? `${baseUrl(p)}/upload/${uploadId}` : undefined;
    return {
      // O id público (cmid de `ver_curso`), o mesmo que o agente manda; o id interno do Moodle fica só no servidor.
      tarefaId: r.cmid,
      tarefa: r.titulo,
      podeEntregar: preparo.podeEntregar,
      ...(preparo.motivo !== undefined ? { motivo: preparo.motivo } : {}),
      aceita: { arquivos: r.aceitaArquivo, texto: r.aceitaTexto },
      ...(l ? { limitesArquivos: { ...l, extensoes: l.extensoes.length > 0 ? l.extensoes : 'qualquer' } } : {}),
      ...(r.abreEm ? { abreEm: r.abreEm } : {}),
      ...(r.prazo ? { prazo: r.prazo } : {}),
      atrasada: preparo.atrasada,
      fechada: preparo.fechada,
      ...(r.limite ? { limite: r.limite } : {}),
      estado: r.estado,
      podeEditar: r.podeEditar,
      arquivosAtuais: r.arquivosAtuais,
      emGrupo: r.emGrupo,
      exigeDeclaracao: r.exigeDeclaracao,
      salvarJaEntrega,
      comoFunciona: salvarJaEntrega
        ? 'Esta tarefa não tem o botão de enviar: salvar já entrega ao professor. Use enviar_tarefa (não existe rascunho aqui).'
        : 'Esta tarefa tem o botão de enviar: salvar_rascunho_tarefa só salva (o professor não recebe); enviar_tarefa entrega.',
      ...(link !== undefined
        ? {
            uploadId,
            linkUpload: link,
            expiraEm,
            comoEnviar:
              `Um único POST com TODOS os arquivos (o link vale uma vez, até expiraEm): curl -fS -F "file=@<caminho>" "${link}" ` +
              '(para vários arquivos, repita -F "file=@<outro>" no mesmo comando). Arquivos enviados substituem os atuais da entrega. ' +
              `Depois chame enviar_tarefa (ou salvar_rascunho_tarefa) com uploadId: "${uploadId}".`,
          }
        : {}),
    };
  }

  salvarRascunhoTarefa(p: McpPrincipal, i: EnvioTarefaInput) {
    return this.entregar(p, 'rascunho', i);
  }

  enviarTarefa(p: McpPrincipal, i: EnvioTarefaInput) {
    return this.entregar(p, 'enviar', i);
  }

  /** Sem `confirmacaoId`: só o resumo (não grava). Com ele: grava. */
  private async entregar(p: McpPrincipal, acao: 'rascunho' | 'enviar', i: EnvioTarefaInput) {
    if (i.confirmacaoId !== undefined) {
      // A confirmação grava o que o resumo mostrou; conteúdo novo junto seria ignorado sem aviso.
      if ((i.texto !== undefined && i.texto.trim() !== '') || i.uploadId !== undefined || (i.arquivos?.length ?? 0) > 0) {
        throw new EntregaInvalidaError('Com `confirmacaoId` não mande conteúdo: para mudar algo, peça um novo resumo sem `confirmacaoId`.');
      }
      const feita = await this.entrega.confirmar(quem(p), acao, i.confirmacaoId, {
        ...(i.conta !== undefined ? { conta: i.conta } : {}),
        cursoId: i.cursoId,
        tarefaId: i.tarefaId,
      });
      // Gravou, mas o estado não pôde ser lido: nem "enviado" nem falha; o aviso manda conferir no AVA e `motivoLeitura` (se veio) diz o código.
      if (feita.estado === 'desconhecido') return { gravado: true, ...feita };
      return acao === 'enviar' ? { enviado: feita.entregue, ...feita } : { salvo: true, ...feita };
    }
    const arquivos = i.arquivos?.length ? decodificar(i.arquivos) : undefined;
    const resumo = await this.entrega.solicitar(quem(p), acao, {
      ...(i.conta !== undefined ? { conta: i.conta } : {}),
      cursoId: i.cursoId,
      tarefaId: i.tarefaId,
      ...(i.texto !== undefined ? { texto: i.texto } : {}),
      ...(i.uploadId !== undefined ? { uploadId: i.uploadId } : {}),
      ...(arquivos ? { arquivos } : {}),
    });
    return { confirmacaoPendente: true, ...resumo, instrucao: INSTRUCAO_CONFIRMAR };
  }

  async listarContas(p: McpPrincipal) {
    const contas = await this.consulta.contas(quem(p));
    return {
      contas: contas.flatMap((c) => {
        const fonte = FONTES[c.provider];
        return fonte ? [{ fonte, conta: c.conta, ...(c.status !== 'OK' ? { status: 'reconectar' } : {}) }] : [];
      }),
    };
  }

  async listarCursos(p: McpPrincipal, i: ListarCursosInput) {
    return { cursos: await this.consulta.listarCursos(quem(p), provider(i.fonte), i.conta, { todas: i.todas }) };
  }

  async prazos(p: McpPrincipal, i: PrazosInput) {
    return { prazos: await this.consulta.prazos(quem(p), provider(i.fonte), i.conta) };
  }

  async verCurso(p: McpPrincipal, i: VerCursoInput) {
    return { cursoId: i.cursoId, atividades: await this.consulta.verCurso(quem(p), provider(i.fonte), i.conta, i.cursoId) };
  }

  async verForum(p: McpPrincipal, i: VerForumInput) {
    return { forumId: i.forumId, discussoes: await this.consulta.verForum(quem(p), provider(i.fonte), i.conta, i.forumId) };
  }

  async listarAlunos(p: McpPrincipal, i: ListarAlunosInput) {
    const participantes = await this.consulta.listarParticipantes(quem(p), provider(i.fonte), i.conta, i.cursoId);
    const alunos = participantes
      .filter((x) => x.papeis.includes('student'))
      .map((x) => normalizarNome(x.nome))
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
    return { cursoId: i.cursoId, total: alunos.length, alunos };
  }

  async verTarefa(p: McpPrincipal, i: VerTarefaInput) {
    return this.consulta.verTarefa(quem(p), i.conta, i.cursoId, i.tarefaId);
  }

  async verTopico(p: McpPrincipal, i: VerTopicoInput) {
    return { discussaoId: i.discussaoId, mensagens: await this.consulta.verTopico(quem(p), provider(i.fonte), i.conta, i.discussaoId) };
  }

  async consultarTurmas(p: McpPrincipal, i: ConsultarTurmasInput) {
    const { conta, disciplinas, ...filtro } = i;
    if (disciplinas && disciplinas.length > 0) {
      // Uma busca por disciplina, todas na mesma navegação (portal e menu uma vez). O filtro `disciplina` avulso, se veio, entra na lista.
      const codigos = [...new Set([...(filtro.disciplina ? [filtro.disciplina] : []), ...disciplinas].map((d) => d.trim()).filter((d) => d !== ''))];
      const buscas = await this.consulta.consultarTurmasEmLote(quem(p), conta, codigos.map((disciplina) => ({ ...filtro, disciplina })));
      return { turmas: juntarBuscas(buscas) };
    }
    return { turmas: await this.consulta.consultarTurmas(quem(p), conta, filtro) };
  }

  async montarGrade(p: McpPrincipal, i: MontarGradeInput) {
    if (!this.grade) throw new Error('A montagem de grade não está disponível neste servidor.');
    const { ids, disciplinas, porNumero } = turmasDaEntrada(i);
    return { grade: await this.grade.montar(quem(p), i.conta, ids, i.assumirAprovadas, disciplinas, porNumero) };
  }

  async salvarGrade(p: McpPrincipal, i: SalvarGradeInput) {
    if (!this.grade || !this.grades) throw new Error('As grades salvas não estão disponíveis neste servidor.');
    const entrada = turmasDaEntrada(i);
    const g = await this.grade.montar(quem(p), i.conta, entrada.ids, i.assumirAprovadas, entrada.disciplinas, entrada.porNumero);
    const recusa = (m: string) => new GradeInvalidaError('grade_invalida', m);
    if (!g.ofertaPublicada || !g.periodo) throw recusa('Ainda não há oferta de turmas publicada para o semestre da matrícula: não há o que salvar.');
    if (g.naoEncontradas.length) throw recusa(`Estas turmas não estão na oferta do semestre: ${g.naoEncontradas.join(', ')}. Confira os \`turmaId\` e tente de novo.`);
    if (g.turmas.length === 0) throw recusa('Nenhuma turma na grade.');
    const repetidas = [...new Set(g.turmas.map((t) => t.codigo).filter((c, n, todos) => todos.indexOf(c) !== n))];
    if (repetidas.length) throw recusa(`Mais de uma turma da mesma disciplina (${repetidas.join(', ')}): escolha uma só por disciplina.`);
    if (!g.semConflitos) {
      const lista = g.conflitos.map((c) => `${c.a.codigo} × ${c.b.codigo} (${DIAS[c.dia] ?? c.dia}, ${c.inicio}-${c.fim})`).join('; ');
      throw recusa(`A grade tem choque de horário e não foi salva: ${lista}. Troque uma das turmas e confirme de novo com a pessoa.`);
    }
    const courses: SavedGradeCourse[] = g.turmas.map((t) => ({
      code: t.codigo,
      name: t.nome,
      group: t.turma,
      schedule: t.horario ?? '',
      place: t.local,
      hours: t.carga ?? 0,
      nature: NATUREZA_SALVA[t.natureza],
      late: t.atrasada,
      blocks: t.blocos.map((b) => ({ weekday: b.dia, start: b.inicio, end: b.fim })),
    }));
    const { ultimaData } = (await this.semestre?.janela()) ?? { ultimaData: null };
    const salva = await this.grades.salvar(p.userId, { term: g.periodo, courses, description: i.descricao, letter: i.letra, ultimaDataDaJanela: ultimaData });
    const avisos = [...g.avisos, ...g.turmas.filter((t) => !t.horario).map((t) => `${t.codigo} está sem horário publicado: ela aparece na lista da página, mas não no calendário.`)];
    return { salva: true, ...salva, ...(avisos.length ? { avisos } : {}), instrucao: INSTRUCAO_LINK_GRADE };
  }

  async minhasGrades(p: McpPrincipal) {
    if (!this.grades) throw new Error('As grades salvas não estão disponíveis neste servidor.');
    return { ...(await this.grades.linkDasGrades(p.userId)), instrucao: INSTRUCAO_LINK_GRADE };
  }

  async opcoesDeMatricula(p: McpPrincipal, i: OpcoesDeMatriculaInput) {
    if (!this.opcoes) throw new Error('As opções de matrícula não estão disponíveis neste servidor.');
    return { opcoes: await this.opcoes.opcoes(quem(p), i.conta, i.natureza, i.assumirAprovadas) };
  }

  async historicoOfertas(p: McpPrincipal, i: HistoricoOfertasInput) {
    const ate = (await this.semestre?.resolver()) ?? undefined;
    return { historico: await this.consulta.historicoOfertas(quem(p), i.conta, { disciplina: i.disciplina, ate }) };
  }

  async verTurma(p: McpPrincipal, i: VerTurmaInput) {
    return { turma: await this.consulta.verTurma(quem(p), i.conta, i.turmaId) };
  }

  async verAviso(p: McpPrincipal, i: VerAvisoInput) {
    return { aviso: await this.consulta.verAviso(quem(p), provider(i.fonte), i.conta, i.avisoId) };
  }

  async postarForum(p: McpPrincipal, i: PostarForumInput) {
    const feita = await this.consulta.postarForum(quem(p), i.conta, { forumId: i.forumId, postId: i.postId, titulo: i.titulo, mensagem: i.mensagem });
    return { postado: true, ...feita };
  }

  async baixarAnexo(p: McpPrincipal, i: BaixarAnexoInput) {
    // Não toca a fonte aqui (só confere a conta no banco): o arquivo é buscado quando o link for usado.
    const fonte = provider(i.fonte);
    const anexos = i.anexos?.length ? i.anexos : i.ref ? [{ ref: i.ref, nome: i.nome }] : [];
    if (anexos.length === 0) throw new Error('Informe `ref` ou `anexos`');
    if (anexos.length > 20) throw new Error('No máximo 20 anexos por vez');
    const conta = (await this.consulta.conta(quem(p), fonte, i.conta)).accountKey;
    const base = baseUrl(p);
    // Chat web não tem terminal: recebe um link para a ferramenta de leitura de URL abrir (poucos usos, pouco tempo, `inline`).
    const web = isWebChatClient(p.clientName);

    // Arquivo do Drive que é vídeo ou passa do teto: não gera link, avisa na hora (nome, tipo, tamanho) com o link para abrir no navegador.
    const infos = await Promise.all(anexos.map((a) => (fonte === 'MOODLE' ? this.consulta.driveInfo(quem(p), i.conta, a.ref) : Promise.resolve(null))));
    const bloqueados = new Map(anexos.map((a, n) => [a.ref, infos[n]] as const).filter(([, info]) => info?.blocked));
    if (anexos.length === 1 && !i.anexos && bloqueados.size === 1) {
      const info = [...bloqueados.values()][0]!;
      return { aviso: info.message, abrirNoNavegador: info.viewUrl };
    }

    const arquivos = anexos.map((a) => {
      const bloqueado = bloqueados.get(a.ref);
      if (bloqueado) return { nome: a.nome ?? bloqueado.name, aviso: bloqueado.message, abrirNoNavegador: bloqueado.viewUrl };
      const { id, expiresAt } = this.downloads.criar({ userId: p.userId, provider: fonte, conta, ref: a.ref, nome: a.nome, ...(web ? { usos: WEB_USOS, inline: true } : {}) });
      const arquivo = (a.nome ?? 'anexo').replace(/["\\/]/g, '_');
      if (web) {
        // Só ajuda a inferir o tipo pela extensão: letras, números, `.`, `_`, `-` e espaço; sem `..` nem ponto no começo.
        const nome = (a.nome ?? '').replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/\.{2,}/g, '.').replace(/^[. ]+/, '').trim().slice(0, 100);
        return { nome: a.nome, link: `${base}/download/${id}${nome ? `/${encodeURIComponent(nome)}` : ''}`, expiraEm: expiresAt };
      }
      const link = `${base}/download/${id}`;
      return { nome: a.nome, link, expiraEm: expiresAt, comoBaixar: `curl -fL -o "${arquivo}" "${link}"` };
    });

    if (web) {
      const comoLer = COMO_LER_WEB;
      return anexos.length === 1 && !i.anexos
        ? { link: arquivos[0].link, expiraEm: arquivos[0].expiraEm, usos: WEB_USOS, comoLer }
        : { usos: WEB_USOS, comoLer, arquivos };
    }
    return anexos.length === 1 && !i.anexos
      ? { link: arquivos[0].link, expiraEm: arquivos[0].expiraEm, usoUnico: true, comoBaixar: arquivos[0].comoBaixar }
      : { usoUnico: true, arquivos };
  }
}
