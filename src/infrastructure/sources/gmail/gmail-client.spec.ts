import { Secret } from '../../../application/shared/secret';
import { SourceError } from '../../../application/ports/source-gateway';
import { GoogleAuth } from '../google/google-http';
import { GmailClient } from './gmail-client';

const RT = Secret.of('RT-SEGREDO');
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

function setup(opts: { tokenStatus?: number; apiStatus?: number; threads?: number } = {}) {
  const calls: URL[] = [];
  const fetchFn = (async (url: string | URL) => {
    const u = new URL(String(url));
    if (u.hostname === 'oauth2.googleapis.com') {
      return new Response(JSON.stringify(opts.tokenStatus ? { error: 'invalid_grant' } : { access_token: 'AT' }), {
        status: opts.tokenStatus ?? 200,
      });
    }
    calls.push(u);
    if (opts.apiStatus) return new Response('{"error":"ASSUNTO-SECRETO do corpo"}', { status: opts.apiStatus });
    if (u.pathname.endsWith('/threads')) {
      const n = opts.threads ?? 2;
      return new Response(JSON.stringify({ threads: Array.from({ length: n }, (_, i) => ({ id: `t${i}`, snippet: `s${i}` })) }));
    }
    const id = u.pathname.split('/').pop()!;
    const format = u.searchParams.get('format');
    const hdr = (name: string, value: string) => ({ name, value });
    const msg = {
      internalDate: '1700000000000',
      payload: {
        mimeType: 'multipart/mixed',
        headers: [hdr('From', 'Ana <ana@ufba.br>'), hdr('Subject', 'Prova'), hdr('Date', 'Tue, 14 Nov 2023 22:13:20 +0000'), hdr('To', 'a@x.com, b@x.com'), hdr('Cc', 'c@x.com')],
        parts:
          format === 'full'
            ? [
                { mimeType: 'text/plain', body: { data: b64('olá corpo') } },
                { mimeType: 'application/pdf', filename: 'n.pdf', body: { size: 5, attachmentId: 'X' } },
              ]
            : undefined,
      },
    };
    return new Response(JSON.stringify({ id, messages: [msg] }));
  }) as unknown as typeof fetch;
  const client = new GmailClient(new GoogleAuth({ clientId: 'app-interno', clientSecret: 's', fetchFn }), fetchFn);
  return { client, calls };
}

const listQ = (calls: URL[]) => calls.find((c) => c.pathname.endsWith('/threads'))!.searchParams;

