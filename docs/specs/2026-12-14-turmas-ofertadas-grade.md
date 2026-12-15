# Turmas ofertadas e grade de horário (MCP)

Estado: **proposto, aguardando aprovação do André**. Interface da v1: só o MCP (sem rota HTTP nem tela no painel).

## Intenção

Chega a época da matrícula e é quando a pessoa mais depende do SIGAA. A v1 deixa o agente consultar as turmas ofertadas do semestre seguinte e, em seguida, montar uma grade com visualização em calendário. Quem usa é o aluno, conversando com o agente: "quais turmas de 2027.1 posso pegar sem bater horário?".

Três entregas, cada uma útil sozinha e testável antes da próxima:

1. `consultar_turmas`: o agente consulta as turmas ofertadas. Com isso ele já monta grade livremente, em texto.
2. `montar_grade` e a tela (MCP App): confere choque de horário e mostra o calendário, com troca de turma na tela.
3. Salvar a grade que a pessoa confirmar.

## Objetivos

- Entregar horário, vagas, situação, tipo, modalidade e docentes de cada turma, que é o que falta para montar grade.
- Leitura ao vivo, como as demais ferramentas: cada consulta vai ao SIGAA na hora; nada do conteúdo da fonte é copiado.
- Cada entrega pode ir a produção sem a seguinte.

## Fora do escopo

- **Matrícula em si** (pedir vaga no SIGAA). É escrita na fonte, outro risco e outra permissão. Fica para depois e não está neste desenho.
- Rota HTTP, tela no painel e mudanças no `openapi.json`.
- Vários rascunhos de grade por pessoa (só a que ela confirmar, ver entrega 3).
- Cruzar com pré-requisitos e com o que a pessoa já cursou (`meu_progresso` existe; juntar os dois fica para depois).

## O que seria um fracasso mesmo funcionando

- Gravar no banco o conteúdo das turmas (horários, vagas, docentes): vira cópia desatualizada da fonte. A entrega 3 guarda só referências, ver abaixo.
- Varrer o SIGAA em massa: uma consulta por pergunta, com teto de resultados.
- Quebrar clientes sem suporte a MCP Apps: a ferramenta tem de continuar útil como texto.

## Restrições (do `CLAUDE.md` e do código)

- Consulta de dentro do portal exige a sessão do aluno no SIGAA. Reusa `SessoesSigaa` / `SigaaLive.usar`: login só quando não há sessão guardada; uma consulta por pessoa por vez; ViewState nunca guardado; cada consulta recomeça pelo portal.
- Identificadores novos em inglês, textos para a pessoa em pt-BR. Nomes de ferramenta MCP em português, como as existentes (`listar_cursos`).
- Testes sem rede, com fixtures anonimizadas (docentes trocados, `jsessionid` trocado, sem nome nem matrícula do aluno). Teste real contra o SIGAA só com OK do André.
- Ferramentas de leitura das fontes não têm chave de permissão no catálogo atual (só as de escrita têm); `consultar_turmas` e `montar_grade` seguem isso.

## Como o SIGAA responde (observado em 14/12/2026, logado)

- Caminho: portal do discente → menu "Consultas Gerais → Consultar Turma", que é um postback no `form_menu_discente` com `jscook_action = form_menu_discente_<id gerado>_menu:A]#{ buscaTurmaBean.popularBuscaGeral }` (o trecho `<id gerado>` muda por versão do portal: **lido do HTML do portal**, nunca fixo). Cai em `/sigaa/ensino/turma/busca_turma.jsf`.
- Busca: POST em `busca_turma.jsf`, formulário `form`, campos `form:*`. Cada filtro tem um `form:checkXxx` que o liga e um campo ao lado: nível (`selectNivelTurma`), ano e período (`inputAno`, `inputPeriodo`), unidade (`selectUnidade`), código da disciplina, código da turma, local, horário, nome da disciplina, docente, curso (`selectCurso`, ids como `1876880`), situação, tipo, modalidade, ordenação. Botão `form:buttonBuscar`. O formulário já vem preenchido com o semestre atual (hoje 2026.2).
- Resultado: `table#lista-turmas`, todas as turmas numa página (69 para Graduação, 2027.1, Engenharia da Computação). `tr.destaque` = componente (`CÓDIGO - NOME (GRADUAÇÃO)`); `tr.linhaPar|linhaImpar` = turma, 10 células: ano.período; turma (`PainelTurma.show(<id>)`); docentes com carga horária; tipo; modalidade; situação; horário (`7T2345 (15/03/2027 - 22/07/2027)`); local; matriculados/capacidade (`0/70 alunos`); menu.
- O horário é o código que `domain/academic/class-schedule.ts` já converte (dias, turno, módulos, período). Parte das turmas pode vir **sem** horário (a página pública, que testamos antes, não traz horário nenhum por unidade; aqui falta só quando a turma não tem). O parser trata ausência sem inventar.

## Abordagens consideradas

- **A. Grade sem estado no servidor** (escolhida para a entrega 2): a grade é a lista de turmas que o agente passa; a tela chama uma ferramenta só-da-tela para trocar turma e redesenhar. Sem tabela nova.
- **B. Grade salva por pessoa**: rascunhos persistidos. Mais escopo e dado novo. **Reduzida** pelo André à entrega 3: só a grade confirmada.
- **C. Só texto, tela depois**: descartada, não entrega a visualização pedida.
- A página pública de turmas foi avaliada e **descartada**: não traz horário, vagas nem situação, o que torna a grade impossível.

