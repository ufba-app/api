# Projeção de grade para semestres futuros

Estado: **decidido em conversa com o André (2026-12-16), ainda não implementado.** Entrega futura, depois que as grades salvas
(`docs/specs/2026-12-14-turmas-ofertadas-grade.md`, entrega 3) e as demais frentes estiverem em produção.

## Intenção

A pessoa quer registrar uma grade para semestres que ainda não têm oferta publicada, a partir da tendência de oferta do histórico.
A grade salva normal só aceita turmas reais (`turmaId`) do semestre da matrícula; para o futuro não existe `turmaId`.

## Decisões

- **Caminho separado** da grade normal: ferramenta e tabela próprias (algo como `projetar_grade` e `projected_grades`). A grade
  confirmada, os `turmaId` e a trava do semestre da matrícula não mudam.
- **Uma projeção por semestre futuro, sem expiração.** Salvar de novo para o mesmo semestre sobrescreve, depois da confirmação da
  pessoa. Não usa as letras A, B e C.
- **Esqueleto de disciplinas reais do SIGAA.** Cada item é um código de disciplina mais uma oferta de referência tirada do
  `historico_ofertas` (últimos 4 semestres): semestre e horário (código e blocos). O horário tem que existir naquele semestre; nada
  é inventado.
- **Confiança pela periodicidade** (`resumo.periodicidade`): `todo_semestre`, `so_primeiro_semestre` e `so_segundo_semestre` =
  alta; `irregular` = baixa. `nunca_ofertada` recusa. Se a periodicidade contradiz o semestre alvo (ex.: `so_primeiro_semestre`
  para um X.2), recusa.
- O semestre alvo é posterior ao semestre da matrícula (para o da matrícula vale a grade normal). O choque de horário é conferido,
  marcado como estimado.

## Sugestões ainda sem decisão do André

- Mostrar na mesma página `/g/<token>`, numa seção "projeção" com a confiança de cada disciplina (exige estender o contrato do web).
- Quando a oferta real sair, manter a projeção e a página avisar "oferta real já publicada, refaça pela grade normal".
- Teto de 8 disciplinas por projeção: o `historico_ofertas` custa 6 requisições por disciplina (~48 no máximo). Nenhum teste contra
  o SIGAA real sem OK do André.
