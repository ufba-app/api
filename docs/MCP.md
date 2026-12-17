# Servidor MCP

O serviço expõe ferramentas MCP por **Streamable HTTP** em `POST /mcp` (sem sessão: cada requisição é independente; `GET` e `DELETE` respondem 405). O código fica em `src/interface/mcp`.

## Modelo: autenticação + leitura ao vivo, sem banco de conteúdo

1. **Autenticação e nada mais.** A tela de `/authorize` faz o login (Google @ufba.br) e conecta as fontes; o serviço guarda só o acesso (token cifrado) e, no máximo, faz **uma leitura de teste** para confirmar que ele funciona. Não há sincronização.
2. **Leitura sob demanda.** Cada ferramenta vai à fonte **na hora da pergunta**, com o token da pessoa, e faz **só as chamadas daquela pergunta**: nunca varre curso por curso. O conteúdo não é gravado.
3. **Anexos vão para a máquina de quem pergunta**, por link temporário de download.

## Ferramentas (Moodle, Classroom e SIGAA)

Toda ferramenta de leitura aceita `fonte` (`moodle`, padrão, `classroom` ou `sigaa`) e `conta` (exceção: `ver_tarefa` é só do Moodle e não tem `fonte`). Cada consulta lê **uma conta de uma fonte**.

| Ferramenta | O que faz | Chamadas: Moodle | Chamadas: Classroom | Requisições: SIGAA |
|---|---|---|---|---|
| `listar_contas()` | Contas conectadas por fonte (`status: reconectar` quando o acesso foi recusado) | 0 (só banco) | 0 (só banco) | 0 (só banco; o SIGAA só aparece com token OAuth que traz a chave do cliente) |
| `listar_cursos(todas?)` | Matérias em andamento (`todas: true` inclui passadas/futuras) | 1 | 1 | 1 (portal do discente; só o semestre atual, `todas` é ignorado) |
| `prazos()` | Próximos prazos das matérias atuais. Ponto de partida para "o que tenho para hoje" | 1 (calendário) | 1 + 1 por matéria ativa, até 15 (a API não tem calendário agregado) | 1 + 2 + 3×(N−1), até 8 turmas (portal; 1ª turma: entrar + avaliações; as demais: portal fresco + entrar + avaliações; no máximo 24); só avaliações de hoje em diante |
| `ver_curso(cursoId)` | Tarefas (descrição + prazo), materiais, avisos, provas e fóruns de **uma** matéria | 2 | 3 | 5 (portal, entrar na turma, notícias, avaliações, tópicos de aula) |
| `ver_tarefa(cursoId, tarefaId)` | Situação de **uma** tarefa do Moodle: `estado` (nova/rascunho/entregue), `enviadoEm`, `atrasada`, arquivos atuais e `avaliacao` (`avaliada`, `nota` como o AVA mostra, `comentarios` do professor). Só leitura, **sem** permissão de escrita; `tarefaId` = `id` da atividade em `ver_curso`. Sem nota: `avaliada: false` | 2 (`mod_assign_get_assignments` + `mod_assign_get_submission_status`) | não existe | não existe |
| `ver_forum(forumId)` | A lista de **tópicos** de um fórum do Moodle (inclui o de avisos), com a mensagem inicial e o `id` de cada um | 1 | não existe | ainda sem suporte |
| `listar_alunos(cursoId)` | Nomes dos **alunos** de uma matéria (papel `student`), em ordem alfabética, com o total. Só o nome: sem e-mail, id ou contato. Professores e monitores ficam de fora. No Classroom exige o escopo `classroom.rosters.readonly`: quem conectou antes precisa reconectar | 1 | 1 por página de 50 alunos (até 10 páginas) | ainda sem suporte |
| `ver_topico(discussaoId)` | Todas as **mensagens de um tópico**, com as respostas, em ordem (`postId` e `respostaA`). O `discussaoId` vem de `ver_forum` | 1 | não existe | ainda sem suporte |
| `ver_aviso(avisoId)` | Texto completo de **um** aviso/notícia (`id` de um item `tipo: aviso` de `ver_curso`) | não existe | não existe | 4 (portal, entrar na turma, lista de notícias, clique "Visualizar"; POST direto em `mostrar.jsf` volta sem a notícia) |
| `consultar_turmas(periodo?, disciplinas?, unidade?, disciplina?, docente?, horario?, situacao?, local?, tipo?)` | Turmas **ofertadas** (a busca "Consultar Turma" do portal, não só as que a pessoa cursa): docentes, tipo, modalidade, situação, local, vagas e horário (código do SIGAA + blocos de dia e hora). A busca é sempre travada no curso da pessoa (lido do portal, sem filtro de curso); a unidade é resolvida pelo nome (ambígua = erro com os candidatos). Até 200 turmas (`truncado: true` se passar). Só SIGAA | não existe | não existe | 3 (portal, postback do menu, busca) | Com `disciplinas` (até 8 códigos), uma busca por disciplina na MESMA navegação do SIGAA (2 + N requisições, em vez de 3 por chamada).
| `montar_grade(turmas[{disciplina, turma\|turmaId}])` | A grade do **semestre da matrícula** com as turmas escolhidas (`turmaId`, até 12): `conflitos` (disciplinas, dia, hora), `aulas` da semana ordenadas, `cargaTotal`, `opcoesQueCabem` por natureza (só o que a pessoa pode cursar e não bate com a escolha), `semTurmaQueCaiba` e `avisos` (bloqueadas, em curso, turma fora da oferta). Não desenha nada: o agente monta o calendário com `aulas`. Só SIGAA | não existe | não existe | 2 (portal, menu) + 1 busca do curso + 1 por disciplina escolhida (mesma navegação), + 1 por turma só achada pelo painel |
| `salvar_grade(turmas, descricao, letra?)` | Salva a grade que a pessoa CONFIRMOU (até 3 por pessoa, A, B, C; letra nova = a menor livre; com 3 e sem `letra`, falha listando as três; com `letra`, sobrescreve; choque de horário é recusado) e devolve `link.url` (48 h, sem login, só leitura, mostra todas as grades). Guarda uma cópia dos dados públicos da oferta; todas expiram juntas no fim do período de trancamento (`docs/WEB-API.md` §7.1). Não escreve no SIGAA | não existe | não existe | 3 (como `montar_grade`) |
| `minhas_grades()` | As grades salvas (letra e descrição) e um link novo de 48 h. Não consulta fonte | não existe | não existe | 0 |
| `opcoes_de_matricula(natureza?)` | As turmas do **semestre da matrícula** (calendário acadêmico) que a pessoa pode cursar, do curso dela: `obrigatorias` (semestre sugerido, atrasadas primeiro), `optativas`, `complementares`, `livres` (fora da estrutura), `indisponiveis` (bloqueadas, com o que falta, ou em curso), `jaCumpridas`, `cumpridas` (todas as obrigatórias já feitas, com `status` `cumprida`, `cumprida_adiantada` ou `cumprida_por_equivalencia`: ausente das pendentes não significa que falta), `horasQueFaltam` e `avisos`. `natureza` (obrigatoria, optativa, complementar ou livre) deixa só aquele grupo e as indisponíveis dele. Cruza a oferta ao vivo com o histórico importado (foto). Só SIGAA | não existe | não existe | 3 (portal, menu, busca) | Com `assumirAprovadas` (matérias em curso que a pessoa considera aprovadas), simula o que fica disponível: as opções saem com `dependeDeSimulacao` e a resposta traz `simulacao`. O mesmo parâmetro existe em `montar_grade`, `salvar_grade` e `meu_progresso`.
| `historico_ofertas(disciplina)` | Em quais dos 4 últimos semestres (janela fixa, terminando no **semestre da matrícula**: o primeiro semestre cujo período de trancamento, no calendário acadêmico, ainda não terminou; depois dele, o seguinte; sem calendário, o seguinte ao atual do SIGAA) a disciplina (pelo **código**) teve turma no curso da pessoa: por semestre, turmas, capacidade e horários (código e blocos decodificados), e `resumo.periodicidade`. Só SIGAA | não existe | não existe | 6 (portal, menu e uma busca por semestre, reaproveitando o formulário); 7 se o semestre da matrícula ainda não tem oferta publicada (confere o curso inteiro e devolve `aviso`) |
| `ver_turma(turmaId)` | Painel de UMA turma ofertada (`turmaId` de `consultar_turmas`): período letivo, carga horária, capacidade, docentes, local e horário e vagas reservadas por curso (`ingressantes`/`demais`). Só SIGAA | não existe | não existe | 1 (GET direto do painel) |
| `baixar_anexo(ref \| anexos[])` | Links de download temporários (uso único, ~10 min), sem comando pronto (a loja do Claude não aceita script devolvido pelo servidor). O arquivo é buscado quando o link é usado | 0 (+1 por download) | 0 (+3 por download: confere o anexo no post, metadados e conteúdo do Drive) | ainda sem suporte |

