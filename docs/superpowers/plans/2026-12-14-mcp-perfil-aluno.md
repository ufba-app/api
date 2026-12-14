# MCP: perfil, histórico e progresso do aluno — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cinco ferramentas MCP somente leitura (`meu_perfil`, `meu_historico`, `meu_progresso`, `ver_grade`, `ver_componente`) sobre o histórico importado e a grade do curso, para o agente saber quem o aluno é e cruzar o que ele fez com o que o curso pede.

**Architecture:** Um serviço novo de aplicação, `AcademicReader`, lê só o que já está gravado (`AcademicRepository` + `CatalogService.readView`) e reaproveita `buildProgress` e `CurriculumGraph`. Uma porta opcional `McpAcademic` (molde da `McpClinica`) o expõe à camada MCP, onde `academic-tools.ts` registra as ferramentas. Sem SIGAA, sem permissão nova, sem migração.

**Tech Stack:** NestJS 11, TypeScript, Zod (`zod/v4`), `@modelcontextprotocol/sdk`, Jest.

**Spec:** `docs/superpowers/specs/2026-12-14-mcp-perfil-aluno-design.md`

## Global Constraints

- Identificadores de código em **inglês**; textos para a pessoa (descrições das ferramentas, mensagens de erro) e chaves do JSON devolvido ao agente em **pt-BR**, como as demais ferramentas.
- Camadas: `domain` ← `application` ← `interface` (`test/architecture.spec.ts` quebra o build se violar). `AcademicReader` fica em `application`; `interface/mcp` só importa de `application`/`domain`.
- Leitura apenas do gravado: nenhuma chamada ao SIGAA, ao Moodle ou ao Google; **não** chamar `CatalogService.ensureCurriculum` nem `AcademicImports.start`.
- Sem permissão nova (`registerPermissionedTool` não entra) e sem migração, sem mexer em `openapi.json` nem em rota REST.
- Toda ferramenta: `title` e `annotations` `{ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }` (exigido por `test/mcp-store-compliance.spec.ts`); todo campo do `inputSchema` com `type` (Zod resolve).
- Toda resposta de dado da pessoa traz `importadoEm` (ISO com offset da Bahia, via `toBahiaIso` de `clinica-tools.ts`) e as de progresso trazem `estimativa: true`.
- Testes nunca usam rede. Antes de "pronto": `npm run build`, `npm test` e `npx tsc --noEmit -p tsconfig.json` verdes.
- Git: commits em branch nova (`feat/mcp-perfil-aluno`), em worktree próprio a partir de `origin/main` (a pasta principal está numa branch de outro assunto). Commits terminam com a linha `Co-Authored-By` indicada pelo ambiente. Sem push, PR nem merge sem pedido. `git config claude.prMaxLines` deste repo é `0` (regra desligada).
- Node 22 do WinGet no PATH (ver `CLAUDE.md` do repo, seção Comandos).

## Review Focus

1. **Atualizar em andamento:** pessoa com histórico gravado e importação `RUNNING`/`NEEDS_CONFIRMATION`/`FAILED` de uma atualização → as ferramentas servem o histórico gravado, sem erro (o erro de "importe" só vale sem histórico gravado). Teste na Task 1.
2. **Matrícula ou ingresso nulos** (o portal não os trouxe) → `null` no JSON, sem quebrar. Teste na Task 1.
3. **Curso não resolvido** (`programId` nulo no estado da importação) ou grade ainda não guardada → `meu_perfil` e `meu_historico` funcionam; `meu_progresso`, `ver_grade` e `ver_componente` respondem que a grade não está disponível e mandam abrir a Trajetória no painel. Teste na Task 2.
4. **`periodo` sem disciplinas** (ou `"--"` do aproveitamento de estudos) → lista vazia ou as linhas sem semestre, nunca erro. Teste na Task 1.
5. **`codigo` com minúsculas/espaços** em `ver_componente` → normalizado (`trim` + maiúsculas); código fora da grade → erro claro em pt-BR, não exceção crua. Teste na Task 2.

---

### Task 1: `AcademicReader`: perfil e histórico

