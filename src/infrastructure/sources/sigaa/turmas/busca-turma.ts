import * as cheerio from 'cheerio';
import type {
  ComponenteOfertado,
  FiltroTurmas,
  TurmaOfertada,
  TurmasOfertadas,
} from '../../../../application/ports/offered-classes';
import { blockTimes, parseSchedule } from '../../../../domain/academic/class-schedule';

/** Teto de turmas devolvidas por consulta: acima disso a lista é cortada e `truncado` vira `true`. */
export const MAX_TURMAS = 200;

const MENU_ACTION = /'Consultar Turma',\s*'([^']+)'/;
const SITUACOES: Record<NonNullable<FiltroTurmas['situacao']>, string> = { aberta: '1', a_definir_docente: '2', consolidada: '3' };

const TIPOS: Record<NonNullable<FiltroTurmas['tipo']>, string> = { regular: '1', ferias: '2', ensino_individual: '3' };

export interface Opcao {
  id: string;
  nome: string;
}

export interface FormularioBusca {
  action: string;
  /** Todos os campos que um navegador enviaria sem mexer em nada (hidden, texto, select, checkbox marcado). */
  campos: Record<string, string>;
  cursos: Opcao[];
  unidades: Opcao[];
}

/**
 * Campos do postback do menu "Consultar Turma" do portal do discente. O trecho gerado do `jscook_action`
 * (`form_menu_discente_j_id_jsp_…_menu`) muda por versão do portal: é lido do HTML, nunca fixo.
 */
export function parseMenuConsultarTurma(portalHtml: string): Record<string, string> {
  const action = MENU_ACTION.exec(portalHtml)?.[1];
  if (!action) throw new Error('menu "Consultar Turma" não encontrado no portal do discente');
  const $ = cheerio.load(portalHtml);
  const campos: Record<string, string> = {};
  // O form do menu não tem `id`: o portal real o chama de `menu:form_menu_discente` (só `name`). O que o identifica é o campo `jscook_action`.
  const form = $('input[name="jscook_action"]').first().closest('form');
  if (form.length === 0) throw new Error('formulário do menu (jscook_action) não encontrado no portal do discente');
  form.find('input[type="hidden"]').each((_, el) => {
    const name = $(el).attr('name');
    if (name && name !== 'javax.faces.ViewState') campos[name] = $(el).attr('value') ?? '';
  });
  campos['jscook_action'] = action;
  return campos;
}

/** O formulário de busca: a ação do POST, os campos como um navegador os enviaria e as listas de curso e unidade. */
export function parseFormularioBusca(html: string): FormularioBusca {
  const $ = cheerio.load(html);
  const form = $('form#form').first();
  const action = form.attr('action');
  if (!action || form.find('[name="form:buttonBuscar"]').length === 0) {
    throw new Error('formulário de busca de turmas do SIGAA sem ação ou botão Buscar (mudou o portal?)');
  }

  const campos: Record<string, string> = {};
  form.find('input').each((_, el) => {
    const $el = $(el);
    const name = $el.attr('name');
    const type = ($el.attr('type') ?? 'text').toLowerCase();
    if (!name || name === 'javax.faces.ViewState' || type === 'submit' || type === 'button') return;
    if (type === 'checkbox' || type === 'radio') {
      if ($el.attr('checked') !== undefined) campos[name] = $el.attr('value') ?? 'on';
      return;
    }
    campos[name] = $el.attr('value') ?? '';
  });
  form.find('select').each((_, el) => {
    const name = $(el).attr('name');
    if (!name) return;
    const options = $(el).find('option');
    campos[name] = (options.filter('[selected]').first().attr('value') ?? options.first().attr('value')) || '0';
  });

  const opcoes = (select: string): Opcao[] =>
    form
      .find(`select[name="${select}"] option`)
      .map((_, o) => ({ id: $(o).attr('value') ?? '', nome: $(o).text().replace(/\s+/g, ' ').trim() }))
      .get()
      .filter((o) => o.id !== '' && o.id !== '0');

  return { action, campos, cursos: opcoes('form:selectCurso'), unidades: opcoes('form:selectUnidade') };
}

const normalizar = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

export class OpcaoInvalidaError extends Error {}