describe('GmailClient.search', () => {
  it('monta a query q: padrão in:inbox newer_than:14d só sem consulta nem remetente', async () => {
    const { client, calls } = setup();
    await client.search(RT, { limit: 10 });
    expect(listQ(calls).get('q')).toBe('in:inbox newer_than:14d');
  });

  it('com consulta ou remetente não aplica o padrão', async () => {
    const a = setup();
    await a.client.search(RT, { query: 'prova final', limit: 10 });
    expect(listQ(a.calls).get('q')).toBe('prova final');
    const b = setup();
    await b.client.search(RT, { from: 'ana@ufba.br', limit: 10 });
    expect(listQ(b.calls).get('q')).toBe('from:(ana@ufba.br)');
  });

  it('limita a 20 (e no mínimo 1) e usa no máximo 1 + 20 chamadas', async () => {
    const { client, calls } = setup({ threads: 50 });
    const r = await client.search(RT, { limit: 999 });
    expect(listQ(calls).get('maxResults')).toBe('20');
    expect(calls.length).toBeLessThanOrEqual(21);
    expect(r.length).toBeLessThanOrEqual(20);
    const b = setup();
    await b.client.search(RT, { limit: 0 });
    expect(listQ(b.calls).get('maxResults')).toBe('1');
  });

  it('desde/ate viram after:/before:', async () => {
    const { client, calls } = setup();
    await client.search(RT, { query: 'x', since: '2026-03-05', until: '2026-12-01T10:00:00Z', limit: 5 });
    expect(listQ(calls).get('q')).toBe('x after:2026/03/05 before:2026/12/01');
  });

  it('data inválida é recusada sem chamar o Google', async () => {
    const { client, calls } = setup();
    await expect(client.search(RT, { since: 'ontem', limit: 5 })).rejects.toMatchObject({ code: 'UNSUPPORTED_SCOPE' });
    expect(calls).toHaveLength(0);
  });

  it('operadores na consulta são só texto de busca; controle é removido; remetente não escapa dos parênteses', async () => {
    const { client, calls } = setup();
    await client.search(RT, { query: 'a\r\nb\u0000 in:anywhere', from: 'x) OR (label:spam', limit: 5 });
    const q = listQ(calls).get('q')!;
    expect(q).toBe('a b in:anywhere from:(x OR label:spam)');
    expect(q).not.toMatch(/[\u0000-\u001f]/);
  });

  it('devolve resumo com assunto, remetente, data ISO e snippet; pede só metadados', async () => {
    const { client, calls } = setup({ threads: 1 });
    const r = await client.search(RT, { limit: 5 });
    expect(r).toEqual([{ threadId: 't0', from: 'Ana <ana@ufba.br>', subject: 'Prova', date: '2023-11-14T22:13:20.000Z', snippet: 's0' }]);
    const meta = calls.find((c) => c.pathname.endsWith('/threads/t0'))!;
    expect(meta.searchParams.get('format')).toBe('metadata');
    expect(meta.searchParams.getAll('metadataHeaders').sort()).toEqual(['Date', 'From', 'Subject']);
  });

  it.each([403, 429, 500, 503])('%s vira erro de mensagem fixa, sem eco do corpo', async (status) => {
    const { client } = setup({ apiStatus: status });
    const err = await client.search(RT, { limit: 5 }).catch((e) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect(err.message).not.toMatch(/SECRETO|RT-|AT/);
    expect(err.message).toMatch(/Gmail/);
  });

  it('401 e invalid_grant na renovação viram REAUTH_NEEDED', async () => {
    const a = setup({ apiStatus: 401 });
    await expect(a.client.search(RT, { limit: 5 })).rejects.toMatchObject({ code: 'REAUTH_NEEDED' });
    const b = setup({ tokenStatus: 400 });
    await expect(b.client.search(RT, { limit: 5 })).rejects.toMatchObject({ code: 'REAUTH_NEEDED' });
  });
});

describe('GmailClient.thread', () => {
  it('lê a conversa completa com untrusted:true', async () => {
    const { client, calls } = setup();
    const t = await client.thread(RT, 'abc123');
    expect(calls[0].pathname).toBe('/gmail/v1/users/me/threads/abc123');
    expect(calls[0].searchParams.get('format')).toBe('full');
    expect(t).toEqual({
      threadId: 'abc123',
      untrusted: true,
      messages: [
        {
          from: 'Ana <ana@ufba.br>',
          to: ['a@x.com', 'b@x.com'],
          cc: ['c@x.com'],
          date: '2023-11-14T22:13:20.000Z',
          subject: 'Prova',
          body: 'olá corpo',
          attachments: [{ name: 'n.pdf', mimeType: 'application/pdf', sizeBytes: 5 }],
        },
      ],
    });
  });

  it('id com caracteres fora do padrão é recusado sem chamada', async () => {
    const { client, calls } = setup();
    await expect(client.thread(RT, '../me/drafts')).rejects.toMatchObject({ code: 'UNSUPPORTED_SCOPE' });
    expect(calls).toHaveLength(0);
  });

  it('404 vira erro fixo de conversa não encontrada', async () => {
    const { client } = setup({ apiStatus: 404 });
    await expect(client.thread(RT, 'abc')).rejects.toThrow('Conversa não encontrada no Gmail');
  });
});

describe('GmailClient.send / replyContext', () => {
  function sendSetup(opts: { status?: number; threadMsgs?: { headers: { name: string; value: string }[] }[] | null; netFail?: boolean } = {}) {
    const calls: { url: URL; init?: RequestInit }[] = [];
    const fetchFn = (async (url: string | URL, init?: RequestInit) => {
      const u = new URL(String(url));
      if (u.hostname === 'oauth2.googleapis.com') return new Response(JSON.stringify({ access_token: 'AT' }));
      calls.push({ url: u, init });
      if (opts.netFail) throw new Error('rede SEGREDO');
      if (opts.status) return new Response('{"error":"CORPO-SECRETO"}', { status: opts.status });
      if (u.pathname.endsWith('/messages/send')) return new Response(JSON.stringify({ id: 'mid1', threadId: 'tid1' }));
      if (opts.threadMsgs === null) return new Response('{}', { status: 404 });
      const messages = (opts.threadMsgs ?? [{ headers: [{ name: 'Message-Id', value: '<m1@x>' }, { name: 'References', value: '<m0@x>' }, { name: 'Subject', value: 'Prova' }] }]).map((p) => ({ payload: p }));
      return new Response(JSON.stringify({ id: 't', messages }));
    }) as unknown as typeof fetch;
    return { client: new GmailClient(new GoogleAuth({ clientId: 'app-interno', clientSecret: 's', fetchFn }), fetchFn), calls };
  }

  it('POST em messages/send com raw e threadId opcional; devolve ids', async () => {
    const { client, calls } = sendSetup();
    expect(await client.send(RT, 'UkFX', 'abc')).toEqual({ messageId: 'mid1', threadId: 'tid1' });
    const c = calls[0];
    expect(c.url.pathname).toBe('/gmail/v1/users/me/messages/send');
    expect(c.init?.method).toBe('POST');
    expect(JSON.parse(String(c.init?.body))).toEqual({ raw: 'UkFX', threadId: 'abc' });
    await client.send(RT, 'UkFX');
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ raw: 'UkFX' });
  });

  it('threadId inválido é recusado sem chamar o Google', async () => {
    const { client, calls } = sendSetup();
    await expect(client.send(RT, 'UkFX', '../x')).rejects.toBeInstanceOf(SourceError);
    expect(calls).toHaveLength(0);
  });

  it.each([400, 403, 404, 429, 500, 503])('send %s: mensagem fixa, sem eco, uma única chamada (sem retry)', async (status) => {
    const { client, calls } = sendSetup({ status });
    const err = await client.send(RT, 'UkFX').catch((e) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect(err.message).toMatch(/Gmail/);
    expect(err.message).not.toMatch(/SECRETO|RT-|AT\b/);
    expect(calls).toHaveLength(1);
  });

  it('send 401 é REAUTH_NEEDED; 403 fala da permissão de envio', async () => {
    await expect(sendSetup({ status: 401 }).client.send(RT, 'x')).rejects.toMatchObject({ code: 'REAUTH_NEEDED' });
    await expect(sendSetup({ status: 403 }).client.send(RT, 'x')).rejects.toThrow(/envio/);
  });

  it('falha de rede no envio: mensagem fixa que manda conferir Enviados', async () => {
    const { client } = sendSetup({ netFail: true });
    const err = await client.send(RT, 'x').catch((e) => e);
    expect(err.message).toMatch(/Enviados/);
    expect(err.message).not.toMatch(/SEGREDO/);
  });

  it('replyContext lê a última mensagem em format=metadata com os 3 cabeçalhos', async () => {
    const { client, calls } = sendSetup({
      threadMsgs: [
        { headers: [{ name: 'Message-ID', value: '<old@x>' }] },
        { headers: [{ name: 'Message-Id', value: '<m1@x>' }, { name: 'References', value: '<m0@x>' }, { name: 'Subject', value: 'Prova' }] },
      ],
    });
    expect(await client.replyContext(RT, 'abc')).toEqual({ messageId: '<m1@x>', references: '<m0@x>', subject: 'Prova' });
    expect(calls[0].url.pathname).toBe('/gmail/v1/users/me/threads/abc');
    expect(calls[0].url.searchParams.get('format')).toBe('metadata');
    expect(calls[0].url.searchParams.getAll('metadataHeaders').sort()).toEqual(['Message-ID', 'References', 'Subject']);
  });

  it('replyContext: thread inexistente ou sem Message-ID dá erro fixo', async () => {
    await expect(sendSetup({ threadMsgs: null }).client.replyContext(RT, 'abc')).rejects.toThrow('Conversa não encontrada no Gmail');
    await expect(sendSetup({ threadMsgs: [{ headers: [{ name: 'Subject', value: 'x' }] }] }).client.replyContext(RT, 'abc')).rejects.toThrow(/Message-ID/);
    await expect(sendSetup({ threadMsgs: [] }).client.replyContext(RT, 'abc')).rejects.toThrow();
    await expect(sendSetup().client.replyContext(RT, '../x')).rejects.toThrow();
  });
});
