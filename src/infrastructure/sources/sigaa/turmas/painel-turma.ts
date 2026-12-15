import * as cheerio from 'cheerio';
import type { TurmaDetalhe } from '../../../../application/ports/offered-classes';
import { parseDocentes, parseHorario } from './busca-turma';

const texto = (s: string): string => s.replace(/\s+/g, ' ').trim();

const COMPONENTE = /^(\S+) - (.*) - Turma (\S+)$/;
const DATAS = /(\d{2})\/(\d{2})\/(\d{4}).*?(\d{2})\/(\d{2})\/(\d{4})/;
// "ENG (ENG) - 24N12 (15/03/2027 - 22/07/2027)": o local (pode ter " - " dentro) e depois o código de horário.
const LOCAL_E_HORARIO = /^(?:(.*?)\s-\s)?((?:\d{1,6}[MTN]\d{1,6}\s*)+(?:\([^)]*\))?)$/;
const VAGAS = /\(\s*(\d+)\s*\/\s*(\d+)\s*\)/;

/** Painel "Informações da Turma" (`graduacao/turma/view_painel.jsf?id=…`). Sem a tabela "Dados da Turma", nulo. */
export function parsePainelTurma(html: string, turmaId: string): TurmaDetalhe | null {
  const $ = cheerio.load(html);
  const dados = $('table.subFormulario').first();
  if (dados.length === 0) return null;

  const campo = (rotulo: RegExp): string => {
    let valor = '';
    dados.find('tr').each((_, tr) => {
      const th = $(tr).children('th').first();
      if (!valor && th.length && rotulo.test(texto(th.text()))) valor = texto($(tr).children('td').first().text());
    });
    return valor;
  };
  const secao = (rotulo: RegExp) =>
    dados.find('tr.secao').filter((_, tr) => rotulo.test(texto($(tr).text()))).first().closest('table');

  const comp = COMPONENTE.exec(campo(/^Componente e Turma/));
  const periodo = campo(/^Ano/);
  if (!comp || !periodo) return null;

  const datas = DATAS.exec(campo(/^Período Letivo/));
  const lh = LOCAL_E_HORARIO.exec(campo(/^Local e Horário/));
  const carga = /(\d+)\s*horas/.exec(campo(/Carga Horária/));
  const capacidade = /(\d+)/.exec(campo(/^Capacidade/));

  const docentes = secao(/^Professores/)
    .find('tr')
    .not('.secao')
    .map((_, tr) => parseDocentes($(tr).text()))
    .get()
    .flat();

  const vagasReservadas = secao(/^Vagas Reservadas/)
    .find('tr')
    .not('.secao')
    .map((_, tr) => {
      const cells = $(tr).children('td');
      const v = VAGAS.exec(texto(cells.last().text()));
      const curso = texto(cells.first().text());
      return v && curso ? [{ curso, ingressantes: Number(v[1]), demais: Number(v[2]) }] : [];
    })
    .get();

  return {
    turmaId,
    periodo,
    periodoLetivo: datas ? { inicio: `${datas[3]}-${datas[2]}-${datas[1]}`, fim: `${datas[6]}-${datas[5]}-${datas[4]}` } : null,
    componente: { codigo: comp[1], nome: comp[2] },
    turma: comp[3],
    tipo: campo(/^Tipo da Turma/),
    cargaHoraria: carga ? Number(carga[1]) : null,
    capacidade: capacidade ? Number(capacidade[1]) : null,
    local: lh ? texto(lh[1] ?? '') : campo(/^Local e Horário/),
    horario: lh ? parseHorario(lh[2]) : null,
    docentes,
    vagasReservadas,
  };
}
