import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  OpcaoInvalidaError,
  montarBusca,
  parseCursoDoPortal,
  parseFormularioBusca,
  parseMenuConsultarTurma,
  parseTurmasOfertadas,
  resolverCursoDaPessoa,
  resolverOpcao,
} from './busca-turma';
import { parsePainelTurma } from './painel-turma';

// Trechos reais do SIGAA (portal do discente, formulário e resultado de "Consultar Turma"), sem dado de pessoa: docentes
// trocados por "DOCENTE FICTICIO n", jsessionid por FIXTURE. Na tabela de resultado, a última turma teve o horário esvaziado
// para cobrir a turma sem horário; o formulário e o menu foram reduzidos aos campos e opções usados nos testes.
const CURSO = '1876880';
const fixture = (name: string) => readFileSync(join(__dirname, '__fixtures__', name), 'utf-8');

describe('parseMenuConsultarTurma', () => {
  it('monta o postback do menu com o jscook_action lido do portal', () => {
    expect(parseMenuConsultarTurma(fixture('portal-menu.html'))).toEqual({
      'menu:form_menu_discente': 'menu:form_menu_discente',
      id: '1',
      jscook_action: 'menu_form_menu_discente_j_id_jsp_315194548_99_menu:A]#{ buscaTurmaBean.popularBuscaGeral }',
    });
  });

  it('falha de forma explícita quando o portal não tem o menu', () => {
    expect(() => parseMenuConsultarTurma('<html></html>')).toThrow(/Consultar Turma|jscook_action/);
  });
});

describe('curso da pessoa', () => {
  const { cursos } = parseFormularioBusca(fixture('busca-formulario.html'));

  it('lê o curso na home do portal e acha a opção do formulário (o portal acrescenta o turno)', () => {
    const doPortal = parseCursoDoPortal(fixture('portal-menu.html'));
    expect(doPortal).toBe('ENGENHARIA DA COMPUTAÇÃO/EPOLI - SALVADOR - BACHARELADO - N');
    expect(resolverCursoDaPessoa(cursos, doPortal!).id).toBe('1876880');
  });

  it('sem "Curso:" no portal, nulo; curso fora da lista, erro (nunca busca sem curso)', () => {
    expect(parseCursoDoPortal('<html></html>')).toBeNull();
    expect(() => resolverCursoDaPessoa(cursos, 'MEDICINA/FMB - SALVADOR - BACHARELADO - I')).toThrow(/seu curso/);
  });
});

describe('parseFormularioBusca', () => {
  const form = parseFormularioBusca(fixture('busca-formulario.html'));

  it('lê a ação, as opções de curso e de unidade e o semestre preenchido', () => {
    expect(form.action).toBe('/sigaa/ensino/turma/busca_turma.jsf;jsessionid=FIXTURE');
    expect(form.cursos.find((c) => c.id === '1876880')?.nome).toBe('ENGENHARIA DA COMPUTAÇÃO/EPOLI - SALVADOR - BACHARELADO');
    expect(form.unidades).toHaveLength(4);
    expect(form.campos).toMatchObject({ form: 'form', turmasEAD: 'false', 'form:inputAno': '2026', 'form:inputPeriodo': '2' });
  });

  it('não envia caixas desmarcadas nem botões', () => {
    expect(Object.keys(form.campos).some((k) => k.startsWith('form:check') || k.startsWith('form:button'))).toBe(false);
  });

  it('falha de forma explícita sem o formulário', () => {
    expect(() => parseFormularioBusca('<html></html>')).toThrow(/formulário de busca/);
  });
});

