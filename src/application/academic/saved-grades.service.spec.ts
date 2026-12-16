import { SavedGradeRepository, SharedGradeLinks, type SharedLinkCheck, type SavedGradeCourse, type SavedGradeRecord } from '../ports/saved-grades';
import { GradeInvalidaError, GradesSalvasService } from './saved-grades.service';

const USER = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const OUTRO = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c';

/** Link de mentira com a mesma regra de validade (48 h); a assinatura de verdade é testada na infraestrutura. */
class LinksFalsos extends SharedGradeLinks {
  sign(userId: string, now: Date) {
    const exp = Math.floor(now.getTime() / 1000) + 48 * 3600;
    return { token: `${userId}.${exp}.assinatura`, validUntil: new Date(exp * 1000) };
  }
  verify(token: string, now: Date): SharedLinkCheck {
    const [userId, exp, sig] = token.split('.');
    if (!userId || !exp || sig !== 'assinatura') return { status: 'invalid' };
    return Number(exp) * 1000 <= now.getTime() ? { status: 'expired' } : { status: 'ok', userId, validUntil: new Date(Number(exp) * 1000) };
  }
}

class MemoriaRepo extends SavedGradeRepository {
  linhas: (SavedGradeRecord & { userId: string })[] = [];
  async listActive(userId: string, now: Date) {
    return this.linhas.filter((l) => l.userId === userId && l.expiresAt > now).sort((a, b) => a.letter.localeCompare(b.letter));
  }
  async save(userId: string, g: Omit<SavedGradeRecord, 'savedAt'>, now: Date) {
    this.linhas = this.linhas.filter((l) => !(l.userId === userId && l.letter === g.letter));
    for (const l of this.linhas) if (l.userId === userId) l.expiresAt = g.expiresAt;
    const nova = { ...g, userId, savedAt: now };
    this.linhas.push(nova);
    return nova;
  }
  async purgeExpired(now: Date) {
    const antes = this.linhas.length;
    this.linhas = this.linhas.filter((l) => l.expiresAt > now);
    return antes - this.linhas.length;
  }
}

const curso = (code: string): SavedGradeCourse => ({ code, name: `Disciplina ${code}`, group: '01', schedule: '24N12', place: 'PAF 1', hours: 68, nature: 'Obrigatória', late: false, blocks: [{ weekday: 2, start: '18:30', end: '19:25' }] });

