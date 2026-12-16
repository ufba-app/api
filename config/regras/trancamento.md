# Trancamento, prazo máximo e cancelamento de matrícula

Selos: **CONFIRMADO (norma)** = li a norma. **CONFIRMADO (FAQ)** = orientação oficial, não norma. **NÃO CONFIRMADO** = diga "verifique no SIGAA ou com o Colegiado". O Colegiado e o PPC podem sobrepor o padrão.

## Regras

1. **Quando pode**: trancamento de matrícula, total ou parcial de inscrição, só durante o semestre a que se refere. Dentro do prazo do Calendário Acadêmico, sai pelo sistema, sem justificativa. Fora do prazo, só por processo com documento comprobatório, e o Colegiado julga o motivo. **CONFIRMADO (norma)**. Fonte: REGPG art. 54.
2. **Não retroage**: o pedido não alcança semestres passados. **CONFIRMADO (norma)**. Fonte: REGPG art. 64.
3. **Calouro**: só em casos excepcionais definidos pelo Colegiado. A suspensão do programa de ingressante é executada pela SUPAC, a pedido via coordenação. **CONFIRMADO (norma)** para a exceção (REGPG art. 54, parágrafo único); **CONFIRMADO (FAQ)** para o fluxo SUPAC (FAQ, pergunta do Colegiado "Ingressantes (calouros) podem solicitar Suspensão do Programa").
4. **Limite do trancamento parcial (por componente)**: até 20% da carga horária total do curso. **CONFIRMADO (norma)**. Fonte: REGPG art. 57.
5. **Limite de trancamento de matrícula + trancamento total**: somados, não passam de 50% do tempo máximo da matriz. O sistema avisa o aluno ao chegar a 70% desse limite. **CONFIRMADO (norma)**. Fonte: REGPG art. 56 e parágrafo único.
6. **Motivo de saúde** não conta na integralização curricular. **CONFIRMADO (norma)**. Fonte: REGPG art. 61. A duração do trancamento por saúde e o retorno ficam com o Colegiado, com base no relatório médico (art. 62).
7. **Interromper trancamento de matrícula** (exceto por saúde): pode, a qualquer época, a pedido, para se inscrever no semestre letivo seguinte. **CONFIRMADO (norma)**. Fonte: REGPG art. 63.
8. **Como aparece no histórico**: trancamento parcial vira `TRANC`; trancamento do semestre inteiro ("Suspensão do Programa") deixa todos os componentes como `CANC`. **CONFIRMADO (FAQ)**. Fonte: FAQ, "Qual é a diferença entre TRANC e CANC no histórico escolar?".
9. **Atividade individual** (TCC, estágio, atividade extensionista) não tem trancamento, só exclusão feita pelo Colegiado a pedido do aluno. **CONFIRMADO (FAQ)**. Fonte: FAQ, perguntas do Colegiado sobre trancamento de atividade individual. Atividade coletiva (forma turma) é trancada pelo aluno no Portal do Discente.
10. **Bloco**: trancar ou reprovar na teórica ou na prática leva o outro subcomponente junto. **CONFIRMADO (FAQ)**. Fonte: FAQ, pergunta sobre componentes do tipo Bloco.
11. **Trancamento e prioridade de vaga**: semestre trancado não conta como semestre cursado (SC) no escalonamento, salvo trancamento excepcional que não conta no prazo. **CONFIRMADO (norma)**. Fonte: Res. CAE 05/2026, art. 2, §3º (aplicação gradual, ver assunto `matricula-e-prioridade`).
12. **Prazo máximo do curso**: definido no PPC (o `meu_progresso` devolve `prazos` mínimo, médio e máximo em semestres do aluno: use-os, como estimativa); tempo mínimo vem do grupo de carga horária (norma federal) e o máximo é o mínimo mais até 50%. O aluno pode pedir dilatação de até 50% do tempo mínimo, por saúde (relatório médico) ou motivo relevante justificado no prazo do calendário. **CONFIRMADO (norma)**. Fonte: REGPG arts. 68 §2º e 69.
13. **Cancelamento de matrícula (graduação)**: possível se estourar o prazo máximo, ou se ficar **dois semestres, seguidos ou não, sem se inscrever em componentes**. O aluno é notificado e pode pedir permanência ao Colegiado no prazo do calendário. **CONFIRMADO (norma)**. Fonte: REGPG art. 66 e §§ 1º a 3º. O texto do REGPG usa "cancelamento", não "jubilamento".
14. **Prazo de trancamento do semestre**: não está neste assunto. Chame a ferramenta `calendario_academico` do MCP (filtre por `procedimento`, ex. "matrícula", "trancamento"; rematrícula e extraordinária só se distinguem pela descrição). Se ela não responder ou não houver calendário publicado do semestre, **NÃO CONFIRMADO**: mande o aluno ao PDF da SUPAC. O REGPG remete o prazo ao Calendário Acadêmico (art. 54). Testado em 16/12/2026 (semestre 2026.2): a seção `TRANCAMENTO` traz uma janela única, "solicitação de trancamento de matrícula SIGAA", de 18/09 a 17/10/2026; o calendário não separa trancamento parcial de total, então não afirme que a janela é a mesma para os dois sem confirmar no SIGAA ou com o Colegiado.

## Como usar ao montar grade

- Antes de sugerir "tranca depois": consulte o prazo na ferramenta de calendário e some o que o aluno já trancou (20% parcial; 50% do tempo máximo nos demais).
- Lembre que semestre sem nenhuma inscrição conta para o cancelamento por inatividade (regra 13). Trancamento total é a via formal, mas confirme no Colegiado como o sistema trata.
- Não afirme "dá para trancar sem consequência": o efeito em prazo e em prioridade depende do motivo (regras 6 e 11).

## Fontes

- REGPG = Res. CAE nº 09/2024, 23/10/2024. https://ufba.br/sites/portal.ufba.br/files/resolucoes/regpg.pdf
- Res. CAE 05/2026, 30/09/2026. https://ufba.br/sites/portal.ufba.br/files/resolucoes/resolucao_no_05.2026_-_criterios_de_escalonamento.pdf
- FAQ UFBA SIM. https://ufbasim.ufba.br/faq-graduacao
- Calendário SUPAC. https://supac.ufba.br/calendario-academico