**Files:**
- Create: `src/application/academic/academic-reader.ts`
- Test: `src/application/academic/academic-reader.spec.ts`

**Interfaces:**
- Consumes: `AcademicRepository` (`findTranscript`, `findProfile`, `getImport`), `CatalogService`, `programLabelFor(raw: string): ProgramLabel` (`./program-label`), `TranscriptContract` (`./transcript/contract`). Fakes de teste: `InMemoryAcademic`, `perfectTranscript`, `curriculumOf` (`test/support/academic-fake.ts`), `InMemoryCatalog`, `FakeCatalogSource`, `sampleCurriculum` (`test/support/catalog-fake.ts`); monte o cenário como `montar()` de `academic-imports.spec.ts`, gravando o histórico direto com `repo.replaceTranscript` e `repo.saveProfile` (não é preciso rodar a importação).
- Produces:
  ```ts
  export type NotReadyReason = 'NEVER_IMPORTED' | 'IMPORT_RUNNING' | 'NEEDS_CONFIRMATION' | 'CURRICULUM_UNAVAILABLE';
  export class AcademicNotReadyError extends Error { constructor(readonly reason: NotReadyReason) } // message pt-BR por reason
  export interface ProfileView {
    registration: string | null; program: { name: string; label: ProgramLabel }; entryTerm: string | null;
    currentTerm: number; curriculum: string; completionDeadline: { standard: string; maximum: string };
    indices: { cr: number | null; iap: number | null }; hours: TranscriptContract['hours'];
    verified: boolean; importedAt: Date | null;
  }
  export interface HistoryView {
    importedAt: Date | null;
    terms: { term: string; components: TranscriptContract['components'] }[]; // ordem cronológica; "--" por último
    pending: TranscriptContract['pendingMandatory']['items'];
    equivalences: string[]; notes: string[];
  }
  export class AcademicReader {
    constructor(repo: AcademicRepository, catalog: CatalogService);
    profile(userId: string): Promise<ProfileView>;
    history(userId: string, term?: string): Promise<HistoryView>;
  }
  ```

- [ ] **Step 1: Write failing tests** em `academic-reader.spec.ts`:
  - `profile` com histórico e perfil gravados devolve `registration`, `entryTerm`, `program.name` e `program.label.name` (via `programLabelFor`), `currentTerm`, `indices`, `hours`, `verified` e `importedAt` do estado da importação.
  - Sem histórico e sem importação: rejeita com `AcademicNotReadyError` `reason: 'NEVER_IMPORTED'`; estado `RUNNING` → `'IMPORT_RUNNING'`; `NEEDS_CONFIRMATION` → `'NEEDS_CONFIRMATION'`; `FAILED` → `'NEVER_IMPORTED'`. A `message` de cada um é pt-BR, e a de `NEVER_IMPORTED` contém `Vida acadêmica` e `meu.ufba.app`.
  - (Review Focus 1) Com histórico gravado e estado `RUNNING`, `profile` e `history` devolvem os dados, sem erro.
  - (Review Focus 2) `findProfile` devolvendo `{ registration: null, program: null, entryTerm: null }` → `registration` e `entryTerm` `null`.
  - `history()` agrupa por `term`, `pending` e `equivalences`/`notes` do contrato; `history(userId, '2023.1')` devolve só esse semestre; (Review Focus 4) `history(userId, '1999.1')` → `terms: []`; `history(userId, '--')` devolve as linhas sem semestre.
- [ ] **Step 2: Run** `npx jest src/application/academic/academic-reader.spec.ts` → FAIL (módulo inexistente).
- [ ] **Step 3: Implement** `AcademicReader.profile` e `history` e `AcademicNotReadyError`. "Histórico gravado" = `repo.findTranscript(userId) !== null` (não use o status da importação para isso); sem ele, o `reason` sai do status de `repo.getImport`. `importedAt` vem de `repo.getImport(userId)`. `terms` ordenados por `term` (string `AAAA.N` ordena certo), com `"--"` no fim.
- [ ] **Step 4: Run** o mesmo comando → PASS.
- [ ] **Step 5: Commit** `feat(academic): AcademicReader lê perfil e histórico gravados` (inclui o design e este plano em `docs/superpowers/` neste primeiro commit).