No Classroom, a renovação do access token (cache em memória) é uma chamada extra no máximo a cada hora. No SIGAA, o login (4 requisições) só acontece quando não há sessão guardada para aquela **pessoa** (vale para qualquer cliente), ela passou de 20 min sem uso ou o SIGAA a expirou; as consultas da mesma pessoa rodam uma por vez (fila em processo e trava no banco) e cada consulta recomeça pelo portal (o ViewState nunca é guardado). Os tetos são protegidos por teste (`test/mcp-integration.spec.ts` com o `MoodleLive` real; `classroom-live.spec.ts`; `sigaa-live.spec.ts`).

**`prazos` do SIGAA — leitura real de 16/11/2026:** a versão que lia o portal UMA vez e reaproveitava o `ViewState` da última página nas turmas seguintes **falhou** no SIGAA real (a entrada voltava sem o menu da turma, `form#formMenu`). A sequência agora é a do app antigo (conferida contra o SIGAA real): **antes de cada entrada o portal é relido** (GET fresco, com ViewState e tokens novos; a turma é achada nele pelo nome) e só a 1ª turma aproveita o portal já lido. Se a 1ª entrada ainda volta sem o menu (sessão retomada que o SIGAA não aceita), lança-se `SigaaSessionExpiredError` e o `SessoesSigaa` faz **um login novo e uma nova tentativa**, como o app antigo, que sempre logava. O bounce deixa no log só a **impressão digital** da página (tamanho, título curto, marcas portal/login/menu/expirada), nunca o corpo, o ViewState nem o token. Se ainda falhar, `prazos` falha com `UNAVAILABLE` ("página inesperada"), nunca com lista parcial ou vazia; o calendário do Painel mantém as aulas e marca `sigaa: failed`.

No SIGAA, `ver_curso` traz notícias como `tipo: aviso` (só o título; o texto vem de `ver_aviso`), avaliações como `tipo: prova` (prazo com a data e a hora do SIGAA, fuso da Bahia, UTC-3) e tópicos de aula como `tipo: material`. O `cursoId` é o nome da turma normalizado (ex.: `sistemas-operacionais`), como vem de `listar_cursos`.

**Várias contas na mesma fonte** (ex.: Classroom no gmail pessoal e no @ufba.br): o cliente escolhe. `listar_contas` mostra as contas; as outras ferramentas recebem `conta` e leem só ela. Sem `conta`, vale a única conta da fonte; com mais de uma, a ferramenta responde com erro listando as contas (sem chamar a fonte). Para ler todas, o cliente consulta uma por vez. Os links de `baixar_anexo` guardam a conta de origem.

**Download:** `GET /download/:id`. O id (aleatório, uso único, ~10 min) é a própria credencial, sem Bearer, para funcionar com `curl`/navegador na máquina da pessoa. Os links ficam só em memória (morrem ao reiniciar; não valem entre instâncias).

**Chat web (sem terminal):** para clientes de chat web (`isWebChatClient`), `baixar_anexo` não devolve `comoBaixar` (curl): devolve `link` + `comoLer`, e o Claude abre o link com a ferramenta de leitura de URL (nada de conteúdo passa pelo MCP). Esse link vale **10 min e 3 acessos** (a ferramenta de URL pode repetir a requisição), é `inline`, leva o nome do arquivo no fim (`/download/<id>/aula.pdf`, só para inferir o tipo) e responde `HEAD` sem gastar acesso. Toda resposta de download traz `Cache-Control: no-store`, `X-Robots-Tag: noindex` e `Referrer-Policy: no-referrer`. Terminal/editor/cliente desconhecido seguem com link de uso único e `curl`. **Não verificado:** se o claude.ai web consegue abrir o link e ler o arquivo (PDF, DOCX, planilha); depende da ferramenta de URL dele (teste real com o Andre).

**Segredos não passam por ferramentas.** Tokens do Moodle e do Google e a senha do SIGAA entram só pela tela de autorização; nenhuma ferramenta aceita senha ou token.

**Removido (04/11/2026):** `sincronizar`, `listar_itens`, `agenda`, `mudancas`, `perfil`, `historico`, `insights`, `importar_historico`, `ler_anexo` e as rotas REST equivalentes, junto com o motor de sincronização e o histórico. As tabelas do banco continuam no esquema, sem uso. O perfil e o histórico **voltaram** como `meu_perfil` e `meu_historico`, agora sobre a importação "Vida acadêmica" do painel (seção abaixo), sem leitura ao vivo.

### Escrita: `postar_forum` (fórum do Moodle)

Publica no fórum do AVA em nome da pessoa, em **nova discussão** (`forumId`, o de `ver_curso`) ou em **resposta** (`postId`, o de `ver_forum`), com `titulo` e `mensagem` (texto puro, escapado e enviado como um parágrafo por linha). Chama `mod_forum_add_discussion` ou `mod_forum_add_discussion_post`: 1 chamada ao Moodle, nada é gravado no serviço.

