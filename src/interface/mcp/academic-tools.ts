import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import { AcademicNotReadyError, ComponentNotFoundError } from '../../application/academic/academic-reader';
import type { TranscriptContract } from '../../application/academic/transcript/contract';
import type { CatalogComponent } from '../../application/ports/catalog';
import { isAdvanced, type ComponentProgress, type Progress } from '../../domain/academic/progress';
import { toBahiaIso } from './clinica-tools';
import type { McpAcademic, McpPrincipal } from './mcp-ports';
import { falha, json } from './tool-result';

/** Perfil, histórico e grade do curso da pessoa (só aparecem quando o serviço tem o leitor da vida acadêmica). */
export const FERRAMENTAS_ACADEMICAS = ['meu_perfil', 'meu_historico', 'meu_progresso', 'ver_grade', 'ver_componente'] as const;

const FOCOS = ['disponiveis', 'bloqueadas', 'atrasadas', 'refazer', 'em_curso', 'cumpridas', 'optativas', 'complementares'] as const;

const LE_GRAVADO =
  'Lê o histórico que a pessoa importou em "Vida acadêmica" (no painel) e a grade do curso já guardada: não consulta o SIGAA e não grava nada. ' +
  'Sem importação, a resposta diz à pessoa para importar no painel. `importadoEm` é a data dessa importação: os dados são uma foto dela, não o SIGAA de agora.';

const NATUREZA = { REQUIRED: 'obrigatoria', ELECTIVE: 'optativa', COMPLEMENTARY: 'complementar' } as const;
const SITUACAO = {
  DONE: 'cumprida',
  DONE_VIA_EQUIVALENCE: 'cumprida_por_equivalencia',
  ENROLLED: 'em_curso',
  AVAILABLE: 'disponivel',
  BLOCKED: 'bloqueada',
} as const;

/** De onde vêm as horas: o quadro do próprio histórico ou a soma dos componentes cumpridos. */
const FONTE_HORAS = { document: 'historico', estimate: 'estimativa' } as const;

const iso = (d: Date | null) => (d ? toBahiaIso(d) : null);

type Hours = TranscriptContract['hours'];
const horas = (h: Hours) => {
  const bloco = (x: Hours['total']) => ({ exigidas: x.required, feitas: x.completed, pendentes: x.pending });
  return { obrigatorias: bloco(h.mandatory), optativas: bloco(h.elective), complementares: bloco(h.complementary), total: bloco(h.total) };
};

const horasDaNatureza = (h: Progress['hours']) => {
  const bloco = (x: Progress['hours']['total']) => ({ necessarias: x.needed, feitas: x.completed, faltantes: x.remaining, fonte: FONTE_HORAS[x.source] });
  return { obrigatorias: bloco(h.required), optativas: bloco(h.elective), complementares: bloco(h.complementary), total: bloco(h.total) };
};

const tentativa = (a: ComponentProgress['lastAttempt']) => (a ? { periodo: a.term, nota: a.grade, situacao: a.status } : null);

const componenteDoProgresso = (c: ComponentProgress, periodoAtual: number | null) => ({
  codigo: c.code,
  nome: c.name,
  carga: c.hours,
  natureza: NATUREZA[c.nature],
  periodo: c.term,
  // Cumprida de período à frente do atual: `cumprida_adiantada` (não falta; é a matéria que a pessoa já adiantou).
  situacao: isAdvanced(c, periodoAtual) ? 'cumprida_adiantada' : SITUACAO[c.state],
  preRequisitosFaltantes: c.missingPrerequisites,
  preRequisitoNaoVerificavel: c.prerequisiteUnverifiable,
  atrasada: c.late,
  refazer: c.toRedo,
  ultimaTentativa: tentativa(c.lastAttempt),
  ...(c.simulated ? { dependeDeSimulacao: true } : {}),
});

