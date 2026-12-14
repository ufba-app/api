import { ConnectionsService } from './connections.service';
import { ApiError } from './web-api';
import { LinkError } from '../oauth/oauth-ports';

const P = { userId: 'u1', clientId: 'c' } as never;
const WEB = 'https://meu.ufba.app';
const API = 'https://api.ufba.app/';
const CB = 'https://api.ufba.app/oauth/callback/google';

interface Acc {
  id: string;
  accountKey: string;
}

function build(
  opts: {
    enabled?: boolean;
    present?: boolean;
    email?: string;
    handle?: (userId: string, code: string, cb: string, expected: string) => Promise<{ email: string }>;
    stored?: Acc[];
    now?: () => number;
  } = {},
) {
  const calls = { startUrl: [] as string[][], handle: [] as string[][], deleted: [] as string[], disconnected: [] as string[][] };
  const stored = opts.stored ?? [];
  const gmail = {
    enabled: () => opts.enabled ?? true,
    startUrl: async (cb: string, state: string) => {
      calls.startUrl.push([cb, state]);
      return `https://accounts.google.com/auth?state=${state}`;
    },
    handleCallback:
      opts.handle ??
      (async (u: string, code: string, cb: string, expected: string) => {
        calls.handle.push([u, code, cb, expected]);
        const email = opts.email ?? 'ana@ufba.br';
        if (email !== expected) throw new LinkError('Use o Gmail do seu login.', 'source_account_not_owned');
        return { email };
      }),
  };
  const accounts = {
    findByUserAndProvider: async (_u: string, prov: string) => (prov === 'GMAIL' ? stored : []),
    delete: async (id: string) => {
      calls.deleted.push(id);
    },
  };
  const users = { findProfile: async () => ({ id: 'u1', email: 'ana@ufba.br', name: null }) };
  const svc = new ConnectionsService(
    users as never, {} as never, {} as never, {} as never, {} as never, accounts as never, {} as never, {} as never,
    {} as never, {} as never,
    { webOrigin: WEB, institutionalDomain: 'ufba.br' },
    opts.now ?? Date.now,
    async (u, s) => {
      calls.disconnected.push([u, s]);
    },
    undefined,
    undefined,
    opts.present === false ? undefined : (gmail as never),
  );
  return { svc, calls };
}

const stateOf = (url: string) => new URL(url).searchParams.get('state')!;
const failure = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as ApiError;
  }
  throw new Error('não falhou');
};