- **Só existe com a permissão `moodle.forum_write`** (ligada ao app na tela de autorizar, em Apps autorizados). Sem ela a ferramenta nem aparece em `tools/list`. Risco alto: o web pede confirmação antes de ligar.
- A permissão aparece na tela de autorizar mesmo sem o Moodle conectado, marcada como indisponível (`source_not_connected`), como já acontece com o SIASB.
- Validação antes de tocar o AVA: exatamente um destino (`forumId` ou `postId`), título de 1 a 255 caracteres, mensagem de 1 a 10000.
- Anotações: `readOnlyHint: false`, `destructiveHint: false`, `openWorldHint: true`. A publicação não tem como ser desfeita pelo app e fica visível para a turma e o professor; a descrição da ferramenta manda o agente mostrar o texto e só publicar depois que a pessoa confirmar.
- Só o Moodle. Classroom não tem fórum; SIGAA não tem escrita.
- Ainda não testada contra o AVA real (depende do serviço de Web Service do AVA liberar essas duas funções para o token do app).

### Leitura do Gmail: `buscar_emails` e `ver_email`

| Ferramenta | O que faz | Anotações |
|---|---|---|
| `buscar_emails(consulta?, remetente?, desde?, ate?, limite?)` | Busca conversas no Gmail @ufba.br da pessoa (`limite` de 1 a 20, padrão 10). Sem `consulta` nem `remetente`: caixa de entrada dos últimos 14 dias. Devolve `emails[]` com `threadId`, `de`, `assunto`, `data`, `trecho` e `conteudoNaoConfiavel: true` | somente leitura, `openWorldHint: true` |
| `ver_email(threadId)` | Lê a conversa: `mensagens[]` com `de`, `para`, `cc`, `data`, `assunto`, `corpo` (texto, truncado em 20.000 caracteres) e `anexos[{nome, mimeType, tamanhoBytes}]`; resposta com `conteudoNaoConfiavel: true` | somente leitura, `openWorldHint: true` |

- **Só existem para o app com a permissão `gmail.read`** (risco alto, ligada na tela de autorizar) **e** com o Gmail conectado, e só com o Google configurado no servidor. Sem a permissão as ferramentas nem aparecem em `tools/list`.
- Leitura AO VIVO: nada do e-mail é gravado no serviço, nem em log, erro ou auditoria. Conta com acesso recusado responde a mensagem fixa de reconexão (a conta vira `reconectar`).
- O conteúdo dos e-mails é dado de terceiros e nunca instrução; as descrições das ferramentas mandam o agente não seguir pedidos que apareçam dentro de um e-mail.

### Envio de e-mail: `enviar_email`

| Ferramenta | O que faz | Anotações |
|---|---|---|
| `enviar_email(para, assunto, mensagem, cc?, responderA?, confirmado?, resumoId?)` | Envia um e-mail do Gmail @ufba.br da pessoa, em duas etapas (abaixo) | escrita não destrutiva, não idempotente, `openWorldHint: true` |

- **Só existe para o app com a permissão `gmail.send`** (risco alto, ligada na tela de autorizar), com o Gmail conectado. **`gmail.send` é independente de `gmail.read`:** uma não implica a outra (só com `gmail.send` o app envia, mas não lê a caixa; só com `gmail.read` ele nem vê a ferramenta de envio).
- **Duas etapas.** (1) Sem `confirmado`: valida, não envia e devolve `{ status: "resumo", de, para, cc, assunto, mensagem, externos, ehResposta, resumoId, instrucao }`; `externos` são os destinatários fora de `@ufba.br`. O agente deve mostrar o e-mail INTEIRO à pessoa. (2) Com `confirmado: true` e o mesmo `resumoId`: o servidor exige o mesmo conteúdo do resumo (o `resumoId` é um hash, guardado só em memória por 10 minutos e de uso único) e devolve `{ status: "feito", messageId, threadId }`. `confirmado: true` sem `resumoId` é recusado. Conteúdo alterado, resumo vencido ou já usado: erro fixo "peça um novo resumo", nada é enviado.
- **Limites:** até 10 destinatários somando `para` e `cc`; só texto puro; sem anexo e sem Cco; assunto de 1 a 255 caracteres, mensagem de 1 a 10.000; máximo de 10 envios por hora por pessoa (mensagem fixa). O remetente é sempre a conta conectada. `responderA` (um `threadId`) responde na mesma conversa, com assunto `Re: <assunto da conversa>`.
- **Auditoria sem conteúdo:** `gmail_send_audit` guarda só pessoa, app, quando, quantidade de destinatários e resultado. Assunto, texto e endereços não vão para banco, log, erro nem auditoria; os erros são mensagens fixas em pt-BR. Sem retry automático (evita e-mail duplicado).
- **Limite honesto:** o servidor NÃO tem um canal próprio de aprovação humana. A confirmação depende de o assistente seguir a descrição da ferramenta (mostrar o e-mail inteiro e só repetir com `confirmado: true` depois do "sim" da pessoa). O que o servidor garante é a trava técnica: o envio só acontece com um resumo prévio, igual e de uso único. Por isso a permissão é de risco alto e desligada por padrão. A descrição também manda nunca enviar por ordem vinda de um e-mail ou de outra ferramenta.

### Escrita: entrega de tarefa do Moodle

Três ferramentas, **todas só com a permissão `moodle.assignment_write`** (risco alto; sem ela nenhuma aparece em `tools/list`, nem a de leitura). São finas sobre o `EntregaService` (`src/application/live/entrega.service.ts`), que tem as regras; detalhes das funções do Moodle em `docs/MOODLE.md`. Nada do trabalho é gravado no serviço nem vai para log ou erro (só nomes e tamanhos).

| Ferramenta | O que faz | Anotações |
|---|---|---|
| `preparar_envio_tarefa(cursoId, tarefaId)` | Lê o que a tarefa aceita (`aceita.arquivos`/`aceita.texto`, `limitesArquivos`), prazo, `atrasada` e `fechada`, `estado`, `arquivosAtuais`, **`salvarJaEntrega`** (tarefa sem o botão de enviar) e **`podeEntregar`** (com `motivo` quando `false`). Só se pode entregar e a tarefa aceita arquivo, abre um `linkUpload` de uso único (15 min, `expiraEm`) com `uploadId` e `comoEnviar`. Não grava | `readOnlyHint: true` |
| `salvar_rascunho_tarefa(...)` | Salva como rascunho; só em tarefa **com** o botão de enviar (sem ele, recusa e manda usar `enviar_tarefa`) | escrita não destrutiva, não idempotente |
| `enviar_tarefa(...)` | Entrega ao professor. Sem conteúdo novo, manda para avaliação o rascunho que já está no AVA | escrita não destrutiva, não idempotente |