describe('GradesSalvasService', () => {
  let agora: Date;
  let repo: MemoriaRepo;
  let svc: GradesSalvasService;
  const base = { term: '2027.1', courses: [curso('ENGC32')], ultimaDataDaJanela: '2027-05-15' };
  const salvar = (extra: Partial<Parameters<GradesSalvasService['salvar']>[1]> = {}, userId = USER) => svc.salvar(userId, { ...base, description: 'Manhãs livres', ...extra });

  beforeEach(() => {
    agora = new Date('2026-12-16T15:00:00Z');
    repo = new MemoriaRepo();
    svc = new GradesSalvasService(repo, new LinksFalsos(), { findById: async (id) => ({ id, name: 'ANA MARIA DA SILVA', createdAt: agora }) }, () => 'https://meu.ufba.app', () => agora);
  });

  it('a primeira grade é A e devolve o link do painel com token válido por 48 h', async () => {
    const r = await salvar();
    expect(r.plan).toMatchObject({ letter: 'A', description: 'Manhãs livres', term: '2027.1', reserva: false, substituiu: false });
    expect(r.plan.expiresAt).toBe('2027-05-16T02:59:59.999Z');
    expect(r.link.url).toMatch(/^https:\/\/meu\.ufba\.app\/g\/[0-9a-f-]{36}\.\d+\.\w+$/);
    expect(r.link.validUntil).toBe('2026-12-18T15:00:00.000Z');
  });

  it('a letra nova é a MENOR livre: apagada a B, a próxima vira B', async () => {
    await salvar();
    await salvar();
    await salvar();
    repo.linhas = repo.linhas.filter((l) => l.letter !== 'B');
    expect((await salvar({ description: 'nova' })).plan.letter).toBe('B');
  });

  it('com 3 grades e sem letra, erro que lista A, B e C com as descrições', async () => {
    for (const d of ['um', 'dois', 'tres']) await salvar({ description: d });
    const falha = await salvar({ description: 'quatro' }).catch((e) => e);
    expect(falha).toBeInstanceOf(GradeInvalidaError);
    expect(falha.code).toBe('grade_cheia');
    expect(falha.message).toContain('A: "um"');
    expect(falha.message).toContain('B: "dois"');
    expect(falha.message).toContain('C: "tres"');
    expect(repo.linhas).toHaveLength(3);
  });

  it('com a letra informada, sobrescreve', async () => {
    for (const d of ['um', 'dois', 'tres']) await salvar({ description: d });
    const r = await salvar({ description: 'trocada', letter: 'b' });
    expect(r.plan).toMatchObject({ letter: 'B', substituiu: true });
    expect(r.todas.map((t) => t.description)).toEqual(['um', 'trocada', 'tres']);
  });

  it('letra inválida e descrição inválida são recusadas', async () => {
    await expect(salvar({ letter: 'D' })).rejects.toMatchObject({ code: 'grade_invalida' });
    await expect(salvar({ description: 'x'.repeat(41) })).rejects.toMatchObject({ code: 'grade_invalida' });
    await expect(salvar({ description: '  ' })).rejects.toMatchObject({ code: 'grade_invalida' });
  });

  it('todas as grades vencem juntas: salvar de novo alinha a data das outras', async () => {
    await salvar({ ultimaDataDaJanela: null }); // reserva: hoje + 3 meses
    expect(repo.linhas[0].expiresAt.toISOString()).toBe('2027-03-16T15:00:00.000Z');
    await salvar({ ultimaDataDaJanela: '2027-05-15' });
    expect(new Set(repo.linhas.map((l) => l.expiresAt.toISOString())).size).toBe(1);
    expect(repo.linhas[0].expiresAt.toISOString()).toBe('2027-05-16T02:59:59.999Z');
  });

  it('expirada, a grade some e a letra volta a ficar livre; quem salva depois começa limpo', async () => {
    await salvar();
    await salvar();
    agora = new Date('2027-05-16T03:00:00Z');
    expect((await svc.linkDasGrades(USER)).todas).toEqual([]);
    const r = await salvar({ ultimaDataDaJanela: '2027-10-17', term: '2027.2' });
    expect(r.plan.letter).toBe('A');
    expect(r.todas).toHaveLength(1);
    expect(repo.linhas).toHaveLength(1);
  });

  describe('página pública', () => {
    it('devolve todas as grades da pessoa, com o nome completo, e só as dela', async () => {
      const { link } = await salvar();
      await salvar({ description: 'segunda' });
      await salvar({ description: 'de outra pessoa' }, OUTRO);
      const token = link.url.split('/g/')[1];
      const r = await svc.verCompartilhada(token);
      expect(r.status).toBe('ok');
      if (r.status !== 'ok') return;
      expect(r.view).toMatchObject({ term: '2027.1', student: 'ANA MARIA DA SILVA', validUntil: link.validUntil });
      expect(r.view.plans.map((p) => [p.letter, p.description])).toEqual([['A', 'Manhãs livres'], ['B', 'segunda']]);
      expect(r.view.plans[0].courses[0]).toEqual(curso('ENGC32'));
      expect(r.view.plans[0].savedAt).toBe(agora.toISOString());
    });

    it('sem grades, plans vazio (a página mostra "Nenhuma grade salva")', async () => {
      const token = svc.linkDasGrades(USER).then((l) => l.link.url.split('/g/')[1]);
      const r = await svc.verCompartilhada(await token);
      expect(r).toMatchObject({ status: 'ok', view: { plans: [], term: '' } });
    });

    it('vencido (48 h) e inválido têm resultados distintos', async () => {
      const token = (await salvar()).link.url.split('/g/')[1];
      agora = new Date('2026-12-18T15:00:01Z');
      expect(await svc.verCompartilhada(token)).toEqual({ status: 'expired' });
      expect(await svc.verCompartilhada('lixo')).toEqual({ status: 'invalid' });
    });
  });
});
