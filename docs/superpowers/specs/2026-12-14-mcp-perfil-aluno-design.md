# MCP: perfil e histórico do aluno (design curto)

Data: 2026-12-14. Status: aguardando aprovação do André.

## Por quê

Hoje nenhum agente conectado ao MCP sabe quem é o aluno na UFBA (nem a matrícula). `perfil` e `historico` foram removidos
em 04/11/2026 junto com a sincronização. A importação "vida acadêmica" (`docs/specs/2026-11-15-vida-academica.md`) já grava
`StudentProfile` (matrícula, curso, ingresso) e `Transcript` (CR, IAP, horas, disciplinas, pendentes), mas só o painel lê.
Objetivo: o agente partir de quem a pessoa é (curso, semestre, o que falta), sem suposições.

## Decisões do André (2026-12-14)

- **Sem leitura ao vivo.** Sem importação confirmada, a ferramenta só diz que a importação precisa ser feita no painel.
- **Sem permissão nova.** É o básico do app: toda ferramenta nova fica liberada para qualquer app autorizado, como `listar_cursos`.

## Metas / não metas

- Meta: cinco ferramentas somente leitura sobre o que já está gravado: `meu_perfil`, `meu_historico` e, cruzando com a grade
  do curso, `meu_progresso`, `ver_grade` e `ver_componente`.
- Não meta: importar pelo MCP, tocar o SIGAA, nova permissão, nova tabela, migração, mudar o painel ou o `openapi.json`.
- Anti-meta: devolver dado velho como se fosse atual. Toda resposta traz `importadoEm`.

## Abordagens consideradas

1. **(escolhida)** Porta fina `McpAcademic` (opcional, como `McpClinica`) sobre `AcademicRepository`; ferramentas só leem o gravado.
2. Perfil gravado com fallback ao vivo no portal do discente. Descartada pelo André.
3. Reusar `AcademicImports.state(WebPrincipal)`. Funciona (só usa `userId`), mas arrasta consentimento, status de importação e
   currículo para o MCP; preferimos leitura direta do repositório, sem efeitos.

## Ferramentas

- `meu_perfil()`: `matricula`, `curso` (nome + `programLabel`: unidade, campus, grau, turno), `ingresso`, `periodoAtual`,
  `curriculo`, `prazoConclusao` (padrão e máximo), `cr`, `iap`, `horas` (quadro do histórico), `importadoEm`, `verificado`.
- `meu_historico(periodo?)`: disciplinas por semestre (código, nome, natureza, carga, nota, situação), `pendentes` obrigatórias
  (com `matriculado`), equivalências e observações do histórico. `periodo` (ex.: `2024.1`) filtra as cursadas. Chamada à parte
  porque o histórico é grande.
- Sem importação gravada, ambas respondem erro pt-BR sem chamar fonte nenhuma, conforme o estado da importação:
  nunca feita ("Você ainda não importou seu histórico. Importe em meu.ufba.app, em Vida acadêmica, e tente de novo.");
  `RUNNING` ("a importação está em andamento"); `NEEDS_CONFIRMATION` ("confirme o que foi lido no painel").
  Importação nunca feita mas em `FAILED` cai no primeiro caso.
- Anotações: `readOnlyHint: true`, `openWorldHint: false`, com `title` (exigido por `mcp-store-compliance.spec.ts`).
- `ACADEMIC_INSTRUCTIONS` passa a mandar usar `meu_perfil` quando perguntarem quem a pessoa é, matrícula, curso ou semestre.

## Cruzar histórico e grade do curso (pedido do André, 2026-12-14)

O histórico só diz o que a pessoa fez; a grade do curso diz o que o curso pede. O cruzamento já existe no backend e alimenta a
tela Trajetória: `buildProgress` (`src/domain/academic/progress.ts`) marca cada componente do currículo Ativo como cumprido,
cumprido por equivalência, em curso, disponível ou bloqueado (com os pré-requisitos que faltam), e calcula horas faltantes
por natureza, atrasados, a refazer e divergências do currículo antigo. O grafo de pré-requisitos (`CurriculumGraph.unlocks`)
diz o que cada disciplina libera. A grade é global (`Program`, `Curriculum`, `CurriculumComponent`) e vem do catálogo, lida
do que já está guardado. As ferramentas só expõem isso; nenhuma regra nova de negócio.

- `meu_progresso(foco?)`: sempre traz o resumo (horas necessárias, feitas e faltantes por natureza, `percentComplete`,
  `requiredHoursToTake`, período atual e prazos mínimo/médio/máximo, divergências do currículo). `foco` escolhe a lista
  de componentes: `disponiveis` (pode cursar agora), `bloqueadas` (com `missingPrerequisites`), `atrasadas`, `refazer`,
  `em_curso`, `optativas`, `complementares`. Sem `foco`, só o resumo. Sempre marcado como estimativa (como no painel).
- `ver_grade(periodo?)`: a grade do curso da pessoa: totais de horas por natureza, prazos, e os componentes por período
  (código, nome, carga, natureza, pré-requisito, co-requisito). `periodo` filtra; sem ele, só os obrigatórios por período.
- `ver_componente(codigo)`: um componente da grade: carga, período, unidade, pré-requisito e co-requisito como o SIGAA escreve,
  equivalências, **o que ele libera**, e o estado da pessoa nele (cumprido, tentativa anterior, falta, bloqueado e por quê).
- Mesmas regras de acesso das de cima: leitura apenas do gravado, sem permissão nova, mensagem pt-BR mandando importar
  quando não há histórico. Sem grade guardada do curso (`curriculumStatus` diferente de `READY`), dizem que a grade ainda não
  está disponível e não vão ao SIGAA.
- v1 é só o curso da própria pessoa. Consultar a grade de outro curso (`curso`) é extensão possível, fora de escopo.

## Privacidade

A matrícula passa a sair para o cliente MCP (o agente), por escolha do André. O que continua valendo: ela nunca vai ao
provedor de IA da **importação** (o leitor do PDF), e o CPF/nome/nascimento não existem no que está gravado. Ajustar a frase em
`docs/WEB-API.md` para dizer isso com precisão.

## Onde mexe

`src/interface/mcp/mcp-ports.ts` (porta), novo `mcp-academic.ts` (impl.), `mcp-tools.ts` (2 ferramentas + instruções),
`mcp-wiring.ts` (ligação), testes `mcp-academic.spec.ts`, `docs/MCP.md` (substitui a nota "Removido: perfil, historico").
Respeita `test/architecture.spec.ts` (domain ← application ← interface).

## A cargo de quem implementa

Forma exata do JSON (nomes em pt-BR, como as demais ferramentas), o filtro por `periodo` e a ligação no módulo.
Testes sem rede; `npm run build`, `npm test` e `tsc` verdes. PR: limite do repo é 0 (desligado), mas a mudança é pequena.