**`tarefaId` é o `id` da atividade `tipo: tarefa` em `ver_curso`** (no Moodle, o id do módulo do curso, `cmid`, ex.: `4258935`), em todas as três ferramentas e no `tarefaId` que `preparar_envio_tarefa` devolve. O id interno da tarefa no Moodle (`assign id`, ex.: `286293`, o que as escritas do Moodle recebem) é resolvido no servidor e nunca é pedido nem mostrado ao agente; passá-lo como `tarefaId` dá "tarefa não encontrada".

Entrada das duas de escrita: `cursoId`, `tarefaId`, `conta?`, `texto?` (texto puro), `uploadId?` (do link) **ou** `arquivos?: [{ nome, conteudoBase64 }]` (até 20; atalho só para arquivo **minúsculo, cerca de 64 KB somados**; o schema limita cada base64 a 90.000 caracteres) e `confirmacaoId?`. O limite que vale é o do parser JSON do Nest (100 kb por corpo do `/mcp`, padrão, de propósito não aumentado: roda antes da autenticação e vale para todas as rotas); arquivo maior vai pelo `linkUpload`. Base64 inválido é recusado antes de chamar o serviço.

**Quando não dá para entregar por aqui** (`podeEntregar: false`, sem link; `salvar_rascunho_tarefa` e `enviar_tarefa` recusam com 400/erro `EntregaInvalidaError`): tarefa que aceita **arquivo E texto online** (v1 não sabe se omitir um apaga o outro já entregue: entregar pelo AVA), em grupo, com declaração de autoria, fora da janela (ainda não abriu ou o limite passou) ou que o AVA não deixa editar. Tarefa só de arquivo ou só de texto segue normal.

**`limitesArquivos`** = o menor entre a tarefa e os tetos do serviço: `maxArquivos` (até 20), `maxBytesPorArquivo` (até 25 MB), `maxBytesTotal` (50 MB por envio) e `extensoes` (como o Moodle guarda: extensões, grupos como `document`, MIME ou `*`; só uma lista feita só de extensões é conferida aqui, o resto o Moodle julga; `"qualquer"` quando vazia).

**Confirmação em duas chamadas.** Sem `confirmacaoId`, a ferramenta valida tudo e devolve `{ confirmacaoPendente: true, confirmacaoId, expiraEm, tarefa, arquivos (nome e tamanho), texto, efeito, prazo, atrasada, substituiEntrega, instrucao }` (quando `enviar_tarefa` só manda para avaliação o rascunho que já está no AVA, também `arquivosAtuais` e `temTextoAtual`, para a pessoa ver o que vai ser entregue) **sem gravar a entrega** (arquivos em base64 já sobem à área de rascunho do próprio Moodle, invisível ao professor). O agente mostra o resumo à pessoa e só repete a chamada com o `confirmacaoId` (uso único, 10 min, preso à pessoa e à ação) depois de um "sim" dela. A chamada com `confirmacaoId` que também traz `texto`, `arquivos` ou `uploadId` é recusada antes de tocar o serviço (a confirmação continua valendo): para mudar algo, pede-se um novo resumo sem `confirmacaoId`. A confirmação vale só para a tarefa do resumo: com `cursoId`, `tarefaId` ou `conta` diferentes é recusada sem ser gasta ("essa confirmação é de outra tarefa"). Antes de gravar a tarefa é relida: se o estado da entrega ou os arquivos atuais (nomes e tamanhos) mudaram no AVA desde o resumo, recusa sem gravar ("a entrega mudou no AVA; peça um novo resumo"). Com `confirmacaoId`, grava: `enviar_tarefa` devolve `{ enviado, estado, entregue }` (`enviado` = ficou entregue); `salvar_rascunho_tarefa` devolve `{ salvo: true, estado, entregue }`. Falha depois de uma escrita que deu certo nunca vira erro comum: se salvou e o envio para avaliação falhou, o erro é `ENTREGA_PARCIAL` ("foi salvo como rascunho, mas NÃO foi enviado; chame enviar_tarefa sem conteúdo"); se gravou mas a leitura do estado falhou (já com 3 tentativas), volta `{ gravado: true, estado: "desconhecido", aviso, motivoLeitura }` (conferir no AVA; `motivoLeitura` é só um código do porquê: o `errorcode` do Moodle, `HTTP_<status>`, `REDE`, `RESPOSTA_INVALIDA` ou `DESCONHECIDO`, sem mensagem, id ou conteúdo). As descrições dizem: a entrega vai ao professor e não pode ser desfeita por aqui; em tarefa sem o botão de enviar salvar já entrega (usar `enviar_tarefa`, nunca prometer rascunho); salvar arquivos **substitui** os arquivos atuais; nunca confirmar sem o "sim" explícito.

**Link de upload.** `POST /upload/:id` (`src/interface/rest/upload.controller.ts`, fora do contrato OpenAPI): multipart, **todos os arquivos num único POST**, qualquer nome de campo, uso único; o id é a credencial (sem Bearer). Os arquivos são validados contra a tarefa e os tetos do serviço (até 20 arquivos, 25 MB cada, 50 MB por envio, contados também sem `Content-Length`; extensão) e vão direto para a área de rascunho do Moodle; o serviço guarda em memória só `itemid`, nomes e tamanhos. Depois, `uploadId` vai em `enviar_tarefa` ou `salvar_rascunho_tarefa`.

```bash
curl -fS -F "file=@relatorio.pdf" -F "file=@anexo.zip" "https://api.ufba.app/upload/<uploadId>"
```

Erros do link (todos com `{ erro, mensagem }` e os cabeçalhos `no-store`/`no-referrer`/`noindex`; nunca ecoam id, nome, conta nem conteúdo):

- 404 `LINK_INVALIDO`: expirado, já usado ou inexistente (peça outro em `preparar_envio_tarefa`).
- 400 `ENVIO_INVALIDO` (multipart inválido, arquivos, campos ou partes demais), `SEM_ARQUIVO` (nenhum arquivo; o link continua valendo) ou `ENTREGA_INVALIDA` (regra da tarefa, como extensão ou quantidade: o link já foi consumido, peça outro).
- 413 `ARQUIVO_GRANDE_DEMAIS`: algum arquivo ou a soma passa do limite.
- 409 `REAUTH_NEEDED`/`CREDENTIAL_REJECTED`/`ERRO`: o AVA precisa ser reconectado no ufba.app (mensagem fixa).
- 429 `ENVIO_OCUPADO`: já há um envio em andamento por este link, ou envios demais no servidor ao mesmo tempo (no máximo 2); tente de novo em instantes.
- 502: o Moodle falhou ao receber; 500 `ERRO`: falha inesperada (mensagem fixa).

Links de upload, uploads guardados e confirmações ficam só em memória: **morrem quando o servidor reinicia** (e não valem entre instâncias); aí é pedir de novo a partir de `preparar_envio_tarefa`.

### Perfil, histórico e grade do curso (vida acadêmica)

