import { OAuthController } from './oauth.controller';

function setup() {
  const connections = {
    isGmailState: (s: unknown) => typeof s === 'string' && s.startsWith('web.gmail.'),
    isWebState: (s: unknown) => typeof s === 'string' && s.startsWith('web.'),
    gmailCallback: jest.fn(async () => 'https://web/connections?connected=gmail'),
    classroomCallback: jest.fn(async () => 'https://web/connections?connected=classroom'),
  };
  const oauth = { verifySession: async () => undefined };
  const ctrl = new OAuthController(oauth as never, {} as never, {} as never, connections as never);
  const res = { redirect: jest.fn() };
  const req = { headers: {}, query: {}, protocol: 'https', get: () => 'api.ufba.app' };
  return { ctrl, connections, res, req };
}

describe('callback google', () => {
  it('roteia state web.gmail.* para o Gmail e web.* para o Classroom', async () => {
    const a = setup();
    await a.ctrl.googleCallback('c', 'web.gmail.abc', a.req as never, a.res as never);
    expect(a.connections.gmailCallback).toHaveBeenCalledTimes(1);
    expect(a.connections.classroomCallback).not.toHaveBeenCalled();
    expect(a.res.redirect).toHaveBeenCalledWith(303, 'https://web/connections?connected=gmail');

    const b = setup();
    await b.ctrl.googleCallback('c', 'web.abc', b.req as never, b.res as never);
    expect(b.connections.classroomCallback).toHaveBeenCalledTimes(1);
    expect(b.connections.gmailCallback).not.toHaveBeenCalled();
  });
});