describe('resolverOpcao / montarBusca', () => {
  const form = parseFormularioBusca(fixture('busca-formulario.html'));

  it('resolve o curso por parte do nome, sem acento nem caixa', () => {
    expect(resolverOpcao('Curso', form.cursos, 'engenharia da computacao').id).toBe('1876880');
  });

  it('erra com os candidatos quando o nome é ambíguo e quando não existe', () => {
    expect(() => resolverOpcao('Curso', form.cursos, 'engenharia')).toThrow(/ambíguo.*ENGENHARIA ELÉTRICA/);
    expect(() => resolverOpcao('Curso', form.cursos, 'medicina')).toThrow(OpcaoInvalidaError);
  });

  it('liga só os filtros pedidos e mantém os campos do formulário', () => {
    const campos = montarBusca(form, { periodo: '2027.1', disciplina: 'engc32', situacao: 'aberta' }, CURSO);
    expect(campos).toMatchObject({
      form: 'form',
      'form:checkNivel': 'on',
      'form:selectNivelTurma': 'G',
      'form:checkAnoPeriodo': 'on',
      'form:inputAno': '2027',
      'form:inputPeriodo': '1',
      'form:checkCurso': 'on',
      'form:selectCurso': '1876880',
      'form:checkCodigo': 'on',
      'form:inputCodDisciplina': 'ENGC32',
      'form:checkSituacao': 'on',
      'form:selectSituacaoTurma': '1',
      'form:buttonBuscar': 'Buscar',
    });
    expect(campos['form:checkDocente']).toBeUndefined();
    expect(campos['form:checkUnidade']).toBeUndefined();
  });

  it('busca geral tira o filtro de curso; o padrão é o curso da pessoa', () => {
    expect(montarBusca(form, { geral: true }, CURSO)['form:checkCurso']).toBeUndefined();
    expect(montarBusca(form, {}, CURSO)).toMatchObject({ 'form:checkCurso': 'on', 'form:selectCurso': CURSO });
  });

  it('usa o nome da disciplina quando não parece um código', () => {
    const campos = montarBusca(form, { disciplina: 'circuitos' }, CURSO);
    expect(campos).toMatchObject({ 'form:checkDisciplina': 'on', 'form:inputNomeDisciplina': 'circuitos' });
    expect(campos['form:checkCodigo']).toBeUndefined();
  });

  it('liga local e tipo; nível fica sempre em graduação e modalidade nunca é marcada', () => {
    const campos = montarBusca(form, { local: 'PAF 1', tipo: 'regular' }, CURSO);
    expect(campos).toMatchObject({
      'form:selectNivelTurma': 'G',
      'form:checkLocal': 'on',
      'form:inputLocal': 'PAF 1',
      'form:checkTipo': 'on',
      'form:selectTipoTurma': '1',
    });
    expect(campos['form:checkModalidade']).toBeUndefined();
    expect(campos['form:checkCodigoTurma']).toBeUndefined();
  });

  it('não herda filtros marcados da busca anterior (a página de resultado devolve o formulário preenchido)', () => {
    const herdado = { ...form, campos: { ...form.campos, 'form:checkCodigo': 'on', 'form:inputCodDisciplina': 'ENGC32', 'form:checkDocente': 'on' } };
    const campos = montarBusca(herdado, { periodo: '2027.1' }, CURSO);
    expect(campos['form:checkCodigo']).toBeUndefined();
    expect(campos['form:checkDocente']).toBeUndefined();
    expect(campos['form:checkCurso']).toBe('on');
  });

  it('recusa período fora do formato', () => {
    expect(() => montarBusca(form, { periodo: '2027/1' }, CURSO)).toThrow(/2027\.1/);
  });
});