### Task 2: `AcademicReader`: progresso, grade e componente

**Files:**
- Modify: `src/application/academic/academic-reader.ts`
- Test: `src/application/academic/academic-reader.spec.ts`

**Interfaces:**
- Consumes: Task 1; `toProgressInput` e `ProgressView` de `./academic-imports`; `buildProgress`, `Progress`, `ComponentProgress` (`src/domain/academic/progress.ts`); `CatalogService.readView(programId): Promise<CurriculumView | null>` (`CurriculumView = { curriculum, components, graph }`, `./curriculum-graph-cache`); `CurriculumGraph.unlocks(code): string[]`.
- Produces:
  ```ts
  export interface ProgressResult { importedAt: Date | null; progress: Progress }
  export interface GradeResult {
    curriculum: CatalogCurriculum; // totais de horas e prazos (min/avg/max)
    components: CatalogComponent[]; // filtrados por período quando informado
  }
  export interface ComponentResult {
    component: CatalogComponent;
    unlocks: { code: string; name: string }[];
    mine: ComponentProgress | null; // estado da pessoa nele; null se achar na grade mas não no cálculo
  }
  export class ComponentNotFoundError extends Error { readonly code = 'component_not_found' }
  // AcademicReader ganha:
  progress(userId: string): Promise<ProgressResult>;
  grade(userId: string, term?: number): Promise<GradeResult>;      // sem term: todos os componentes
  component(userId: string, code: string): Promise<ComponentResult>;
  ```

- [ ] **Step 1: Write failing tests** (cenário da Task 1 + catálogo com `programId` no estado da importação e `catalogSource.components = curriculumOf(perfectTranscript())`, lido por `catalog.ensureCurriculum` no `montar` do teste, não pelo reader):
  - `progress` iguala `buildProgress(toProgressInput(transcript), { ...view.curriculum, components: view.components })` e traz `importedAt`.
  - (Review Focus 3) `programId` nulo, ou grade não guardada → `AcademicNotReadyError` `'CURRICULUM_UNAVAILABLE'`, com a `message` mandando abrir a Trajetória no painel; sem histórico → os erros da Task 1.
  - `grade(userId)` devolve o currículo e todos os componentes; `grade(userId, 3)` só os do período 3.
  - `component(userId, '  fisd36 ')` acha `FISD36` (trim + maiúsculas), traz `unlocks` com `{ code, name }` dos que ele libera (via `graph.unlocks`, nomes da grade) e `mine` com `state` e `lastAttempt`.
  - (Review Focus 5) código fora da grade → `ComponentNotFoundError` com `message` pt-BR citando o código.
  - Nenhum desses métodos chama `catalog.ensureCurriculum` (espie e confirme zero chamadas).
- [ ] **Step 2: Run** `npx jest src/application/academic/academic-reader.spec.ts` → FAIL.
- [ ] **Step 3: Implement** `progress`, `grade` e `component`. Resolva `programId` por `repo.getImport(userId)?.programId` e a grade por `catalog.readView`; `progress` repete o cálculo de `AcademicImports.progress` (mesma chamada a `buildProgress`), sem o grafo de arestas. `mine` = achar o código em `required`, `electives` ou `complementary` do `Progress`.
- [ ] **Step 4: Run** o mesmo comando → PASS.
- [ ] **Step 5: Commit** `feat(academic): AcademicReader cruza histórico e grade do curso`.

### Task 3: Ferramentas MCP

**Files:**
- Create: `src/interface/mcp/academic-tools.ts`
- Modify: `src/interface/mcp/mcp-ports.ts` (porta `McpAcademic` e `MCP_ACADEMIC`), `src/interface/mcp/mcp-tools.ts` (5º parâmetro e `ACADEMIC_INSTRUCTIONS`), `src/interface/mcp/mcp.controller.ts`, `test/mcp-store-compliance.spec.ts`
- Test: `src/interface/mcp/academic-tools.spec.ts`