/** Acha a opção pelo nome: igual (sem acento nem caixa) ganha; senão, a única que contém o texto; senão erro com candidatos. */
export function resolverOpcao(rotulo: string, opcoes: Opcao[], consulta: string): Opcao {
  const q = normalizar(consulta);
  const exata = opcoes.filter((o) => normalizar(o.nome) === q);
  if (exata.length === 1) return exata[0];
  const parecidas = opcoes.filter((o) => normalizar(o.nome).includes(q));
  if (parecidas.length === 1) return parecidas[0];
  if (parecidas.length === 0) throw new OpcaoInvalidaError(`${rotulo} "${consulta}" não encontrado na lista do SIGAA.`);
  const lista = parecidas.slice(0, 8).map((o) => o.nome).join('; ');
  throw new OpcaoInvalidaError(`${rotulo} "${consulta}" é ambíguo (${parecidas.length} opções): ${lista}. Use um nome mais completo.`);
}

/** O curso da pessoa como o portal o mostra na home ("Curso: ENGENHARIA DA COMPUTAÇÃO/EPOLI - SALVADOR - BACHARELADO - N"). */
export function parseCursoDoPortal(portalHtml: string): string | null {
  const $ = cheerio.load(portalHtml);
  let curso: string | null = null;
  $('td').each((_, td) => {
    if (curso || texto($(td).text()) !== 'Curso:') return;
    const valor = texto($(td).next('td').text());
    if (valor) curso = valor;
  });
  return curso;
}

/**
 * Acha na lista do formulário o curso da pessoa: a opção cujo nome é o início do texto do portal (o portal acrescenta o turno
 * no fim: "... - BACHARELADO - N"). Vale a mais longa; empate ou nenhuma vira erro (nunca se busca sem o curso).
 */
export function resolverCursoDaPessoa(cursos: Opcao[], cursoDoPortal: string): Opcao {
  const alvo = normalizar(cursoDoPortal);
  const candidatas = cursos.filter((o) => alvo === normalizar(o.nome) || alvo.startsWith(`${normalizar(o.nome)} - `));
  const maior = Math.max(0, ...candidatas.map((o) => o.nome.length));
  const melhores = candidatas.filter((o) => o.nome.length === maior);
  if (melhores.length !== 1) throw new OpcaoInvalidaError('Não consegui identificar o seu curso na lista de turmas do SIGAA.');
  return melhores[0];
}

/** Campos do POST de busca: os do navegador sem mexer em nada, o curso da pessoa e cada filtro com a caixa que o liga. */
export function montarBusca(form: FormularioBusca, filtro: FiltroTurmas, cursoPadrao: string): Record<string, string> {
  const campos = { ...form.campos };
  // A página de resultado devolve o formulário com os filtros da busca anterior ainda marcados: parte-se sempre de todos desligados.
  for (const nome of Object.keys(campos)) if (nome.startsWith('form:check')) delete campos[nome];
  const ligar = (check: string) => {
    campos[`form:${check}`] = 'on';
  };

  ligar('checkNivel');
  campos['form:selectNivelTurma'] = 'G';

  if (filtro.periodo) {
    const m = /^(\d{4})\.([1-4])$/.exec(filtro.periodo.trim());
    if (!m) throw new OpcaoInvalidaError(`Período "${filtro.periodo}" inválido: use o formato 2027.1.`);
    campos['form:inputAno'] = m[1];
    campos['form:inputPeriodo'] = m[2];
  }
  ligar('checkAnoPeriodo');

  // O curso é o da pessoa, salvo quando ela pede outro (nome ou parte, como a unidade).
  const cursoId = filtro.curso ? resolverOpcao('Curso', form.cursos, filtro.curso).id : cursoPadrao;
  ligar('checkCurso');
  campos['form:selectCurso'] = cursoId;
  if (filtro.unidade) {
    ligar('checkUnidade');
    campos['form:selectUnidade'] = resolverOpcao('Unidade', form.unidades, filtro.unidade).id;
  }
  if (filtro.disciplina) {
    const d = filtro.disciplina.trim();
    if (/^[A-Za-z]{3,5}\d{2,4}$/.test(d)) {
      ligar('checkCodigo');
      campos['form:inputCodDisciplina'] = d.toUpperCase();
    } else {
      ligar('checkDisciplina');
      campos['form:inputNomeDisciplina'] = d;
    }
  }
  if (filtro.docente) {
    ligar('checkDocente');
    campos['form:inputNomeDocente'] = filtro.docente.trim();
  }
  if (filtro.horario) {
    ligar('checkHorario');
    campos['form:inputHorario'] = filtro.horario.trim().toUpperCase();
  }
  if (filtro.situacao) {
    ligar('checkSituacao');
    campos['form:selectSituacaoTurma'] = SITUACOES[filtro.situacao];
  }

  if (filtro.local) {
    ligar('checkLocal');
    campos['form:inputLocal'] = filtro.local.trim();
  }
  if (filtro.tipo) {
    ligar('checkTipo');
    campos['form:selectTipoTurma'] = TIPOS[filtro.tipo];
  }

  campos['form:buttonBuscar'] = 'Buscar';
  return campos;
}