/** Os cinco primeiros focos olham só os obrigatórios (as optativas, por padrão, estariam todas "disponíveis"). */
function doFoco(p: Progress, foco: (typeof FOCOS)[number]): ComponentProgress[] {
  switch (foco) {
    case 'disponiveis':
      return p.required.filter((c) => c.state === 'AVAILABLE');
    case 'bloqueadas':
      return p.required.filter((c) => c.state === 'BLOCKED');
    case 'atrasadas':
      return p.required.filter((c) => c.late);
    case 'refazer':
      return p.required.filter((c) => c.toRedo);
    case 'em_curso':
      return p.required.filter((c) => c.state === 'ENROLLED');
    case 'cumpridas':
      return p.required.filter((c) => c.state === 'DONE' || c.state === 'DONE_VIA_EQUIVALENCE');
    case 'optativas':
      return p.electives;
    case 'complementares':
      return p.complementary;
  }
}

const porPeriodo = (a: CatalogComponent, b: CatalogComponent) => (a.term ?? Infinity) - (b.term ?? Infinity);

/** Erros que já são frases para a pessoa saem só com a mensagem (sem o código técnico). */
async function runAcademico<T>(fn: () => Promise<T>) {
  try {
    return json(await fn());
  } catch (e) {
    if (e instanceof AcademicNotReadyError || e instanceof ComponentNotFoundError) {
      return { isError: true, content: [{ type: 'text' as const, text: e.message }] };
    }
    return falha(e);
  }
}

const anot = (title: string) => ({ title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });

