import { classificarOfertas, filtrarPorNatureza } from './enrollment-options';
import { isAdvanced, type ComponentProgress } from './progress';

const cp = (code: string, nature: ComponentProgress['nature'], state: ComponentProgress['state'], extra: Partial<ComponentProgress> = {}): ComponentProgress => ({
  code,
  name: `Nome ${code}`,
  hours: 60,
  nature,
  term: null,
  state,
  via: [],
  missingPrerequisites: [],
  prerequisiteUnverifiable: false,
  prerequisiteExpr: null,
  corequisiteExpr: null,
  equivalenceExpr: null,
  responsibleUnit: null,
  late: false,
  lastAttempt: null,
  toRedo: false,
  ...extra,
});

const of = (...codigos: string[]) => codigos.map((codigo) => ({ codigo, nome: `Nome ${codigo}`, turmas: [codigo + '-01'] }));

describe('classificarOfertas', () => {
  const progresso = {
    required: [
      cp('ENG1', 'REQUIRED', 'AVAILABLE', { term: 5 }),
      cp('ENG2', 'REQUIRED', 'AVAILABLE', { term: 3, late: true }),
      cp('ENG3', 'REQUIRED', 'AVAILABLE', { term: 4, toRedo: true }),
      cp('ENG4', 'REQUIRED', 'BLOCKED', { missingPrerequisites: ['ENG1'] }),
      cp('ENG5', 'REQUIRED', 'ENROLLED'),
      cp('ENG6', 'REQUIRED', 'DONE'),
      cp('ENG7', 'REQUIRED', 'DONE_VIA_EQUIVALENCE'),
    ],
    electives: [cp('OPT1', 'ELECTIVE', 'AVAILABLE', { prerequisiteUnverifiable: true })],
    complementary: [cp('COM1', 'COMPLEMENTARY', 'AVAILABLE')],
  };

  const r = classificarOfertas(of('ENG1', 'ENG2', 'ENG3', 'ENG4', 'ENG5', 'ENG6', 'ENG7', 'OPT1', 'COM1', 'MAT9'), progresso);

  it('separa por natureza; obrigatórias atrasadas primeiro, depois pelo semestre sugerido', () => {
    expect(r.obrigatorias.map((o) => o.codigo)).toEqual(['ENG2', 'ENG3', 'ENG1']);
    expect(r.optativas.map((o) => o.codigo)).toEqual(['OPT1']);
    expect(r.complementares.map((o) => o.codigo)).toEqual(['COM1']);
  });

  it('o que está fora da estrutura do curso vira livre, não verificado', () => {
    expect(r.livres).toEqual([expect.objectContaining({ codigo: 'MAT9', natureza: 'livre', situacao: 'nao_verificado', turmas: ['MAT9-01'] })]);
  });

  it('carrega semestre sugerido, atraso, refazer e pré-requisito não verificável', () => {
    expect(r.obrigatorias[0]).toMatchObject({ codigo: 'ENG2', semestreSugerido: 3, atrasada: true, situacao: 'disponivel' });
    expect(r.obrigatorias[1]).toMatchObject({ codigo: 'ENG3', refazer: true });
    expect(r.optativas[0].preRequisitoNaoVerificavel).toBe(true);
  });

  it('bloqueada e em curso vão para indisponíveis; cumprida só conta', () => {
    expect(r.indisponiveis).toEqual([
      { codigo: 'ENG4', nome: 'Nome ENG4', natureza: 'obrigatoria', motivo: 'bloqueada', faltam: ['ENG1'], preRequisitoNaoVerificavel: false },
      { codigo: 'ENG5', nome: 'Nome ENG5', natureza: 'obrigatoria', motivo: 'em_curso', faltam: [], preRequisitoNaoVerificavel: false },
    ]);
    expect(r.jaCumpridas).toBe(2);
  });

  it('sem progresso (histórico não importado), tudo é livre e não verificado', () => {
    const s = classificarOfertas(of('ENG1', 'OPT1'), null);
    expect(s.livres.map((o) => o.codigo)).toEqual(['ENG1', 'OPT1']);
    expect(s.livres.every((o) => o.situacao === 'nao_verificado')).toBe(true);
    expect(s.obrigatorias).toEqual([]);
    expect(s.indisponiveis).toEqual([]);
  });
});