describe('parseTurmasOfertadas', () => {
  const r = parseTurmasOfertadas(fixture('busca-resultado.html'));

  it('agrupa as turmas por componente, na ordem do SIGAA', () => {
    expect(r.total).toBe(6);
    expect(r.truncado).toBe(false);
    expect(r.componentes.map((c) => c.codigo)).toEqual(['MATF34', 'ADM012', 'MATA07', 'ENGC32', 'ENGC25']);
    expect(r.componentes[0].nome).toBe('ACCS:PROGRAMAÇÃO COMPETITIVA-COMPUTAÇÃO PARA ALUNOS');
    expect(r.componentes[3].turmas.map((t) => t.turma)).toEqual(['01', '02']);
  });

  it('lê cada campo da turma e converte o horário em blocos', () => {
    const t = r.componentes[3].turmas[0];
    expect(t).toEqual({
      turmaId: '398772',
      turma: '01',
      periodo: '2027.1',
      docentes: [{ nome: 'DOCENTE FICTICIO 3', horas: 60 }],
      tipo: 'REGULAR',
      modalidade: 'Presencial',
      situacao: 'ABERTA',
      local: 'ENG (ENG)',
      vagas: { matriculados: 0, capacidade: 45 },
      horario: {
        codigo: '24N12',
        periodoLetivo: { inicio: '2027-03-15', fim: '2027-07-22' },
        blocos: [
          { dia: 2, inicio: '18:30', fim: '20:20' },
          { dia: 4, inicio: '18:30', fim: '20:20' },
        ],
      },
    });
  });

  it('lê mais de um docente e trata "A DEFINIR" como sem docente', () => {
    expect(r.componentes[3].turmas[1].docentes).toEqual([
      { nome: 'DOCENTE FICTICIO 4', horas: 60 },
      { nome: 'DOCENTE FICTICIO 5', horas: 30 },
    ]);
    const semDocente = r.componentes[2].turmas[0];
    expect(semDocente.docentes).toEqual([]);
    expect(semDocente.situacao).toBe('A DEFINIR DOCENTE');
  });

  it('devolve horario nulo quando a turma não tem horário', () => {
    expect(r.componentes[4].turmas[0].horario).toBeNull();
  });

  it('corta no teto e avisa com truncado', () => {
    const cortada = parseTurmasOfertadas(fixture('busca-resultado.html'), 3);
    expect(cortada.total).toBe(6);
    expect(cortada.truncado).toBe(true);
    expect(cortada.componentes.flatMap((c) => c.turmas)).toHaveLength(3);
  });

  it('sem tabela, nada foi encontrado', () => {
    expect(parseTurmasOfertadas('<html></html>')).toEqual({ total: 0, truncado: false, componentes: [] });
  });
});

describe('parsePainelTurma', () => {
  const d = parsePainelTurma(fixture('painel-turma.html'), '398772');

  it('lê os dados da turma, o horário e os docentes', () => {
    expect(d).toMatchObject({
      turmaId: '398772',
      periodo: '2027.1',
      periodoLetivo: { inicio: '2027-03-15', fim: '2027-07-22' },
      componente: { codigo: 'ENGC32', nome: 'ANÁLISE DE CIRCUITOS I' },
      turma: '01',
      tipo: 'REGULAR',
      cargaHoraria: 60,
      capacidade: 45,
      local: 'ENG (ENG)',
      docentes: [{ nome: 'DOCENTE FICTICIO 1', horas: 60 }],
    });
    expect(d?.horario).toMatchObject({ codigo: '24N12', blocos: [{ dia: 2, inicio: '18:30', fim: '20:20' }, { dia: 4, inicio: '18:30', fim: '20:20' }] });
  });

  it('lê as vagas reservadas por curso (ingressantes/demais) e elas somam a capacidade', () => {
    expect(d?.vagasReservadas).toEqual([
      { curso: 'ENGENHARIA ELÉTRICA - SALVADOR - BACHARELADO - Presencial - MT', ingressantes: 0, demais: 5 },
      { curso: 'ENGENHARIA DA COMPUTAÇÃO - SALVADOR - BACHARELADO - Presencial - N', ingressantes: 0, demais: 40 },
    ]);
  });

  it('página sem a tabela de dados (id inexistente) é nulo', () => {
    expect(parsePainelTurma('<html><body>erro</body></html>', '1')).toBeNull();
  });
});