**Interfaces:**
- Consumes: Task 1 e 2 (`AcademicReader` e seus tipos), `run`/`falha`/`json` (`./tool-result`), `toBahiaIso` (`./clinica-tools`), `McpPrincipal`.
- Produces:
  ```ts
  // mcp-ports.ts
  export const MCP_ACADEMIC = Symbol('MCP_ACADEMIC');
  export type McpAcademic = Pick<AcademicReader, 'profile' | 'history' | 'progress' | 'grade' | 'component'>;
  // academic-tools.ts
  export const FERRAMENTAS_ACADEMICAS = ['meu_perfil', 'meu_historico', 'meu_progresso', 'ver_grade', 'ver_componente'] as const;
  export function registerAcademicTools(server: McpServer, academic: McpAcademic, p: McpPrincipal): void;
  // mcp-tools.ts
  export function buildMcpServer(uc, p, memory?, clinica?, academic?: McpAcademic): McpServer;
  ```
  Entradas (Zod): `meu_historico { periodo?: string }`; `meu_progresso { foco?: 'disponiveis' | 'bloqueadas' | 'atrasadas' | 'refazer' | 'em_curso' | 'optativas' | 'complementares' }`; `ver_grade { periodo?: number (inteiro ≥ 1) }`; `ver_componente { codigo: string }`; `meu_perfil` sem entrada.
  Saídas (chaves pt-BR; `importadoEm` em todas as de dado da pessoa; só `ver_grade` não tem):
  - `meu_perfil`: `{ matricula, curso: { nome, unidade, campus, grau, modalidade, turno }, ingresso, periodoAtual, curriculo, prazoConclusao: { padrao, maximo }, cr, iap, horas, verificado, importadoEm }`.
  - `meu_historico`: `{ periodos: [{ periodo, disciplinas: [{ codigo, nome, natureza, carga, nota, situacao }] }], pendentes: [{ codigo, nome, carga, matriculado }], equivalencias, observacoes, importadoEm }`.
  - `meu_progresso`: `{ estimativa: true, resumo: { curriculo, mesmoCurriculo, horas, percentualConcluido, horasObrigatoriasACursar, periodoAtual, prazos: { minimo, medio, maximo }, divergencias }, componentes?: [...] , importadoEm }`; `componentes` só existe com `foco`, com `codigo, nome, carga, natureza, periodo, situacao, preRequisitosFaltantes, preRequisitoNaoVerificavel, atrasada, refazer, ultimaTentativa`.
  - `ver_grade`: `{ curriculo: { codigo, cargaTotal, cargaObrigatoria, optativaMinima, complementarMinima, periodos: { minimo, medio, maximo } }, componentes: [{ codigo, nome, carga, natureza, periodo, preRequisito, coRequisito }] }`; sem `periodo`, só obrigatórios, ordenados por período; com `periodo`, todos os daquele período.
  - `ver_componente`: `{ codigo, nome, carga, natureza, periodo, unidade, preRequisito, coRequisito, equivalencias, libera: [{ codigo, nome }], minhaSituacao: { situacao, ultimaTentativa, preRequisitosFaltantes } | null, importadoEm }`.

- [ ] **Step 1: Write failing tests** em `academic-tools.spec.ts`, com cliente MCP em memória como `mcp.spec.ts` (`buildMcpServer` + `InMemoryTransport`) e um `McpAcademic` falso (`jest.fn`):
  - Com `academic`, `listTools` inclui exatamente `FERRAMENTAS_ACADEMICAS` além das de sempre; sem `academic`, nenhuma delas aparece.
  - Todas têm `title` e `annotations.readOnlyHint === true`.
  - Cada ferramenta repassa `p.userId` e os argumentos ao método certo (`meu_historico {periodo:'2023.1'}` → `history('u1','2023.1')`; `ver_grade {periodo:3}` → `grade('u1',3)`; `ver_componente {codigo:'FISD36'}` → `component('u1','FISD36')`).
  - Formato: um caso por ferramenta conferindo as chaves pt-BR acima e `importadoEm` como string com `-03:00`; `meu_progresso` sem `foco` não tem `componentes`; com `foco: 'bloqueadas'` só traz as de `situacao` bloqueada, com `preRequisitosFaltantes`.
  - `AcademicNotReadyError('NEVER_IMPORTED')` e `ComponentNotFoundError` viram `isError: true` com a mensagem pt-BR (sem stack nem JSON cru).
  - `ver_componente` sem `codigo` e `ver_grade {periodo: 0}` → `isError`.
  - Em `test/mcp-store-compliance.spec.ts`, passe também um `McpAcademic` falso ao `buildMcpServer` para que as cinco entrem na varredura de `type`/`title`/anotação.