describe('filtrarPorNatureza', () => {
  const todas = classificarOfertas(
    of('ENG1', 'ENG4', 'OPT1', 'OPT2', 'MAT9'),
    {
      required: [cp('ENG1', 'REQUIRED', 'AVAILABLE'), cp('ENG4', 'REQUIRED', 'BLOCKED', { missingPrerequisites: ['ENG1'] })],
      electives: [cp('OPT1', 'ELECTIVE', 'AVAILABLE'), cp('OPT2', 'ELECTIVE', 'BLOCKED')],
      complementary: [],
    },
  );

  it('deixa só a natureza pedida e as indisponíveis dela', () => {
    const o = filtrarPorNatureza(todas, 'optativa');
    expect(o.optativas.map((x) => x.codigo)).toEqual(['OPT1']);
    expect(o.obrigatorias).toEqual([]);
    expect(o.livres).toEqual([]);
    expect(o.indisponiveis.map((x) => x.codigo)).toEqual(['OPT2']);
    const ob = filtrarPorNatureza(todas, 'obrigatoria');
    expect(ob.obrigatorias.map((x) => x.codigo)).toEqual(['ENG1']);
    expect(ob.indisponiveis.map((x) => x.codigo)).toEqual(['ENG4']);
    expect(filtrarPorNatureza(todas, 'livre').livres.map((x) => x.codigo)).toEqual(['MAT9']);
  });
});

describe('matérias adiantadas (cumpridas de período à frente)', () => {
  const progresso = {
    currentTerm: 4,
    required: [
      cp('ENG1', 'REQUIRED', 'AVAILABLE', { term: 4 }),
      cp('ENG2', 'REQUIRED', 'DONE', { term: 2 }),
      cp('ENG8', 'REQUIRED', 'DONE', { term: 7 }),
      cp('ENG9', 'REQUIRED', 'DONE_VIA_EQUIVALENCE', { term: 6 }),
      cp('ENG10', 'REQUIRED', 'DONE_VIA_EQUIVALENCE', { term: 3 }),
      cp('ENG11', 'REQUIRED', 'AVAILABLE', { term: 9 }),
    ],
    electives: [],
    complementary: [],
  };

  it('lista todas as obrigatórias cumpridas, ofertadas ou não, com status explícito e em ordem de período', () => {
    const r = classificarOfertas(of('ENG1'), progresso);
    expect(r.cumpridas).toEqual([
      { codigo: 'ENG2', semestreSugerido: 2, status: 'cumprida' },
      { codigo: 'ENG10', semestreSugerido: 3, status: 'cumprida_por_equivalencia' },
      { codigo: 'ENG9', semestreSugerido: 6, status: 'cumprida_adiantada' },
      { codigo: 'ENG8', semestreSugerido: 7, status: 'cumprida_adiantada' },
    ]);
    // a adiantada que não está nas pendentes continua ausente de obrigatorias: é por isso que o status existe
    expect(r.obrigatorias.map((o) => o.codigo)).toEqual(['ENG1']);
  });

  it('isAdvanced: só cumprida e só de período maior que o atual; sem período atual, nunca', () => {
    expect(isAdvanced(cp('X', 'REQUIRED', 'DONE', { term: 5 }), 4)).toBe(true);
    expect(isAdvanced(cp('X', 'REQUIRED', 'DONE', { term: 4 }), 4)).toBe(false);
    expect(isAdvanced(cp('X', 'REQUIRED', 'AVAILABLE', { term: 9 }), 4)).toBe(false);
    expect(isAdvanced(cp('X', 'REQUIRED', 'DONE', { term: 9 }), null)).toBe(false);
  });

  it('filtrar por natureza mantém as cumpridas só para obrigatórias; sem histórico, lista vazia', () => {
    const r = classificarOfertas(of('ENG1'), progresso);
    expect(filtrarPorNatureza(r, 'obrigatoria').cumpridas).toHaveLength(4);
    expect(filtrarPorNatureza(r, 'optativa').cumpridas).toEqual([]);
    expect(classificarOfertas(of('ENG1'), null).cumpridas).toEqual([]);
  });
});