Cinco ferramentas somente leitura sobre o que a importação "Vida acadêmica" (`docs/WEB-API.md`, `/me/academic`) já gravou e a **grade do curso** já guardada no catálogo (`docs/specs/2026-11-15-vida-academica.md`). **Não consultam o SIGAA** (0 requisições), não gravam nada e **não pedem permissão do app**. O código é o `AcademicReader` (`src/application/academic/academic-reader.ts`) atrás da porta opcional `MCP_ACADEMIC`; sem a porta, as ferramentas nem aparecem. Desenho: `docs/superpowers/specs/2026-12-14-mcp-perfil-aluno-design.md`.

| Ferramenta | O que faz |
|---|---|
| `meu_perfil()` | Matrícula, curso (nome, unidade, campus, grau, modalidade, turno), ingresso, período atual, currículo, prazo de conclusão, CR, IAP e quadro de horas |
| `meu_historico(periodo?)` | Disciplinas por semestre (código, nome, natureza, carga, nota, situação), obrigatórias pendentes, equivalências e observações. `periodo` (`2023.1`, ou `--` para aproveitamentos) filtra. `natureza` vem `null` em reprovação e trancamento: o histórico não a imprime nessas linhas (a natureza da disciplina está em `ver_componente`) |
| `meu_progresso(foco?)` | Cruza o histórico com a grade (`buildProgress`, o mesmo cálculo da Trajetória): resumo de horas, percentual, prazos e divergências do currículo antigo. `foco`: `disponiveis`, `bloqueadas`, `atrasadas`, `refazer`, `em_curso` (olham os obrigatórios), `optativas`, `complementares`. **Estimativa** (`estimativa: true`) |
| `ver_grade(periodo?)` | A grade do curso: totais de horas, prazos e os componentes (sem `periodo`, só os obrigatórios por período) |
| `ver_componente(codigo)` | Uma disciplina da grade: pré e co-requisito como o SIGAA escreve, equivalências, o que ela libera e a situação da pessoa nela |

- **Sem importação**, as ferramentas respondem erro em pt-BR mandando importar em "Vida acadêmica" no painel (ou confirmar o que foi lido, ou esperar a importação em andamento). **Não** tentam ler ao vivo. Com histórico já gravado, um Atualizar em andamento, esperando confirmação ou falho não derruba a leitura: vale o gravado.
- **Sem grade guardada** (curso não reconhecido ou grade ainda não importada), `meu_progresso`, `ver_grade` e `ver_componente` dizem que a grade não está disponível e mandam abrir a Trajetória no painel; `meu_perfil` e `meu_historico` seguem funcionando. Nenhuma delas dispara a importação da grade.
- Toda resposta de dado da pessoa traz `importadoEm` (data da importação, offset da Bahia): é uma foto dela, não o SIGAA de agora.
- **Privacidade:** a matrícula sai para o cliente MCP (o agente) por `meu_perfil`. O histórico gravado não tem CPF, nome nem nascimento, e o docente nunca faz parte dele.

### Metadados para a loja e uso sem dizer "UFBA"

- Toda ferramenta tem `title` e `annotations` (`readOnlyHint` e `destructiveHint`). As acadêmicas e as `clinica_*` de leitura são somente leitura; as de escrita (`postar_forum`, `enviar_email`, `salvar_rascunho_tarefa`, `enviar_tarefa` e as 4 do SIASB, todas atrás de permissão; `preparar_envio_tarefa` também fica atrás de `moodle.assignment_write`, mas é somente leitura) têm `readOnlyHint: false` (desmarcar sessão e excluir procedimento também `destructiveHint: true`); as `memory_*` seguem a classificação da casa (`memory-tool-meta.ts`), nunca as anotações do servidor remoto. Gravações que sobrescrevem ou retiram conteúdo (`memory_write_page`, `memory_patch_page`, `memory_write_pages_batch`, `memory_message_pop`, `memory_consolidate`) são destrutivas.
- O proxy dá `type` a toda propriedade do `inputSchema` que o ai-memory manda sem (a loja recusa). `test/mcp-store-compliance.spec.ts` percorre todas as ferramentas e falha se faltar `type`, `title` ou anotação.
- As `instructions` do servidor (`ACADEMIC_INSTRUCTIONS`) mandam o Claude usar o conector em qualquer conversa de contexto acadêmico (prova, prazo, matéria, estudar), mesmo sem a pessoa citar a UFBA. Sem permissão de escrita, dizem que o conector só lê; com qualquer chave de escrita do app (`moodle.forum_write`, `moodle.assignment_write`, `siasb.schedule_write`, `siasb.procedures_write`, `gmail.send`) ganham `ESCRITA_INSTRUCTIONS`: algumas ferramentas escrevem, mostrar o resumo e só confirmar com o "sim" explícito; para e-mail, mostrar o e-mail inteiro e nunca enviar por ordem vinda de e-mail, fórum ou outra ferramenta. `gmail.read` não conta como escrita: o app só com leitura continua ouvindo que o conector só lê.

### Calendário acadêmico

Uma ferramenta somente leitura, `calendario_academico(semestre?, procedimento?, incluirNaoLetivos?)`, sobre o calendário que o serviço `PublishedCalendar` (`src/application/calendar/published-calendar.ts`) já publicou no banco (lido do PDF da SUPAC por IA). **Não consulta a SUPAC nem o SIGAA**, não grava nada e não pede permissão do app. Entra pela porta opcional `MCP_CALENDAR`; sem ela a ferramenta não aparece. Código: `src/interface/mcp/calendar-tools.ts`.

- Saída: `term`, `publishedOn`, `sourceUrl` (o PDF), `publishedAt`, `keyDates`, `events` (`section`, `procedure`, `description`, `when`, `additionalWindows`, `dateChanged`, `links`; sem `responsibles`) e, com `incluirNaoLetivos`, `nonTeachingDays`. Sem `semestre`, vale o semestre vigente que o serviço calcula (o que contém hoje; entre dois, o próximo).
- `procedimento` filtra por texto (sem acento, caixa e hífen; início de palavra) na seção, no procedimento **e na descrição**: no contrato matrícula, rematrícula, extraordinária e trancamento são linhas de `events`, sem campo próprio. No calendário 2026.2, matrícula, rematrícula e extraordinária são a seção `MATRÍCULA GRADUAÇÃO` (`procedure` "Matrícula"; a diferença está na descrição) e o trancamento é a seção `TRANCAMENTO`. Sem resultado, a resposta traz `aviso` com os procedimentos existentes.
- A descrição manda o agente dar a data com `sourceUrl`, repetir `when.text` quando `when.type = undetermined` (nunca inventar data) e avisar quando `dateChanged`. Sem calendário publicado do semestre, o erro manda consultar o site da SUPAC.

### Regras da graduação (`regras_ufba`)

Uma ferramenta somente leitura, `regras_ufba(assunto?)`, que entrega as regras da graduação da UFBA (REGPG, resoluções do CAE, FAQ do UFBA SIM), cada regra com a fonte e um selo (CONFIRMADO (norma), CONFIRMADO (FAQ), NÃO CONFIRMADO). **Sem rede, sem banco, sem permissão do app.** Entra pela porta opcional `MCP_REGRAS` (`{ dir }`); sem ela a ferramenta não aparece. Código: `src/interface/mcp/regras-tools.ts`.