export function registerAcademicTools(server: McpServer, academic: McpAcademic, p: McpPrincipal): void {
  server.registerTool(
    'meu_perfil',
    {
      title: 'Meu perfil acadêmico',
      annotations: anot('Meu perfil acadêmico'),
      description:
        'Quem a pessoa é na UFBA: matrícula, curso (nome, unidade, campus, grau, modalidade e turno), ingresso, período atual, currículo, ' +
        'prazo de conclusão, CR, IAP e quadro de horas. Use quando perguntarem quem ela é, a matrícula, o curso ou o semestre, e para ' +
        'situar qualquer ajuda sobre a vida acadêmica dela. ' + LE_GRAVADO,
      inputSchema: {},
    },
    () =>
      runAcademico(async () => {
        const v = await academic.profile(p.userId);
        return {
          matricula: v.registration,
          curso: {
            nome: v.program.label.name,
            unidade: v.program.label.unit,
            campus: v.program.label.campus,
            grau: v.program.label.degree,
            modalidade: v.program.label.modality,
            turno: v.program.label.shift,
          },
          ingresso: v.entryTerm,
          periodoAtual: v.currentTerm,
          curriculo: v.curriculum,
          prazoConclusao: { padrao: v.completionDeadline.standard, maximo: v.completionDeadline.maximum },
          cr: v.indices.cr,
          iap: v.indices.iap,
          horas: horas(v.hours),
          verificado: v.verified,
          importadoEm: iso(v.importedAt),
        };
      }),
  );

  server.registerTool(
    'meu_historico',
    {
      title: 'Meu histórico escolar',
      annotations: anot('Meu histórico escolar'),
      description:
        'O histórico escolar da pessoa: disciplinas por semestre (código, nome, natureza, carga, nota e situação, com as siglas do próprio histórico), ' +
        'obrigatórias pendentes, equivalências e observações. `periodo` (ex.: `2023.1`, ou `--` para aproveitamentos) devolve só esse semestre. ' +
        '`natureza` vem vazia (null) nas linhas de reprovação e trancamento, porque o próprio histórico não a imprime: não leia isso como "optativa"; ' +
        'para a natureza de uma disciplina, use `ver_componente`. É grande: para "o que me falta", prefira `meu_progresso`. ' + LE_GRAVADO,
      inputSchema: { periodo: z.string().trim().optional().describe('Semestre a devolver, como `2023.1`; `--` para as linhas sem semestre. Sem ele, todos.') },
    },
    ({ periodo }) =>
      runAcademico(async () => {
        const h = await academic.history(p.userId, periodo);
        return {
          periodos: h.terms.map((t) => ({
            periodo: t.term,
            disciplinas: t.components.map((c) => ({ codigo: c.code, nome: c.name, natureza: c.kind, carga: c.hours, nota: c.grade, situacao: c.status })),
          })),
          pendentes: h.pending.map((x) => ({ codigo: x.code, nome: x.name, carga: x.hours, matriculado: x.enrolled })),
          equivalencias: h.equivalences,
          observacoes: h.notes,
          importadoEm: iso(h.importedAt),
        };
      }),
  );

  server.registerTool(
    'meu_progresso',
    {
      title: 'Meu progresso no curso',
      annotations: anot('Meu progresso no curso'),
      description:
        'Cruza o histórico da pessoa com o que o curso pede (currículo Ativo) e responde "o que falta" e "o que posso cursar agora". Sempre traz o resumo: ' +
        'horas necessárias, feitas e faltantes por natureza, percentual concluído, período atual, prazos mínimo/médio/máximo e divergências em relação ao ' +
        'currículo antigo. `foco` acrescenta uma lista de componentes: `disponiveis` (pré-requisitos atendidos), `bloqueadas` (com os pré-requisitos que ' +
        'faltam), `atrasadas`, `refazer`, `em_curso` e `cumpridas` olham os obrigatórios; `optativas` e `complementares` listam essas naturezas. ' +
        'ATENÇÃO: ausente de `disponiveis` NÃO significa "falta" nem "erro": a pessoa pode já ter cumprido a matéria, inclusive ADIANTADA (de período à frente do atual). ' +
        '`resumo.cumpridasAdiantadas` lista essas obrigatórias e `foco: cumpridas` traz todas as cumpridas, cada uma com `situacao` (`cumprida`, `cumprida_adiantada`, `cumprida_por_equivalencia`). Antes de dizer que uma matéria falta, confira se ela não está aí. É uma ESTIMATIVA: ' +
        'confirme no SIGAA o que for decisivo. Se a pessoa CURSA matérias agora, as que dependem delas aparecem bloqueadas até o SIGAA fechá-las: PERGUNTE se ela já sabe ou espera ser aprovada nelas e, se sim, chame de novo com `assumirAprovadas` (a resposta marca o que só vale por isso com `dependeDeSimulacao`). ' + LE_GRAVADO,
      inputSchema: {
        foco: z.enum(FOCOS).optional().describe('Lista de componentes a trazer além do resumo. Sem ele, só o resumo.'),
        assumirAprovadas: z
          .array(z.string())
          .max(12)
          .optional()
          .describe(
            'SIMULAÇÃO: códigos de matérias que a pessoa CURSA AGORA e que devem valer como aprovadas, para liberar as que dependem delas (ela já sabe a nota ou o SIGAA ainda não fechou a matéria). Só vale para matéria em curso. O que só fica liberado por isso vem com `dependeDeSimulacao` e o resumo traz `simulacao`. Pergunte à pessoa; não assuma por conta própria.',
          ),
      },
    },
    ({ foco, assumirAprovadas }) =>
      runAcademico(async () => {
        const { progress: pr, importedAt } = await academic.progress(p.userId, assumirAprovadas);
        return {
          estimativa: true,
          resumo: {
            curriculo: pr.curriculumCode,
            mesmoCurriculo: pr.sameCurriculum,
            horas: horasDaNatureza(pr.hours),
            percentualConcluido: pr.percentComplete,
            horasObrigatoriasACursar: pr.requiredHoursToTake,
            periodoAtual: pr.currentTerm,
            ...(assumirAprovadas?.length ? { simulacao: { assumidas: pr.simulation.assumed, ignoradas: pr.simulation.ignored } } : {}),
            // Obrigatórias de períodos à frente que a pessoa JÁ cumpriu: não faltam, mesmo ausentes de `disponiveis`.
            cumpridasAdiantadas: pr.required.filter((c) => isAdvanced(c, pr.currentTerm)).map((c) => c.code),
            prazos: { minimo: pr.terms.min, medio: pr.terms.avg, maximo: pr.terms.max },
            divergencias: {
              pendentesObsoletas: pr.divergences.obsoletePending,
              pendentesSubstituidas: pr.divergences.substitutedPending.map((d) => ({ codigo: d.code, substituidaPor: d.substitutedBy })),
              cumpridasPelaAdequacao: pr.divergences.satisfiedByAdequation,
              novasNoCurriculo: pr.divergences.newInCurriculum,
            },
          },
          ...(foco ? { componentes: doFoco(pr, foco).map((c) => componenteDoProgresso(c, pr.currentTerm)) } : {}),
          importadoEm: iso(importedAt),
        };
      }),
  );

  server.registerTool(
    'ver_grade',
    {
      title: 'Grade do meu curso',
      annotations: anot('Grade do meu curso'),
      description:
        'A grade do curso da pessoa (currículo Ativo): totais de horas, prazos e os componentes com carga, natureza, período, pré-requisito e co-requisito ' +
        'como o SIGAA escreve. Sem `periodo`, só os obrigatórios, por período; com `periodo`, todos os componentes daquele período. ' +
        'Não depende do que a pessoa já cursou: para isso, `meu_progresso`. Lê a grade já guardada; não consulta o SIGAA e não grava nada. Sem importação, diz à pessoa para importar no painel.',
      inputSchema: { periodo: z.number().int().min(1).optional().describe('Período da grade (1, 2, 3…). Sem ele, os obrigatórios de todos os períodos.') },
    },
    ({ periodo }) =>
      runAcademico(async () => {
        const g = await academic.grade(p.userId, periodo);
        const lista = periodo === undefined ? g.components.filter((c) => c.nature === 'REQUIRED') : g.components;
        const c = g.curriculum;
        return {
          curriculo: {
            codigo: c.code,
            cargaTotal: c.totalHours,
            cargaObrigatoria: c.requiredHours,
            optativaMinima: c.minElectiveHours,
            complementarMinima: c.minComplementaryHours,
            periodos: { minimo: c.minTerms, medio: c.avgTerms, maximo: c.maxTerms },
          },
          componentes: [...lista].sort(porPeriodo).map((x) => ({
            codigo: x.code,
            nome: x.name,
            carga: x.hours,
            natureza: NATUREZA[x.nature],
            periodo: x.term,
            preRequisito: x.prerequisiteExpr,
            coRequisito: x.corequisiteExpr,
          })),
        };
      }),
  );

  server.registerTool(
    'ver_componente',
    {
      title: 'Disciplina da grade',
      annotations: anot('Disciplina da grade'),
      description:
        'Uma disciplina da grade do curso da pessoa, pelo código (ex.: `FISD36`): carga, período, unidade, pré-requisito, co-requisito, equivalências, ' +
        'o que ela libera e a situação da pessoa nela (cumprida, em curso, disponível ou bloqueada, com a última tentativa e os pré-requisitos que faltam). ' +
        'Use para "posso cursar X?", "o que X libera?" e "por que estou bloqueado em X?". ' + LE_GRAVADO,
      inputSchema: { codigo: z.string().trim().min(1).describe('Código do componente, como `FISD36` (maiúsculas ou minúsculas).') },
    },
    ({ codigo }) =>
      runAcademico(async () => {
        const r = await academic.component(p.userId, codigo);
        const x = r.component;
        return {
          codigo: x.code,
          nome: x.name,
          carga: x.hours,
          natureza: NATUREZA[x.nature],
          periodo: x.term,
          unidade: x.responsibleUnit,
          preRequisito: x.prerequisiteExpr,
          coRequisito: x.corequisiteExpr,
          equivalencias: x.equivalenceExpr,
          libera: r.unlocks.map((u) => ({ codigo: u.code, nome: u.name })),
          minhaSituacao: r.mine
            ? { situacao: SITUACAO[r.mine.state], ultimaTentativa: tentativa(r.mine.lastAttempt), preRequisitosFaltantes: r.mine.missingPrerequisites }
            : null,
          importadoEm: iso(r.importedAt),
        };
      }),
  );
}