- [ ] **Step 2: Run** `npx jest src/interface/mcp/academic-tools.spec.ts` → FAIL.
- [ ] **Step 3: Implement** `registerAcademicTools` (um `server.registerTool` por ferramenta, `run(() => ...)` mapeando as views para os JSONs acima; descrições em pt-BR que dizem "lê o histórico importado e a grade guardada, não consulta o SIGAA, é estimativa" e, em `meu_perfil`, quando usar: quem a pessoa é, matrícula, curso, semestre). `buildMcpServer` chama `registerAcademicTools` quando `academic` existe. Acrescente a `ACADEMIC_INSTRUCTIONS` uma frase mandando usar `meu_perfil` para "quem sou eu", matrícula, curso e semestre, e `meu_progresso`/`ver_componente` para "o que falta" e "o que posso cursar". No controller: `@Optional() @Inject(MCP_ACADEMIC) private readonly academic?: McpAcademic`, repassado como 5º argumento.
- [ ] **Step 4: Run** `npx jest src/interface/mcp test/mcp-store-compliance.spec.ts test/architecture.spec.ts` → PASS.
- [ ] **Step 5: Commit** `feat(mcp): ferramentas de perfil, histórico, progresso e grade do curso`.

### Task 4: Ligação, documentação e verificação final

**Files:**
- Modify: `src/mcp-wiring.ts`, `docs/MCP.md`, `docs/WEB-API.md`
- Test: `test/app-module-wiring.spec.ts`

**Interfaces:**
- Consumes: `AcademicReader`, `MCP_ACADEMIC`, `AcademicRepository`, `CatalogService`.
- Produces: provider `MCP_ACADEMIC` (exportado em `mcpExports`) via `new AcademicReader(repo, catalog)`, `inject: [AcademicRepository, CatalogService]`, ao lado de `MCP_CLINICA`.

- [ ] **Step 1: Write failing test** em `test/app-module-wiring.spec.ts`: o `AppModule` real resolve `mod.get(MCP_ACADEMIC)` como instância de `AcademicReader`.
- [ ] **Step 2: Run** `npx jest test/app-module-wiring.spec.ts` → FAIL.
- [ ] **Step 3: Implement** o provider e o export em `mcp-wiring.ts`.
- [ ] **Step 4: Docs.** Em `docs/MCP.md`: nova seção das ferramentas acadêmicas (tabela com as cinco, de onde leem: "histórico importado + grade guardada, 0 requisições ao SIGAA"), o comportamento sem importação, e troque a nota "Removido (04/11/2026): … `perfil`, `historico` …" por um parágrafo que diz que o perfil e o histórico voltaram, agora sobre a importação "vida acadêmica", sem leitura ao vivo. Em `docs/WEB-API.md`, onde diz que a matrícula "nunca vai ao provedor de IA", acrescente que ela é devolvida ao cliente MCP pela ferramenta `meu_perfil`, e que o que nunca vai ao provedor de IA é o envio da **importação** (leitura do PDF).
- [ ] **Step 5: Verify** `npm run build`, `npm test` e `npx tsc --noEmit -p tsconfig.json` verdes; `npm run openapi` não deve gerar diff.
- [ ] **Step 6: Commit** `feat(mcp): liga o AcademicReader ao /mcp e documenta as ferramentas`.
- [ ] **Step 7: Aviso ao André** (não faz parte do código): para ver o próprio perfil, ele precisa ter rodado a importação "Vida acadêmica" no painel; sem push nem PR até ele pedir.
