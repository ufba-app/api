import { mimeToText, type GmailPayload } from './mime-text';

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const plain = (s: string): GmailPayload => ({ mimeType: 'text/plain', body: { data: b64(s) } });
const html = (s: string): GmailPayload => ({ mimeType: 'text/html', body: { data: b64(s) } });

describe('mimeToText', () => {
  it('prefere text/plain', () => {
    const p: GmailPayload = { mimeType: 'multipart/alternative', parts: [html('<p>html</p>'), plain('texto puro')] };
    expect(mimeToText(p)).toBe('texto puro');
  });

  it('converte html com cheerio quando só há html', () => {
    const p = html('<html><head><style>p{color:red}</style></head><body><script>alert(1)</script><p>Olá</p><div>mundo<br>linha</div></body></html>');
    const t = mimeToText(p);
    expect(t).toContain('Olá');
    expect(t).toContain('mundo\nlinha');
    expect(t).not.toContain('alert');
    expect(t).not.toContain('color');
    expect(t).not.toContain('<');
  });

  it('desce em multipart/alternative aninhado', () => {
    const p: GmailPayload = {
      mimeType: 'multipart/mixed',
      parts: [
        { mimeType: 'multipart/related', parts: [{ mimeType: 'multipart/alternative', parts: [html('<p>x</p>'), plain('fundo')] }] },
        { mimeType: 'application/pdf', filename: 'a.pdf', body: { attachmentId: 'A', size: 10 } },
      ],
    };
    expect(mimeToText(p)).toBe('fundo');
  });

  it('desce em multipart aninhado que só tem html', () => {
    const p: GmailPayload = { mimeType: 'multipart/mixed', parts: [{ mimeType: 'multipart/alternative', parts: [html('<h1>Título</h1><p>corpo</p>')] }] };
    expect(mimeToText(p)).toBe('Título\ncorpo');
  });

  it('decodifica base64url utf-8', () => {
    expect(mimeToText(plain('ação 😀 ~~?>>'))).toBe('ação 😀 ~~?>>');
  });

  it('trunca em 20000 caracteres', () => {
    const t = mimeToText(plain('a'.repeat(50_000)));
    expect(t.startsWith('a'.repeat(20_000))).toBe(true);
    expect(t.slice(20_000)).toBe('…[truncado]');
  });

  it('sem corpo devolve texto vazio', () => {
    expect(mimeToText({ mimeType: 'multipart/mixed', parts: [] })).toBe('');
  });

  it('multipart aninhado além do limite de profundidade é ignorado, sem estourar a pilha', () => {
    let p: GmailPayload = { mimeType: 'text/plain', body: { data: Buffer.from('fundo').toString('base64url') } };
    for (let i = 0; i < 5000; i++) p = { mimeType: 'multipart/mixed', parts: [p] };
    expect(mimeToText(p)).toBe('');
  });
});
