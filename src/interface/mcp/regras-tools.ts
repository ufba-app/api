import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import { falha, json } from './tool-result';

/** Regras da graduação da UFBA (REGPG, resoluções do CAE, FAQ do UFBA SIM). Texto fixo em `config/regras/<assunto>.md`; sem rede, sem banco. */
export const FERRAMENTAS_REGRAS = ['regras_ufba'] as const;

/** Cada assunto: o arquivo `config/regras/<id>.md` e a linha de "quando usar" que o agente vê na lista. */
export const ASSUNTOS_REGRAS = [
  { id: 'matricula-e-prioridade', quando: 'Etapas da matrícula (online, rematrícula, extraordinária), prioridade nas vagas (escalonamento), turma cheia e lista de espera. Use para planejar a ordem de pedir as turmas ou explicar por que faltou vaga. As datas vêm de `calendario_academico`.' },
  { id: 'carga-horaria-e-limites', quando: 'Limites de carga horária por semestre (teto da 1ª etapa, mínimo e máximo no ajuste) e a unidade de 15 h. Use ao conferir se uma grade passa do limite.' },
  { id: 'quebra-de-pre-requisito', quando: 'Cursar componente sem o pré-requisito ou em paralelo com ele (flexibilização). Confirmação PARCIAL, depende do Colegiado. Use quando a pessoa quiser pedir turma sem cumprir o pré-requisito.' },
  { id: 'trancamento', quando: 'Trancamento de componente, de semestre e de matrícula, limites de 20% e 50%, cancelamento por inatividade e prazo máximo do curso. Use para "posso trancar?" e atraso para se formar.' },
  { id: 'equivalencias-e-aproveitamento', quando: 'Equivalência, aproveitamento de estudos, dispensa por conhecimento prévio, conversão de atividades em carga horária. Use quando a pessoa cursou algo em outro curso ou instituição, ou pergunta se uma disciplina "vale" como outra.' },
  { id: 'aprovacao-e-frequencia', quando: 'Aprovação, reprovação, frequência mínima (75%), nota mínima (5,0), segunda chamada e exercícios domiciliares. Use para risco de reprovar, refazer disciplina ou planejar com faltas.' },
  { id: 'componentes-e-matriz', quando: 'Tipos de componente (obrigatório, optativo, livre, Bloco, atividade individual, TCC, atividade complementar, extensão), nível zero da matrícula online, "formando" e adiantar disciplina ou cursar fora da matriz. Use para interpretar a matriz ou explicar turma desabilitada.' },
] as const;

export type AssuntoRegras = (typeof ASSUNTOS_REGRAS)[number]['id'];

const IDS = ASSUNTOS_REGRAS.map((a) => a.id) as [AssuntoRegras, ...AssuntoRegras[]];

const anot = { title: 'Regras da graduação da UFBA', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/** Pasta dos textos. Fica em `config/` porque o Dockerfile já copia essa pasta para a imagem. */
export const REGRAS_DIR = join(process.cwd(), 'config', 'regras');

/** Lê o texto de um assunto (lido uma vez e guardado). */
const cache = new Map<string, string>();
export function textoDoAssunto(id: AssuntoRegras, dir = REGRAS_DIR): string {
  const chave = `${dir}\0${id}`;
  let t = cache.get(chave);
  if (t === undefined) {
    t = readFileSync(join(dir, `${id}.md`), 'utf8');
    cache.set(chave, t);
  }
  return t;
}

export function registerRegrasTools(server: McpServer, dir = REGRAS_DIR): void {
  server.registerTool(
    'regras_ufba',
    {
      title: 'Regras da graduação da UFBA',
      annotations: anot,
      description:
        'REGRAS da graduação da UFBA (REGPG, resoluções do CAE e FAQ do UFBA SIM), cada regra com a fonte e um selo de confiança. ' +
        'Consulte SEMPRE que a pessoa tiver dúvida sobre uma regra, ANTES de responder de memória: ' +
        ASSUNTOS_REGRAS.map((a) => `\`${a.id}\` (${a.quando})`).join(' ') +
        ' Sem `assunto`, devolve a lista de assuntos com quando usar cada um; com `assunto`, o texto completo daquele assunto. ' +
        'REGRAS DE USO: (1) selos: CONFIRMADO (norma) = lido na norma; CONFIRMADO (FAQ) = orientação oficial, não é norma; NÃO CONFIRMADO = trate como "verifique no SIGAA ou com o Colegiado", NUNCA como fato. ' +
        '(2) Ao responder, dê a fonte (artigo ou resolução) que o texto traz. ' +
        '(3) O PPC do curso e o Colegiado podem sobrepor o padrão: avise. ' +
        '(4) Datas e prazos do semestre vêm de `calendario_academico`; horas feitas e faltantes e prazos do curso da pessoa vêm de `meu_progresso`. ' +
        'Somente leitura, texto fixo: não consulta SIGAA nem rede.',
      inputSchema: {
        assunto: z.enum(IDS).optional().describe('Assunto das regras. Sem ele, devolve a lista de assuntos.'),
      },
    },
    async ({ assunto }) => {
      try {
        if (!assunto) {
          return json({
            assuntos: ASSUNTOS_REGRAS.map((a) => ({ assunto: a.id, quando: a.quando })),
            aviso: 'Chame de novo com `assunto` para ler as regras. Trate NÃO CONFIRMADO como "verifique no SIGAA ou com o Colegiado".',
          });
        }
        return json({ assunto, texto: textoDoAssunto(assunto, dir) });
      } catch (e) {
        return falha(e);
      }
    },
  );
}
