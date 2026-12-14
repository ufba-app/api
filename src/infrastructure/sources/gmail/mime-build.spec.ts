import { buildRawMessage } from './mime-build';
import type { OutgoingMail } from '../../../application/ports/gmail';

const FROM = 'aluno@ufba.br';
const base = (over: Partial<OutgoingMail> = {}): OutgoingMail => ({
  to: ['prof@ufba.br'],
  cc: [],
  subject: 'Prova',
  text: 'Olá, professor',
  ...over,
});
const decode = (raw: string) => Buffer.from(raw, 'base64url').toString('utf8');
const parse = (raw: string) => {
  const s = decode(raw);
  const i = s.indexOf('\r\n\r\n');
  return { head: s.slice(0, i), body: s.slice(i + 4), all: s };
};

describe('buildRawMessage', () => {
  it('Subject com acento sai em =?UTF-8?B?…?=', () => {
    const { head } = parse(buildRawMessage(FROM, base({ subject: 'Reunião de orientação' })));
    expect(head).toMatch(/^Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/m);
    const words = [...head.matchAll(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/g)].map((m) => Buffer.from(m[1], 'base64').toString('utf8'));
    expect(words.join('')).toBe('Reunião de orientação');
  });

  it('assunto ASCII fica em texto puro', () => {
    expect(parse(buildRawMessage(FROM, base())).head).toContain('Subject: Prova\r\n');
  });

  it('assunto longo com emoji é partido em encoded-words sem passar de 75 colunas e sem cortar caractere', () => {
    const subject = ('🎓 ' + 'Atenção à reunião extraordinária do colegiado '.repeat(5).trim()).slice(0, 255);
    const { head } = parse(buildRawMessage(FROM, base({ subject })));
    for (const line of head.split('\r\n')) expect(line.length).toBeLessThanOrEqual(75);
    const m = head.match(/^Subject:[\s\S]*?(?=\r\nMIME-Version:)/m)![0];
    const words = [...m.matchAll(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/g)];
    expect(words.length).toBeGreaterThan(1);
    const text = words.map((w) => Buffer.from(w[1], 'base64').toString('utf8')).join('');
    expect(text).toBe(subject);
    expect(text).not.toContain('�');
  });

  it('corpo em UTF-8 base64, 76 colunas, CRLF', () => {
    const text = 'ação 🎓 '.repeat(100).trim();
    const { head, body } = parse(buildRawMessage(FROM, base({ text })));
    expect(head).toContain('MIME-Version: 1.0\r\n');
    expect(head).toContain('Content-Type: text/plain; charset=UTF-8\r\n');
    expect(head).toContain('Content-Transfer-Encoding: base64');
    const lines = body.replace(/\r\n$/, '').split('\r\n');
    for (const l of lines.slice(0, -1)) expect(l).toHaveLength(76);
    expect(lines[lines.length - 1].length).toBeLessThanOrEqual(76);
    expect(Buffer.from(lines.join(''), 'base64').toString('utf8')).toBe(text);
  });

  it('quebras de linha do corpo viram CRLF', () => {
    const { body } = parse(buildRawMessage(FROM, base({ text: 'a\nb\rc\r\nd' })));
    expect(Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8')).toBe('a\r\nb\r\nc\r\nd');
  });

  it('cabeçalhos From/To/Cc; Cc só quando há; nunca Bcc', () => {
    const a = parse(buildRawMessage(FROM, base({ to: ['a@ufba.br', 'b@x.com'], cc: ['c@x.com'] })));
    expect(a.head).toContain('From: aluno@ufba.br\r\n');
    expect(a.head).toContain('To: a@ufba.br, b@x.com\r\n');
    expect(a.head).toContain('Cc: c@x.com\r\n');
    expect(a.all).not.toMatch(/bcc/i);
    const b = parse(buildRawMessage(FROM, base()));
    expect(b.head).not.toMatch(/^Cc:/m);
    expect(b.head).not.toMatch(/bcc/i);
  });

  it('é base64url (sem + / =)', () => {
    expect(buildRawMessage(FROM, base({ text: '???>>>' + 'x'.repeat(50) }))).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('recusa \\r ou \\n em assunto, endereço e remetente, antes de montar', () => {
    for (const subject of ['a\r\nBcc: x@y.com', 'a\nb', 'a\rb', 'a\r\n']) {
      expect(() => buildRawMessage(FROM, base({ subject }))).toThrow();
    }
    for (const to of ['a@x.com\r\nBcc: v@x.com', 'a@x.com\n', 'a@x.com>\r\nX: y']) {
      expect(() => buildRawMessage(FROM, base({ to: [to] }))).toThrow();
    }
    expect(() => buildRawMessage(FROM, base({ cc: ['b@x.com\nBcc: v@x.com'] }))).toThrow();
    expect(() => buildRawMessage('x@y.com\r\nBcc: v@x.com', base())).toThrow();
  });

  it('o erro de cabeçalho não ecoa o conteúdo', () => {
    let msg = '';
    try {
      buildRawMessage(FROM, base({ subject: 'SEGREDO\r\nBcc: v@x.com' }));
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).not.toBe('');
    expect(msg).not.toMatch(/SEGREDO|Bcc|v@x/);
  });

  it('reply traz In-Reply-To e References; o assunto já final sai como veio (sem Re: extra)', () => {
    const reply = { messageId: '<m3@mail.gmail.com>', references: '<m1@x> <m2@x>' };
    const a = parse(buildRawMessage(FROM, base({ subject: 'Re: Prova' }), reply));
    expect(a.head).toContain('Subject: Re: Prova\r\n');
    expect(a.head).not.toContain('Re: Re:');
    expect(a.head).toContain('In-Reply-To: <m3@mail.gmail.com>\r\n');
    expect(a.head).toContain('References: <m1@x> <m2@x> <m3@mail.gmail.com>\r\n');
  });

  it('reply sem References anteriores usa só o Message-ID; sem reply não há cabeçalhos de resposta nem Re: forçado', () => {
    const a = parse(buildRawMessage(FROM, base(), { messageId: '<m@x>', references: '' }));
    expect(a.head).toContain('References: <m@x>\r\n');
    const b = parse(buildRawMessage(FROM, base()));
    expect(b.head).not.toMatch(/In-Reply-To|References/);
    expect(b.head).toContain('Subject: Prova\r\n');
  });

  it('Message-ID/References vindos do Google não injetam cabeçalho', () => {
    expect(() => buildRawMessage(FROM, base(), { messageId: '<a@x>\r\nBcc: v@x.com', references: '' })).toThrow();
    expect(() => buildRawMessage(FROM, base(), { messageId: 'sem-colchetes', references: '' })).toThrow();
    const { head } = parse(buildRawMessage(FROM, base(), { messageId: '<m@x>', references: '<ok@x>\r\nBcc: v@x.com <ok2@x>' }));
    expect(head).not.toMatch(/Bcc/);
    expect(head).toContain('<ok@x>');
    expect(head).toContain('<ok2@x>');
  });

  it('assunto ASCII com "=?" é codificado; Message-ID não-ASCII é recusado; "%" no endereço é recusado', () => {
    const { head } = parse(buildRawMessage(FROM, base({ subject: '=?UTF-8?B?QQ==?=' })));
    expect(head).not.toContain('Subject: =?UTF-8?B?QQ==?=\r\n');
    expect(() => buildRawMessage(FROM, base(), { messageId: '<a\u2028b@x>', references: '' })).toThrow();
    expect(() => buildRawMessage(FROM, base({ to: ['a%b@ufba.br'] }))).toThrow();
  });
});