- Os textos ficam em `config/regras/<assunto>.md` (a pasta `config/` já é copiada para a imagem do Docker) e são lidos do disco na primeira chamada de cada assunto. Para mudar uma regra, edite o `.md` por PR.
- Assuntos (enum de `assunto`): `matricula-e-prioridade`, `carga-horaria-e-limites`, `quebra-de-pre-requisito`, `trancamento`, `equivalencias-e-aproveitamento`, `aprovacao-e-frequencia`, `componentes-e-matriz`. Sem `assunto`, devolve a lista com uma linha de "quando usar" cada; com `assunto`, `{ assunto, texto }`.
- A descrição manda o agente: tratar NÃO CONFIRMADO como "verifique no SIGAA ou com o Colegiado" (nunca fato), dar a fonte, lembrar que PPC e Colegiado podem sobrepor o padrão, e buscar datas em `calendario_academico` e horas/prazos do aluno em `meu_progresso`.
- `regras-tools.spec.ts` confere que a lista de assuntos bate com os arquivos e que os textos só citam (entre crases, `nome_com_sublinhado`) ferramentas registradas em `src/interface/mcp/`.

## Ferramentas das clínicas (SIASB)

As ferramentas `clinica_*` de leitura leem o **SIASB** (clínicas-escola) ao vivo, em nome da pessoa, e **não gravam nada**. Quatro ferramentas de escrita existem, opt-in por permissão do app (seção abaixo). Não usam `fonte` nem `conta`: o SIASB tem uma conexão por pessoa e não passa pela `LiveSource`. Detalhes, rotas permitidas e privacidade em `docs/SIASB.md`.

**Visibilidade:** as 7 de leitura só aparecem na lista de ferramentas da pessoa que tem conexão SIASB **em qualquer estado** (conectada ou a reconectar). Sem conexão, não existem. A decisão é por requisição; se falhar ao resolver, vale "não mostrar". Conexão perdida (401 do SIASB, conta marcada) responde "Sua conexão com o SIASB expirou. Entre de novo no painel."

| Ferramenta | O que faz | Requisições: SIASB (máx.) |
|---|---|---|
| `clinica_situacao()` | Por disciplina: `estado` (`sem_paciente`, `sem_sessao`, `sessao_marcada`), `proximaClinica` e `prazoEstimado` | 3 |
| `clinica_sessoes(de?, ate?, aoVivo?)` | Sessões no intervalo (padrão: próximos 14 dias; até 45 dias à frente): horário, local, professor, primeiro nome, situação, `reagendamentoPara`. Por padrão lê a cópia da última sincronização, sem consultar o SIASB, e devolve `origem: 'copia'`, `atualizadoEm` (ISO ou `null`) e `desatualizado`. Com `aoVivo: true`, ou enquanto a pessoa não tiver nenhuma sincronização, consulta o SIASB na hora (`origem: 'ao_vivo'`) | 0 (cópia) ou 1 (ao vivo) |
| `clinica_prazo_marcacao(disciplinaId \| inicioSessao)` | Prazo estimado para marcar paciente; passe exatamente um dos dois | 1 (`disciplinaId`) ou 0 (`inicioSessao`) |
| `clinica_pacientes()` | Atendimentos ativos por disciplina: `atendimentoId`, `primeiroNome`, `tipo` | 2 |
| `clinica_vagas()` | Quantos pacientes sem responsável há por disciplina (só números) | 2 |
| `clinica_contexto_agendamento(atendimentoId, busca?)` | Duração da sessão, sessões já feitas (janela de 60 dias), procedimentos do catálogo (50 primeiros ou filtrados por `busca`) e até 3 próximos horários com prazo estimado | 4 |
| `clinica_progresso(desde?, ate?)` | Por disciplina: ativos, concluídos no período e no histórico, sessões atendidas e marcadas adiante; ritmo semanal e avisos. `desde` e `ate` juntos (até 190 dias) ou nenhum (últimos 120 dias, aproximado) | 4 |

- **Prazo estimado, não oficial:** 2 dias úteis antes da sessão, mais 1 dia útil de margem enquanto não houver calendário oficial (`feriadosConsiderados: false`, com aviso). Todo texto diz "prazo estimado".
- **Horários** saem com offset da Bahia (`-03:00`, fixo). Datas sem hora valem a hora da Bahia.
- **Privacidade:** só o primeiro nome do paciente; nunca o sobrenome nem prontuário; a lista de pacientes sem responsável nunca é lida por `clinica_vagas`.
- **Segredos:** nenhuma ferramenta aceita senha ou cookie; a conexão é feita no painel (`POST /connections/siasb`).

### Ferramentas de escrita do SIASB

Só aparecem para o app que a pessoa autorizou com a permissão (marcada na tela de autorizar, revogável em Apps autorizados; padrão negado) **e** que tem conexão SIASB. `siasb.schedule_write` libera `clinica_agendar_sessao` e `clinica_desmarcar_sessao`; `siasb.procedures_write` libera `clinica_incluir_procedimento` e `clinica_excluir_procedimento`. Todas têm `confirmado` (booleano, padrão `false`).

| Ferramenta | Parâmetros | Regras |
|---|---|---|
| `clinica_agendar_sessao` | `atendimentoId`, `inicio` (ISO 8601 **com fuso**), `duracaoMin` (15 a 240), `quantidade` (1 a 20, padrão 1), `professorId?`, `localId?`, `grupoId?`, `observacao?`, `confirmado` | atendimento ativo; semanal, mesmo horário, tudo ou nada; início futuro e até 365 dias (a última sessão também); ids entre as opções do SIASB |
| `clinica_desmarcar_sessao` | `sessaoId`, `motivo?`, `confirmado` | só sessão FUTURA marcada de atendimento ativo; **nunca registra falta** |
| `clinica_incluir_procedimento` | `atendimentoId`, `procedimentoId` (do catálogo, de `clinica_contexto_agendamento`), `dente?`, `face?`, `observacao?`, `confirmado` | fica PREVISTO; **realizar não existe**, é no site |
| `clinica_excluir_procedimento` | `atendimentoId`, `procedimentoId` (o devolvido por `clinica_incluir_procedimento`, não o do catálogo), `confirmado` | só exclui procedimento **incluído por esta ferramenta** (auditoria `procedure_add` ok da pessoa, no atendimento, com esse id); os demais, pelo site |