const texto = (s: string): string => s.replace(/\s+/g, ' ').trim();

export function parseDocentes(celula: string): TurmaOfertada['docentes'] {
  const t = texto(celula);
  if (!t || /^a definir$/i.test(t)) return [];
  return t
    .split(/\)\s*,\s*/)
    .map((parte) => {
      const p = parte.endsWith(')') ? parte : `${parte})`;
      const m = /^(.*?)\s*\((\d+)h\)$/.exec(p);
      return m ? { nome: m[1].trim(), horas: Number(m[2]) } : { nome: texto(parte.replace(/\)$/, '')), horas: null };
    })
    .filter((d) => d.nome !== '');
}

export function parseHorario(celula: string): TurmaOfertada['horario'] {
  const t = texto(celula);
  if (!t) return null;
  const parsed = parseSchedule(t);
  if (!parsed) return null;
  const blocos = parsed.blocks.flatMap((b) =>
    b.weekdays.flatMap((dia) => blockTimes(b).map((h) => ({ dia, inicio: h.start, fim: h.end }))),
  );
  return {
    codigo: t.replace(/\s*\(.*$/, ''),
    periodoLetivo: parsed.period ? { inicio: parsed.period.start, fim: parsed.period.end } : null,
    blocos,
  };
}

/**
 * Lê `table#lista-turmas`: uma linha `tr.destaque` por componente ("CÓDIGO - NOME (GRADUAÇÃO)") seguida das suas turmas
 * (`tr.linhaPar|linhaImpar` de 10 células). Linhas fora desse formato são ignoradas; sem tabela, nada foi encontrado.
 */
export function parseTurmasOfertadas(html: string, max: number = MAX_TURMAS): TurmasOfertadas {
  const $ = cheerio.load(html);
  const tabela = $('table#lista-turmas');
  if (tabela.length === 0) return { total: 0, truncado: false, componentes: [] };

  const componentes: ComponenteOfertado[] = [];
  let atual: ComponenteOfertado | null = null;
  let total = 0;

  tabela.find('tr').each((_, row) => {
    const $row = $(row);
    if ($row.hasClass('destaque')) {
      const titulo = texto($row.find('td').first().clone().children('small').remove().end().text());
      const i = titulo.indexOf(' - ');
      atual = i > 0 ? { codigo: titulo.slice(0, i).trim(), nome: titulo.slice(i + 3).trim(), turmas: [] } : null;
      return;
    }
    const cells = $row.children('td');
    if (!atual || !(($row.hasClass('linhaPar') || $row.hasClass('linhaImpar')) && cells.length >= 9)) return;

    const link = $(cells[1]).find('a').first();
    const turmaId = /PainelTurma\.show\((\d+)\)/.exec(link.attr('onclick') ?? '')?.[1];
    const turma = /(\d+\w*)\s*$/.exec(texto(link.text()))?.[1];
    if (!turmaId || !turma) return;

    total += 1;
    if (total > max) return;
    const vagas = /(\d+)\s*\/\s*(\d+)/.exec(texto($(cells[8]).text()));
    if (!componentes.includes(atual)) componentes.push(atual);
    atual.turmas.push({
      turmaId,
      turma,
      periodo: texto($(cells[0]).text()),
      docentes: parseDocentes($(cells[2]).text()),
      tipo: texto($(cells[3]).text()),
      modalidade: texto($(cells[4]).text()),
      situacao: texto($(cells[5]).text()),
      horario: parseHorario($(cells[6]).text()),
      local: texto($(cells[7]).text()),
      vagas: vagas ? { matriculados: Number(vagas[1]), capacidade: Number(vagas[2]) } : null,
    });
  });

  return { total, truncado: total > max, componentes };
}