describe('ConnectionsService (Gmail)', () => {
  it('gmailStart responde 503 not_supported com a flag desligada', async () => {
    for (const o of [{ enabled: false }, { present: false }]) {
      const e = await failure(build(o).svc.gmailStart(P, API));
      expect(e).toBeInstanceOf(ApiError);
      expect(e.status).toBe(503);
      expect(e.code).toBe('not_supported');
    }
  });

  it('gmailStart usa o redirect do app interno e um state web.gmail.*', async () => {
    const { svc, calls } = build();
    const url = await svc.gmailStart(P, API);
    expect(calls.startUrl[0][0]).toBe(CB);
    expect(stateOf(url)).toMatch(/^web\.gmail\./);
    expect(svc.isGmailState(stateOf(url))).toBe(true);
    expect(svc.isGmailState('web.abc')).toBe(false);
    expect(svc.isGmailState(undefined)).toBe(false);
  });

  it('gmailCallback com state de outra pessoa ou sessão diferente falha', async () => {
    const { svc, calls } = build();
    const state = stateOf(await svc.gmailStart(P, API));
    const r1 = new URL(await svc.gmailCallback({ state, code: 'x' }, 'u2', API));
    expect(r1.searchParams.get('error')).toBe('invalid_request');
    // o state foi consumido; mesmo a sessão certa não o reaproveita
    const state2 = stateOf(await svc.gmailStart(P, API));
    const r2 = new URL(await svc.gmailCallback({ state: state2, code: 'x' }, null, API));
    expect(r2.searchParams.get('error')).toBe('invalid_request');
    expect(calls.handle).toHaveLength(0);
  });

  it('state é de uso único', async () => {
    const { svc } = build();
    const state = stateOf(await svc.gmailStart(P, API));
    const ok = new URL(await svc.gmailCallback({ state, code: 'x' }, 'u1', API));
    expect(ok.searchParams.get('connected')).toBe('gmail');
    const again = new URL(await svc.gmailCallback({ state, code: 'x' }, 'u1', API));
    expect(again.searchParams.get('error')).toBe('invalid_request');
  });

  it('state vencido (TTL) é recusado', async () => {
    let t = 1_000;
    const { svc } = build({ now: () => t });
    const state = stateOf(await svc.gmailStart(P, API));
    t += 10 * 60_000 + 1;
    const r = new URL(await svc.gmailCallback({ state, code: 'x' }, 'u1', API));
    expect(r.searchParams.get('error')).toBe('invalid_request');
  });

  it('erro access_denied volta com mensagem pt-BR', async () => {
    const { svc, calls } = build();
    const state = stateOf(await svc.gmailStart(P, API));
    const r = new URL(await svc.gmailCallback({ state, error: 'access_denied' }, 'u1', API));
    expect(r.origin + r.pathname).toBe(`${WEB}/connections`);
    expect(r.searchParams.get('error')).toBe('access_denied');
    expect(r.searchParams.get('message')).toBe('Conexão com o Gmail cancelada na tela do Google.');
    expect(calls.handle).toHaveLength(0);
  });

  it('sucesso redireciona com connected=gmail', async () => {
    const { svc, calls } = build();
    const state = stateOf(await svc.gmailStart(P, API));
    const r = await svc.gmailCallback({ state, code: 'cod' }, 'u1', API);
    expect(r).toBe(`${WEB}/connections?connected=gmail`);
    expect(calls.handle[0]).toEqual(['u1', 'cod', CB, 'ana@ufba.br']);
  });

  it('reconectar substitui: contas antigas do Gmail da pessoa saem', async () => {
    const { svc, calls } = build({ stored: [{ id: 'old', accountKey: 'antiga@ufba.br' }, { id: 'new', accountKey: 'ana@ufba.br' }] });
    const state = stateOf(await svc.gmailStart(P, API));
    await svc.gmailCallback({ state, code: 'c' }, 'u1', API);
    expect(calls.deleted).toEqual(['old']);
  });

  it('e-mail diferente do login: recusa com mensagem fixa, não guarda nada e não mexe na conta antiga', async () => {
    const { svc, calls } = build({ email: 'outra@ufba.br', stored: [{ id: 'antiga', accountKey: 'ana@ufba.br' }] });
    const state = stateOf(await svc.gmailStart(P, API));
    const r = new URL(await svc.gmailCallback({ state, code: 'c' }, 'u1', API));
    expect(r.searchParams.get('error')).toBe('source_account_not_owned');
    expect(r.searchParams.get('message')).not.toContain('outra@ufba.br');
    expect(r.searchParams.get('connected')).toBeNull();
    expect(calls.deleted).toEqual([]);
  });

  it('falha da conexão: mensagem do LinkError passa; erro desconhecido vira texto fixo', async () => {
    const a = build({ handle: async () => { throw new LinkError('Escolha uma conta @ufba.br'); } });
    const s1 = stateOf(await a.svc.gmailStart(P, API));
    const r1 = new URL(await a.svc.gmailCallback({ state: s1, code: 'c' }, 'u1', API));
    expect(r1.searchParams.get('error')).toBe('source_unavailable');
    const b = build({ handle: async () => { throw new Error('corpo secreto do google'); } });
    const s2 = stateOf(await b.svc.gmailStart(P, API));
    const r2 = new URL(await b.svc.gmailCallback({ state: s2, code: 'c' }, 'u1', API));
    expect(r2.searchParams.get('message')).not.toContain('secreto');
  });

  it('disconnectGmail apaga a conta e as permissões gmail.*', async () => {
    const { svc, calls } = build({ stored: [{ id: 'a1', accountKey: 'ana@ufba.br' }] });
    await svc.disconnectGmail(P);
    expect(calls.deleted).toEqual(['a1']);
    expect(calls.disconnected).toEqual([['u1', 'gmail']]);
  });
});