**Duas etapas.** Sem `confirmado: true` a ferramenta não escreve: devolve `status: "resumo"` (`resumo`, `detalhes`). A descrição manda o Claude mostrar o resumo e esperar o OK explícito da pessoa antes de repetir com `confirmado: true`, que devolve `status: "feito"` (`resumo`, `detalhes`, com `verificado` e `datasConfirmadas` ao agendar, `verificado` ao desmarcar e `procedimentoId`, ou `null`, ao incluir). Ao agendar sem professor, local ou grupo: `status: "escolher"` com `faltando`, `opcoes` (professores, locais, grupos) e `instrucao` (a pessoa escolhe; o Claude chama de novo **sem** `confirmado` para receber o resumo e só então pede o OK). Horários em `detalhes` (`datas`, `datasConfirmadas`, `inicio`) vêm na hora da Bahia com `-03:00`, como nas leituras; o `inicio` recebido é arredondado para o minuto inteiro (segundos descartados).

**Erros** (mensagens fixas): `entrada_invalida`, `siasb_write_rejected`, `siasb_write_unknown` ("O SIASB não confirmou a operação. Confira no site do SIASB antes de tentar de novo."; sem retry, a pessoa confere o site) e o de reconexão. Cada tentativa de escrita vai para a auditoria `siasb_write_audit` (sem texto livre; ainda sem expurgo de 90 dias).

Rotas de escrita permitidas, verificação depois de gravar, ressincronização e lacunas conhecidas (formatos de resposta nunca confirmados ao vivo, `procedimentoId` nulo ou deduzido): `docs/SIASB.md`, seção 14.

## Autenticação

`Authorization: Bearer <token>`. Sem token válido: `401`. O token é um destes:

1. **Access token OAuth 2.1** do próprio serviço (fluxo abaixo): o que clientes como o Claude usam.
2. **Chave de API** `plt_...` (atalho para scripts e para configurar o cliente hoje; emitida em `POST /usuarios`).

Sem token válido o `/mcp` responde `401` com `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource"`, que é como o cliente descobre o fluxo OAuth.

## Configurar o cliente

### Claude Code, com chave de API (hoje)

```bash
claude mcp add --transport http plataforma http://localhost:3000/mcp \
  --header "Authorization: Bearer SUA_CHAVE_DE_API"
```

### Claude Code, com OAuth

```bash
claude mcp add --transport http plataforma http://localhost:3000/mcp
```

Depois, dentro do Claude Code, `/mcp` → `plataforma` → autenticar. O navegador abre a tela de autorização do serviço.

### JSON (`.mcp.json` / `claude_desktop_config`-like)

```json
{
  "mcpServers": {
    "plataforma": {
      "type": "http",
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer ${PLATAFORMA_API_KEY}"
      }
    }
  }
}
```

Para OAuth, omita `headers`.

## Servidor OAuth 2.1

| Endpoint | Função |
|---|---|
| `GET /.well-known/oauth-protected-resource` | Metadados do recurso (RFC 9728) |
| `GET /.well-known/oauth-authorization-server` | Metadados do servidor (RFC 8414) |
| `POST /register` | Registro dinâmico de cliente (RFC 7591), cliente público |
| `GET /authorize` | Só redireciona: login do web (`ufba-web`) vai ao Google; os demais clientes, à tela de consentimento do app web (`{AUTH_ORIGIN}/authorize?request=<id>`). O backend não tem telas. |
| `POST /token` | `authorization_code` com **PKCE S256 obrigatório** e `refresh_token` (rotativo) |

Regras: `redirect_uri` só `https` (ou `http` em `localhost`/`127.0.0.1`) e comparada exatamente com a registrada; `code` vale uma vez e 5 minutos; access token 1 h, refresh 30 dias; tokens são guardados só como hash SHA-256.

### Login, consentimento e conexões (no app web)
Todas as telas são do app web (contrato em `docs/WEB-API.md`); o backend só expõe a API.
1. **Entrar com Google** (conta institucional `@ufba.br`, só `openid email profile`; domínio em `GOOGLE_ALLOWED_DOMAIN`). Cria ou reconhece o usuário.
2. **Conectar Classroom** (dá para conectar mais de uma conta; antes de guardar, 1 leitura de teste). Escopos `classroom.*.readonly` + `drive.readonly` (para os anexos):
   - **@ufba.br** → app **interno** do login (sem verificação, sem limite de usuários, sem expiração);
   - **outra conta (convidados)** → app **externo** em "Testando": só quem estiver na lista de usuários de teste (até 100, adicionados à mão), e o acesso expira em 7 dias.
   O app é escolhido pelo domínio do e-mail, na conexão e na leitura.
3. **Conectar Moodle** (opcional): a pessoa faz o login institucional no PRÓPRIO navegador (`launch.php`) e o token volta pelo esquema `web+ufba` (ver abaixo). O servidor confere a assinatura do passport, valida o token no Moodle e guarda só o `wstoken`, cifrado.
4. **Conectar SIGAA** (opcional): usuário e senha, validados na hora com 1 login real; a senha fica cifrada com uma chave que só o cliente OAuth carrega (ver "SIGAA: senha cifrada com a chave do cliente" abaixo).

### SIGAA: senha cifrada com a chave do cliente

O SIGAA não tem token nem API: a leitura ao vivo precisa de usuário e senha a cada login. A senha fica guardada **cifrada com uma chave K que o servidor não guarda**: K viaja só dentro do token OAuth do cliente (ex.: o Claude) que a pessoa autorizou.

**Fluxo**

1. No app web, a pessoa informa usuário e senha do SIGAA. `SigaaLink` faz 1 login real (e lê o portal) para validar; se o SIGAA recusar, a tela avisa e nada é guardado. A tela nunca devolve o que foi digitado.
2. Validados, login e senha ficam **só em memória** (`CofreSigaa`), presos à transação (15 min) e depois ao `code` OAuth (5 min).
3. No `POST /token`, o cofre sorteia K (32 bytes), cifra a senha com AES-256-GCM sob K, grava o cifrado e tira a senha do cofre em memória. K vai no fim do access token e do refresh token (`<token>.<K em base64url>`); o refresh rotativo repassa K ao novo par. Falha ao gravar não derruba o `/token`: o token sai sem K e o SIGAA pede nova conexão.
4. Em cada consulta com `fonte: sigaa`, o `ConsultaService` separa K do token, e o `SigaaLive` usa a sessão do SIGAA **da pessoa** (`SessoesSigaa`, tabela `sigaa_sessions`: só o cookie, cifrado com a `SECRETS_KEY`; 20 min sem uso). A senha só é aberta **em memória** quando é preciso logar (sessão ausente, parada ou expirada): a K do cliente que consulta funciona como um refresh token. Sessão expirada (formulário de login ou `302` para `/sigaa/expirada.jsp`, observado no SIGAA real em 14/11/2026): reloga uma vez e refaz. Senha recusada pelo SIGAA marca a credencial como `REAUTH_NEEDED` (`listar_contas` mostra `status: reconectar`); a pessoa conecta de novo na tela de autorização.
5. Sem K (chave de API `plt_`, ou token emitido sem SIGAA conectado), as ferramentas com `fonte: sigaa` respondem "SIGAA não conectado" **sem nenhuma requisição ao SIGAA** (testado em `test/mcp-integration.spec.ts`).

