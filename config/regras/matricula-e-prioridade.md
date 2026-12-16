# Matrícula em etapas e prioridade de vagas (graduação UFBA)

Selos: **CONFIRMADO (norma)** = li o texto da norma. **CONFIRMADO (FAQ)** = li a orientação oficial do UFBA SIM, que não é norma e pode mudar. **NÃO CONFIRMADO** = não achei norma nem página oficial; diga ao aluno "verifique no SIGAA ou com o Colegiado", nunca afirme como fato. Cada Colegiado/PPC pode sobrepor o padrão.

## Regras

1. **Toda inscrição respeita matriz, pré-requisito/correquisito e proíbe choque de horário** (total ou parcial). Exceção de pré-requisito: ver assunto `quebra-de-pre-requisito`. Fonte: REGPG art. 5, parágrafo único. **CONFIRMADO (norma)**
2. **As etapas ocorrem conforme o Calendário Acadêmico**, com critérios definidos em norma específica do CAE. Fonte: REGPG art. 5, caput. **CONFIRMADO (norma)**
3. **Matrícula online**: o aluno pede turmas da matriz do próprio curso, inclusive de turno diferente do mesmo curso; tudo passa por escalonamento. Sobrando vaga, pode sair já ali. **CONFIRMADO (FAQ)**. Fonte: FAQ UFBA SIM (perguntas "Qual a diferença entre Matrícula online, Rematrícula e Matrícula Extraordinária" e "…turno diferente do meu").
4. **Rematrícula** (2ª etapa): inclui e exclui turmas; pode incluir turmas de outras matrizes/cursos com vaga. **CONFIRMADO (FAQ)**. Fonte: FAQ, mesmas perguntas e "No período de Rematrícula é possível excluir componentes?".
5. **Matrícula extraordinária**: só inclui turmas com vaga, a inscrição vai direto ao histórico, sem disputa e sem exclusão; depois disso só trancamento, no prazo. **CONFIRMADO (FAQ)**. Fonte: FAQ.
6. **Ajuste pelo Colegiado**: até 25% do semestre letivo o Colegiado pode ajustar a inscrição para regularizá-la. **CONFIRMADO (norma)**. Fonte: REGPG art. 7, §2º.
7. **Ordem de prioridade nas vagas** (Res. CAE 05/2026, de 30/09/2026): 1º *provável concluinte* (carga horária faltante ≤ carga semestral máxima do REGPG, sem contar atividades complementares e extensão de livre escolha); 2º maior número de semestres efetivamente cursados (SC). SC não conta semestre em que o aluno reprovou em tudo (por falta ou nota 0,0) nem semestre trancado (salvo trancamento excepcional que não conta no prazo). **CONFIRMADO (norma)**. Fonte: Res. CAE 05/2026, arts. 2 e 3.
8. **Desempates, nesta ordem**: mais SC; gestante, mãe de criança até 12 anos ou pessoa com deficiência cadastrada no NAPE; grupos com Cadastro Geral da PROAE (quilombolas, indígenas, pessoas trans, imigrantes/refugiados em vulnerabilidade); maior coeficiente de rendimento; menos reprovações por falta; nascimento mais antigo. **CONFIRMADO (norma)**. Fonte: Res. CAE 05/2026, art. 4.
9. **Implantação gradual**: a Res. 05/2026 diz (art. 5) que os critérios entram aos poucos, conforme calendário a aprovar. **Não sei quais camadas já valem no SIGAA: NÃO CONFIRMADO.** Diga "o SIGAA pode já aplicar só parte dessa ordem; confirme com o Colegiado".
10. **Reserva BI**: 10% das vagas sem pré-requisito em turmas de cursos de progressão linear são reservadas a estudantes de Bacharelado Interdisciplinar. **CONFIRMADO (norma)**. Fonte: REGPG art. 10.
11. **Inscrição em componente de outro nível** (de outro curso/nível) exige pedido à Coordenação do Colegiado de origem e aprovação de quem oferta. **CONFIRMADO (norma)**. Fonte: REGPG art. 8.
12. **Mobilidade acadêmica na UFBA**: aluno em mobilidade não pede matrícula online (evita concorrência); segue orientação da SUPAC. **CONFIRMADO (FAQ)**.
13. **Lista de espera**: não achei regra nem funcionalidade descrita. A mecânica oficial é escalonamento e novas tentativas nas etapas seguintes. **NÃO CONFIRMADO (ausência)**: não prometa lista de espera.
14. **Datas das etapas**: não estão neste assunto. Chame a ferramenta `calendario_academico` do MCP (filtre por `procedimento`, ex. "matrícula", "trancamento"; rematrícula e extraordinária só se distinguem pela descrição). Se ela não responder ou não houver calendário publicado do semestre, **NÃO CONFIRMADO**: mande o aluno ao PDF da SUPAC. Dê a data com o link de origem (`sourceUrl`) e avise se o evento vier marcado como alterado ou sem data. Testado em 16/12/2026: o filtro `matrícula` traz também linhas de pós-graduação, internível, transferência e ingressantes. Para graduação, faça uma chamada por etapa: `Matrícula WEB` (só a matrícula online; não traz a rematrícula), `rematrícula` (acha "Re-Matrícula") e `extraordinária`; leia só as linhas de `MATRÍCULA GRADUAÇÃO` e ignore pós, internível, transferência e ingressantes. Testado em 2026.2 e 2027.1. Matrícula, rematrícula e extraordinária têm cada uma a sua janela de datas.

## Como usar ao montar grade

- Sugira pedir primeiro as turmas essenciais; deixe plano B para rematrícula e extraordinária.
- Se o aluno é provável concluinte ou tem muitos SC, a chance de vaga é maior, mas não prometa vaga.
- Componentes de Bloco (teórica+prática) são pedidos juntos (assunto `componentes-e-matriz`).

## Fontes

- REGPG = Res. CAE nº 09/2024, 23/10/2024. https://ufba.br/sites/portal.ufba.br/files/resolucoes/regpg.pdf (vigente; lista CAE https://ufba.br/Resolucoes/5861 sem alteração posterior vista em 16/12/2026)
- Res. CAE 05/2026, 30/09/2026. https://ufba.br/sites/portal.ufba.br/files/resolucoes/resolucao_no_05.2026_-_criterios_de_escalonamento.pdf
- FAQ UFBA SIM (graduação). https://ufbasim.ufba.br/faq-graduacao (lida em 16/12/2026; página sem data própria, cita ingressantes de 2025.2)
- Calendário SUPAC. https://supac.ufba.br/calendario-academico