## Entrega 1: `consultar_turmas`

Ferramenta de leitura, `readOnlyHint: true`, `openWorldHint: true`.

**Entrada** (tudo opcional): `periodo` ("2027.1"; padrão: o que o formulário traz, o semestre atual), `unidade`, `disciplina` (código ou nome), `docente`, `horario` (código, ex. `24N12`), `situacao`, `local` e `tipo`. Nível fixo em graduação; modalidade e código da turma não são filtros (a turma por código é uma ferramenta de detalhe, `ver_turma`, a fazer: abre o painel da turma, que traz vagas reservadas por curso e capacidade; o `matriculados` por curso do painel é 0 até em turma lotada, não confiável). **Não há filtro de curso**: a busca é sempre travada no curso da pessoa, lido do "Curso:" da home do portal (que já é lida na 1ª requisição) e casado com a lista do formulário; se não casar, erro, nunca busca sem curso. Unidade ambígua devolve a lista de candidatos em vez de escolher.

**Saída**: total encontrado e turmas agrupadas por componente: código e nome; por turma `turmaId` (o id do `PainelTurma`), `turma` ("01"), `periodo`, docentes (nome e horas), tipo, modalidade, situação, `local`, vagas (`matriculados`, `capacidade`), e o horário como `codigo`, `periodoLetivo` e `blocos` (dia da semana, início, fim, já expandidos pelo `class-schedule.ts`). Turma sem horário sai com `horario: null`.

**Limites**: teto de turmas devolvidas (200, com `truncado: true` e aviso para estreitar filtros); uma consulta custa 3 requisições (portal, menu, busca), mais o login se não houver sessão.

**Peças**: porta `application/ports/` com os tipos e uma classe abstrata (padrão `CatalogSource`); leitor em `infrastructure/sources/sigaa/` (navegação do menu, preenchimento do formulário, parser da tabela, fixture); caso de uso em `interface/mcp/mcp-use-cases.ts`; registro em `mcp-tools.ts`; documentação em `docs/MCP.md`.

## Entrega 2: `montar_grade` e a tela

- **`montar_grade`**: recebe `turmaIds` (e `periodo`), relê as turmas ao vivo, confere **choque de horário** (usa `class-schedule.ts`), soma carga horária e devolve a grade com os conflitos apontados. É a ferramenta ligada à tela (MCP App, recurso `ui://…`). Em cliente sem suporte a MCP Apps responde só com texto.
  - **Reler por id**: a busca do SIGAA não filtra por `turmaId`. A leitura faz **uma** busca do `periodo` (sempre no curso da pessoa) (3 requisições) e escolhe os ids na memória. Como o curso é travado, turma que não aparece nessa busca volta como indisponível, nunca é inventada.
- **A tela**: calendário semanal (seg a sáb, manhã, tarde e noite), uma caixa por aula, conflitos destacados. Arquivo HTML único gerado por um passo de build pequeno (esbuild) que empacota o SDK `@modelcontextprotocol/ext-apps`.
- **Troca de turma na tela**: ferramenta `visibility: ["app"]` que, dada a disciplina, devolve as turmas alternativas e a grade recalculada. A tela a chama com `app.callServerTool`; a grade vive na conversa e na tela, não no banco.
- **Riscos**: o cliente em uso precisa suportar MCP Apps (verificar antes de investir em acabamento); o recurso HTML é entregue com a CSP que a especificação exige.

## Entrega 3: salvar a grade confirmada

- **`salvar_grade`**: só depois da confirmação explícita da pessoa (a descrição manda o agente mostrar a grade e esperar o "sim"). **`minha_grade`**: lê a salva.
- **O que se guarda**: referências (`periodo`, `turmaId` e código do componente), nunca horários, vagas ou docentes. Ao ler, as turmas são relidas ao vivo; turma que sumiu ou mudou de situação volta marcada como indisponível.
- **Uma grade salva por pessoa por período** (salvar de novo substitui). Tabela e migração novas.
- Sem chave de permissão nova: não escreve em fonte nenhuma, só guarda a escolha da pessoa.

## Decisões minhas (para o André conferir)

- Padrão de período: o que o formulário do SIGAA traz preenchido.
- Teto de 200 turmas por consulta e sem cache na entrega 1 (acrescentar se o uso pesar).
- Uma grade salva por pessoa por período; sem chave de permissão para salvar.
- Este desenho fica em `docs/specs/` (padrão do repo) e não em `docs/superpowers/specs/`.
- O código da página pública de turmas (porta `OfferedClassesSource`, classe, parser, fixtures; não commitado) será **substituído** pelo leitor logado: a porta é reescrita com os campos novos e o resto sai.

## A cargo de quem construir

- Resolução do `selectUnidade` por nome.
- Formato exato de `periodoLetivo` e dos `blocos` na saída.
- Como o MCP App é empacotado e servido (SDK, CSP, `registerAppTool`/`registerAppResource`): confirmar na documentação do `ext-apps` na hora de construir.
- Conferir, com OK do André, uma consulta real após construir a entrega 1.