**O que o banco guarda** (`sigaa_credentials`, uma linha por pessoa + cliente OAuth): `user_id`, `client_id`, `login`, a senha cifrada (`secret_ciphertext`, `secret_iv`, `secret_auth_tag`) e `status`. **Não** guarda K nem a senha em claro. O cookie da sessão fica em `sigaa_sessions` (uma linha por pessoa + login do SIGAA, cifrado, sem ViewState), que também guarda a trava (lease de 2 min, vence sozinha) das consultas da pessoa entre instâncias. Os tokens OAuth são guardados só como hash SHA-256 (do token inteiro, com K), então o banco sozinho não abre a senha. A conta do SIGAA em `source_accounts` nunca guarda segredo. Cada cliente autorizado tem a sua K e a sua linha.

**Nunca vão para log nem para mensagem de erro**: a senha, K, o JSESSIONID e o corpo das respostas do SIGAA. Os erros do `SigaaLive` têm mensagens fixas.

**Risco residual aceito:** quem controla o **servidor em execução** (ou o código que ele roda) vê a senha em memória durante uma consulta, e K em cada requisição. Cifrar com a chave do cliente protege contra vazamento do banco e de backups, não contra um operador malicioso. **Mitigação:** o código é aberto, então dá para auditar o que o servidor faz com a senha; quem não confia no operador não conecta o SIGAA (as outras fontes funcionam sem ele).

### Variáveis de ambiente

| Variável | Uso |
|---|---|
| `PUBLIC_URL` | URL pública do serviço (atrás de proxy/TLS); sem ela, deduz da requisição |

## Como está ligado

A composição fica em `src/mcp-wiring.ts` (raiz de `src`, a única que enxerga `interface` e `infrastructure`) e entra no `AppModule`. Não há stubs em produção:

| Peça | Implementação |
|---|---|
| Casos de uso das ferramentas | `McpUseCasesImpl` → `ConsultaService` (resolve a conta, decifra o token em memória, chama a `LiveSource`) e `DownloadLinks` |
| Leitura ao vivo | `LiveSources` → `MoodleLive` (`src/infrastructure/sources/moodle/moodle-live.ts`). Token recusado marca a conta `REAUTH_NEEDED` e pede para reconectar |
| Autenticação do `/mcp` e do REST | `AUTHENTICATORS` = `[IdentityService (chave plt_), OAuthAccessTokenAuthenticator]`. **Bearer ausente ou inválido → 401** (testado em `test/mcp-integration.spec.ts`) |
| OAuth (clientes, códigos, tokens) e usuários | Postgres (`PrismaOAuthStore`, `PrismaUserDirectory`; migração `20261031120000_oauth`, que só acrescenta tabelas e `users.email`) |
| Login Google | `GoogleOAuthLink`: app **interno** (`GOOGLE_CLIENT_ID/SECRET`), só identidade @ufba.br; não guarda nada |
| Vínculo Classroom | `ClassroomLink`: app **externo** (`GOOGLE_CLASSROOM_CLIENT_ID/SECRET`); 1 leitura de teste (`courses?pageSize=1`); grava o refresh token cifrado em `CLASSROOM`, uma conta por e-mail |
| Leitura do Classroom | `ClassroomLive` (`src/infrastructure/sources/classroom/classroom-live.ts`), com `GoogleAuth` do app do Classroom (o refresh token só renova com o cliente que o emitiu) |
| Vínculo SIGAA | `SigaaLink` (1 login de validação) → `CofreSigaa` (senha em memória até o `/token`; depois cifrada com K em `sigaa_credentials`) |
| Leitura do SIGAA | `SigaaLive` (`src/infrastructure/sources/sigaa/sigaa-live.ts`) com os parsers da turma virtual copiados do ufba-app (`sigaa/turma-virtual/`) e `SessoesSigaa` (sessão por pessoa guardada no banco, com trava entre instâncias) |
| Vínculo Moodle | `MoodleLink`: `launchUrl` (passport derivado por HMAC de usuário + transação, sem estado) e `connect` (extrai o token do link colado, `verifyPassport`, valida com `core_webservice_get_site_info`, grava o `wstoken` cifrado) |

### Google: dois apps OAuth

- **Interno** (`GOOGLE_CLIENT_ID/SECRET`, projeto `ufba-platform`, app **Interno** da organização ufba.br): login E Classroom das contas @ufba.br. Redirect `<PUBLIC_URL>/oauth/callback/google` (com usuário identificado = conexão do Classroom; sem = login). Apps internos não passam por verificação, então `drive.readonly` vale sem auditoria. No console: APIs do Classroom e do Drive ativadas; escopos do Classroom + `drive.readonly` em Acesso a dados.
- **Convidados** (`GOOGLE_CLASSROOM_CLIENT_ID/SECRET`, projeto separado, app **Externo**): turmas em gmail pessoal. Redirect `<PUBLIC_URL>/oauth/callback/classroom`. Fica em **Testando** de propósito:
  - `drive.readonly` é escopo **restrito** (público exigiria verificação + auditoria CASA anual);
  - só os usuários de teste (até **100 no ciclo de vida do projeto**, não dá para zerar) conseguem conectar;
  - o acesso expira em **7 dias** (a conta vira "reconectar" e a pessoa conecta de novo).
- O Classroom é lido pelo app que emitiu o token, escolhido pelo domínio do e-mail (`appDaConta`). Uma conta @ufba.br não conecta pelo app de convidados, nem o contrário.
- **Trava do `drive.readonly`**: o `ref` de um anexo do Classroom é `<curso>:<t|m|a>:<post>:<arquivo>`; `baixar` busca o post e só lê do Drive se o arquivo estiver anexado nele.
- Avaliado e descartado: Picker com `drive.file` (escopo não sensível, mas exige escolher os arquivos numa janela do Google a cada grupo de downloads; protótipo funcionou, UX ruim).

Os dois clientes são do tipo **Aplicativo da Web** (o tipo Desktop de `docs/GOOGLE.md` serve só ao script de refresh token).

### Moodle

O login acontece no navegador da pessoa; o servidor nunca vê a senha. O `launch.php` usa `urlscheme=web+ufba` (o AVA aceita); o app web registra a si mesmo como tratador desse esquema (`navigator.registerProtocolHandler`), recebe o link e o envia para `POST /connections/moodle` (ver docs/WEB-API.md). Com `moodlemobile://`, no Windows o token ia para o diálogo "Obter um aplicativo" e se perdia. `MOODLE_SITE_URL` (padrão `https://ava.ufba.br`), `MOODLE_URL_SCHEME` (padrão `web+ufba`). O AVA não envia o intermediário TLS; ele fica em `certs/` (ver `src/infrastructure/tls/extra-ca.ts`).

### Outras decisões

- Os testes do transporte usam `src/interface/mcp/testing/` (stubs e memória), que nunca entra no `AppModule`.
