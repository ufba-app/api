import type { OutgoingMail } from '../ports/gmail';
import { RateLimited, ResumoInvalidoError, SendGuard } from './send-guard';
import { MailValidationError } from './outgoing-mail';

const U = 'u1';
const FROM = 'aluno@ufba.br';
const mail = (over: Partial<OutgoingMail> = {}): OutgoingMail => ({
  to: ['prof@ufba.br'],
  cc: [],
  subject: 'Prova',
  text: 'Olá',
  ...over,
});

function setup(t0 = 1_000_000) {
  const clock = { now: t0 };
  return { guard: new SendGuard(() => clock.now), clock };
}

describe('SendGuard.summary', () => {
  it('resumoId é o mesmo para o mesmo conteúdo e muda se qualquer campo muda', () => {
    const { guard } = setup();
    const id = (u: string, m: OutgoingMail, from = FROM) => guard.summary(u, m, from).resumoId;
    const a = id(U, mail());
    expect(id(U, mail())).toBe(a);
    expect(id(U, mail({ to: ['outro@ufba.br'] }))).not.toBe(a);
    expect(id(U, mail({ cc: ['x@ufba.br'] }))).not.toBe(a);
    expect(id(U, mail({ subject: 'Prova 2' }))).not.toBe(a);
    expect(id(U, mail({ text: 'Olá!' }))).not.toBe(a);
    expect(id(U, mail({ replyTo: { threadId: 'abc' } }))).not.toBe(a);
    expect(id('u2', mail())).not.toBe(a);
    expect(id(U, mail(), 'outra@ufba.br')).not.toBe(a);
    // mover o mesmo endereço de para para cc também muda
    expect(id(U, mail({ to: ['a@x.com', 'b@x.com'] }))).not.toBe(id(U, mail({ to: ['a@x.com'], cc: ['b@x.com'] })));
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('endereços são normalizados (minúsculas, sem repetição) antes do hash', () => {
    const { guard } = setup();
    const a = guard.summary(U, mail({ to: ['Prof@UFBA.br', 'prof@ufba.br'] }), FROM).resumoId;
    expect(a).toBe(guard.summary(U, mail(), FROM).resumoId);
  });

  it('externos lista os endereços fora de @ufba.br', () => {
    const { guard } = setup();
    const r = guard.summary(
      U,
      mail({
        to: ['a@ufba.br', 'b@gmail.com', 'c@dcc.ufba.br'],
        cc: ['x@evil-ufba.br', 'y@ufba.br.evil.com', 'z@UFBA.BR', 'w@notufba.br', 'v@a.b.ufba.br'],
      }),
      FROM,
    );
    expect(r.externos).toEqual(['b@gmail.com', 'x@evil-ufba.br', 'y@ufba.br.evil.com', 'w@notufba.br']);
  });

  it('mais de 10 destinatários (para+cc, únicos) é recusado; repetidos não contam', () => {
    const { guard } = setup();
    const addrs = (n: number) => Array.from({ length: n }, (_, i) => `p${i}@ufba.br`);
    expect(() => guard.summary(U, mail({ to: addrs(6), cc: addrs(10).slice(6) }), FROM)).not.toThrow();
    expect(() => guard.summary(U, mail({ to: addrs(6), cc: addrs(11).slice(6) }), FROM)).toThrow(MailValidationError);
    expect(() => guard.summary(U, mail({ to: addrs(10), cc: addrs(10) }), FROM)).not.toThrow();
  });

  it('assunto vazio, >255, mensagem vazia ou >10000 são recusados', () => {
    const { guard } = setup();
    const run = (m: OutgoingMail) => guard.summary(U, m, FROM);
    expect(() => run(mail({ subject: '   ' }))).toThrow(MailValidationError);
    expect(() => run(mail({ subject: 'a'.repeat(256) }))).toThrow(MailValidationError);
    expect(() => run(mail({ subject: 'a'.repeat(255) }))).not.toThrow();
    expect(() => run(mail({ text: ' \n ' }))).toThrow(MailValidationError);
    expect(() => run(mail({ text: 'a'.repeat(10001) }))).toThrow(MailValidationError);
    expect(() => run(mail({ text: 'a'.repeat(10000) }))).not.toThrow();
  });

  it('exige ao menos um destinatário em para', () => {
    const { guard } = setup();
    expect(() => guard.summary(U, mail({ to: [], cc: ['a@x.com'] }), FROM)).toThrow(MailValidationError);
  });

  it.each([
    'a@x.com\r\nBcc: v@x.com',
    'a@x.com\n',
    'Nome <a@x.com>',
    '<a@x.com>',
    'a@x.com, b@x.com',
    'a@x.com;b@x.com',
    'a @x.com',
    '"a"@x.com',
    "a'b@x.com",
    'a@x',
    'a@@x.com',
    '@x.com',
    'a@x..com',
    'a..b@x.com',
    'plaintext',
    '',
  ])('endereço inválido %j é recusado sem ecoar', (addr) => {
    const { guard } = setup();
    let err: Error | undefined;
    try {
      guard.summary(U, mail({ to: [addr] }), FROM);
    } catch (e) {
      err = e as Error;
    }
    expect(err).toBeInstanceOf(MailValidationError);
    expect(err!.message).not.toContain('Bcc');
    if (addr) expect(err!.message).not.toContain(addr);
  });

  it('assunto com CR/LF é recusado', () => {
    const { guard } = setup();
    expect(() => guard.summary(U, mail({ subject: 'a\r\nBcc: v@x.com' }), FROM)).toThrow(MailValidationError);
  });
});

describe('SendGuard.confirm', () => {
  it('aceita o mesmo conteúdo', () => {
    const { guard } = setup();
    const { resumoId } = guard.summary(U, mail(), FROM);
    expect(() => guard.confirm(U, resumoId, mail(), FROM)).not.toThrow();
  });

  it('confirm falha se o texto mudou (e se qualquer outro campo mudou)', () => {
    const { guard } = setup();
    const { resumoId } = guard.summary(U, mail(), FROM);
    expect(() => guard.confirm(U, resumoId, mail({ text: 'Olá!' }), FROM)).toThrow(ResumoInvalidoError);
    expect(() => guard.confirm(U, resumoId, mail({ to: ['x@ufba.br'] }), FROM)).toThrow(ResumoInvalidoError);
    expect(() => guard.confirm('u2', resumoId, mail(), FROM)).toThrow(ResumoInvalidoError);
    expect(() => guard.confirm(U, resumoId, mail(), 'outra@ufba.br')).toThrow(ResumoInvalidoError);
    // tentativa com conteúdo diferente não gasta o resumo legítimo
    expect(() => guard.confirm(U, resumoId, mail(), FROM)).not.toThrow();
  });

  it('confirm falha com resumoId desconhecido', () => {
    const { guard } = setup();
    expect(() => guard.confirm(U, 'x'.repeat(43), mail(), FROM)).toThrow(ResumoInvalidoError);
  });

  it('confirm falha depois de 10 min', () => {
    const { guard, clock } = setup();
    const { resumoId } = guard.summary(U, mail(), FROM);
    clock.now += 10 * 60_000 + 1;
    expect(() => guard.confirm(U, resumoId, mail(), FROM)).toThrow(ResumoInvalidoError);
  });

  it('dentro dos 10 min ainda vale', () => {
    const { guard, clock } = setup();
    const { resumoId } = guard.summary(U, mail(), FROM);
    clock.now += 9 * 60_000;
    expect(() => guard.confirm(U, resumoId, mail(), FROM)).not.toThrow();
  });

  it('resumoId consumido não confirma de novo', () => {
    const { guard } = setup();
    const { resumoId } = guard.summary(U, mail(), FROM);
    guard.confirm(U, resumoId, mail(), FROM);
    expect(() => guard.confirm(U, resumoId, mail(), FROM)).toThrow(ResumoInvalidoError);
  });

  it('a mensagem de erro é fixa e não ecoa conteúdo', () => {
    const { guard } = setup();
    const { resumoId } = guard.summary(U, mail({ text: 'SEGREDO' }), FROM);
    let msg = '';
    try {
      guard.confirm(U, resumoId, mail({ text: 'OUTRO SEGREDO' }), FROM);
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).not.toBe('');
    expect(msg).not.toMatch(/SEGREDO|prof@|Prova/);
  });

  it('confirma o conteúdo normalizado (maiúsculas e repetidos no endereço)', () => {
    const { guard } = setup();
    const { resumoId } = guard.summary(U, mail(), FROM);
    expect(() => guard.confirm(U, resumoId, mail({ to: ['PROF@ufba.br', 'prof@ufba.br'] }), FROM)).not.toThrow();
  });
});

describe('SendGuard.checkRate', () => {
  it('11º envio na hora lança RateLimited', () => {
    const { guard } = setup();
    for (let i = 0; i < 10; i++) guard.checkRate(U);
    expect(() => guard.checkRate(U)).toThrow(RateLimited);
    // outra pessoa não é afetada
    expect(() => guard.checkRate('u2')).not.toThrow();
  });

  it('janela deslizante: libera conforme os envios saem da última hora', () => {
    const { guard, clock } = setup();
    for (let i = 0; i < 10; i++) {
      guard.checkRate(U);
      clock.now += 60_000; // 1/min
    }
    expect(() => guard.checkRate(U)).toThrow(RateLimited);
    clock.now = 1_000_000 + 60 * 60_000 + 1; // o 1º saiu da janela, o 2º ainda não
    expect(() => guard.checkRate(U)).not.toThrow();
    expect(() => guard.checkRate(U)).toThrow(RateLimited);
  });

  it('tentativa barrada não prolonga o bloqueio', () => {
    const { guard, clock } = setup();
    for (let i = 0; i < 10; i++) guard.checkRate(U);
    clock.now += 30 * 60_000;
    for (let i = 0; i < 5; i++) expect(() => guard.checkRate(U)).toThrow(RateLimited);
    clock.now += 30 * 60_000 + 1;
    expect(() => guard.checkRate(U)).not.toThrow();
  });
});
