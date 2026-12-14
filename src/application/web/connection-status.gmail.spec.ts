import { ConnectionStatus } from './connection-status';

const P = { userId: 'u1', clientId: 'c' } as never;

function build(opts: { enabled?: boolean; present?: boolean; accounts?: { accountKey: string; status: string }[]; health?: unknown[] } = {}) {
  const stored = (opts.accounts ?? []).map((a) => ({ id: 'a', secret: {}, ...a }));
  const accounts = { findByUserAndProvider: async (_u: string, prov: string) => (prov === 'GMAIL' ? stored : []) };
  const cofre = { cofre: async () => null };
  const classroom = { enabled: () => false, apps: () => [] };
  const slots = { count: async () => 0 };
  const siasb = { status: async () => ({ state: 'disconnected', expiresAt: null }), offer: async () => ({ offered: false }) };
  const health = { list: async () => opts.health ?? [] };
  const gmail = { enabled: () => opts.enabled ?? true };
  return new ConnectionStatus(
    cofre as never, accounts as never, classroom as never, slots as never, siasb as never,
    Date.now, 30, health as never, opts.present === false ? undefined : (gmail as never),
  );
}

describe('ConnectionStatus: gmail', () => {
  it('me.connections.gmail vem offered:false e disconnected com a flag desligada', async () => {
    const s = build({ enabled: false, accounts: [{ accountKey: 'ana@ufba.br', status: 'OK' }] });
    expect((await s.connections(P)).gmail).toEqual({ offered: false, status: 'disconnected', account: null, health: null });
    expect(await s.hasSource('u1', 'gmail')).toBe(false);
    expect(await s.hasAccess('u1', 'gmail')).toBe(false);
    expect((await build({ present: false }).connections(P)).gmail.offered).toBe(false);
  });

  it('flag ligada sem conta: offered:true e disconnected', async () => {
    const s = build();
    expect((await s.connections(P)).gmail).toEqual({ offered: true, status: 'disconnected', account: null, health: null });
    expect(await s.hasAccess('u1', 'gmail')).toBe(true);
    expect(await s.hasSource('u1', 'gmail')).toBe(false);
  });

  it('conectado vem offered:true, status connected, account = e-mail', async () => {
    const at = new Date('2026-12-01T10:00:00Z');
    const s = build({
      accounts: [{ accountKey: 'ana@ufba.br', status: 'OK' }],
      health: [{ provider: 'GMAIL', accountKey: 'ana@ufba.br', state: 'ok', reason: null, lastSuccessAt: at, lastFailureAt: null }],
    });
    const g = (await s.connections(P)).gmail;
    expect(g).toMatchObject({ offered: true, status: 'connected', account: 'ana@ufba.br' });
    expect(g.health).toMatchObject({ state: 'ok', reason: null, since: at.toISOString() });
    expect(await s.hasSource('u1', 'gmail')).toBe(true);
  });

  it('REAUTH_NEEDED vira reconnect_required com health action reconnect', async () => {
    const s = build({ accounts: [{ accountKey: 'ana@ufba.br', status: 'REAUTH_NEEDED' }] });
    const g = (await s.connections(P)).gmail;
    expect(g).toMatchObject({ offered: true, status: 'reconnect_required', account: 'ana@ufba.br' });
    expect(g.health).toMatchObject({ state: 'action_required', action: 'reconnect', reason: 'token_revoked' });
    expect(await s.hasSource('u1', 'gmail')).toBe(true);
  });
});
