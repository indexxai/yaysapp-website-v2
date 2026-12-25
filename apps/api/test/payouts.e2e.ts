import { createHmac } from 'crypto';
import http from 'http';
import { ObjectId } from 'mongodb';
import type { PointsSummary } from '@yays/shared';
import { startApp, type TestApp } from './helpers';
import { makeUser, sleep, type TUser } from './chat-helpers';

const KEY = 'k'.repeat(40), SECRET = 's'.repeat(40);
/** Answers like Indexx's /yays/rewards: checks the signature, pays an id once. */
function indexx() {
  const s = { wallets: new Map<string, number>(), done: new Map<string, number>(), calls: [] as string[], mode: 'ok' as 'ok' | 'down' | 'lose-answer', refuse: null as string | null, url: '', close: async () => {} };
  const server = http.createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const send = (status: number, data: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data })); };
      if (s.mode === 'down') return send(500, null);
      const at = String(req.headers['x-yays-timestamp']);
      if (req.headers['x-yays-signature'] !== createHmac('sha256', SECRET).update(`${at}.${req.url}.${raw}`).digest('hex') || req.headers['x-yays-api-key'] !== KEY) return send(401, null);
      const b = JSON.parse(raw) as { id: string; accountEmail: string; amount: number }, have = s.wallets.get(b.accountEmail);
      s.calls.push(`${req.url} ${b.accountEmail} ${b.amount ?? ''}`);
      if (req.url === '/balance') return send(200, { account: have !== undefined, frozen: false, balance: have ?? 0 });
      if (s.done.has(b.id)) return send(200, { result: req.url === '/credit' ? 'paid' : 'spent', repeated: true });
      if (have === undefined) return send(200, { result: 'no_account' });
      if (s.refuse) return send(200, { result: s.refuse });
      const n = req.url === '/credit' ? b.amount : -b.amount;
      if (have + n < 0) return send(200, { result: 'not_enough' });
      s.wallets.set(b.accountEmail, have + n); s.done.set(b.id, n);
      if (s.mode === 'lose-answer') return req.socket.destroy();
      send(200, { result: n > 0 ? 'paid' : 'spent', balance: have + n });
    });
  });
  return new Promise<typeof s>((ok) => server.listen(0, '127.0.0.1', () => { s.url = `http://127.0.0.1:${(server.address() as { port: number }).port}`; s.close = () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }); ok(s); }));
}
async function until<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 5000): Promise<T> { const end = Date.now() + ms; let v = await fn(); while (!ok(v) && Date.now() < end) { await sleep(50); v = await fn(); } return v; }

describe('Rewards paid into the BTCY wallet', () => {
  let t: TestApp; let x: Awaited<ReturnType<typeof indexx>>;
  const points = async (u: TUser) => (await t.http.get('/v1/rewards/points').set(u.auth).expect(200)).body as PointsSummary;
  const claim = (u: TUser) => t.http.post('/v1/rewards/checkin').set(u.auth).expect(200);
  const emailOf = async (u: TUser) => (await t.db.collection('users').findOne({ _id: new ObjectId(u.id) }) ?? await t.db.collection('User').findOne({ _id: new ObjectId(u.id) }))!.yc.emailLower as string;
  const entries = (u: TUser) => t.db.collection('yc_points_ledger').find({ userId: new ObjectId(u.id) }).toArray();
  const due = () => t.db.collection('yc_points_ledger').updateMany({ 'pay.next': { $exists: true } }, { $set: { 'pay.next': new Date() } });
  const old = (u: TUser, balance: number) => t.db.collection('yc_points').updateOne({ _id: new ObjectId(u.id) }, { $set: { balance, pending: 0 } }, { upsert: true });
  const buy = (u: TUser) => t.http.post('/v1/ai/quota/extra').set(u.auth);
  beforeAll(async () => { x = await indexx(); t = await startApp({ INDEXX_REWARDS_KEY: KEY, INDEXX_REWARDS_SECRET: SECRET, INDEXX_REWARDS_URL: x.url }); });
  afterAll(async () => { await t.close(); await x.close(); });
  afterEach(() => { x.mode = 'ok'; x.refuse = null; });

  it('a new reward reaches the wallet once; tokens from before stay in YaysApp', async () => {
    const u = await makeUser(t, 'Sara'), email = await emailOf(u);
    x.wallets.set(email, 7); await old(u, 300);
    const s = (await claim(u)).body; expect(s.claimedToday).toBe(true);
    const p = await until(() => points(u), (v) => v.payout?.waiting === 0);
    expect(p).toMatchObject({ balance: 317, earnedToday: 10, payout: { state: 'ok', wallet: 17, waiting: 0, earlier: 300 } });
    expect(x.wallets.get(email)).toBe(17);
    expect((await t.http.get('/v1/rewards/checkin').set(u.auth)).body.balance).toBe(317);
    expect((await entries(u)).map((e) => e.pay.state)).toEqual(['paid']);
  });

  it('a lost answer is asked again and still pays once', async () => {
    const u = await makeUser(t, 'Lost'), email = await emailOf(u);
    x.wallets.set(email, 0); x.mode = 'lose-answer';
    await claim(u); await until(async () => x.wallets.get(email), (v) => v === 10);
    expect((await until(() => entries(u), (e) => e[0]!.pay.tries >= 1))[0]!.pay.state).toBe('waiting');
    x.mode = 'ok'; await sleep(100); await due(); await claimKick();
    expect((await until(() => entries(u), (e) => e[0]!.pay.state === 'paid'))[0]!.pay.state).toBe('paid');
    expect(x.wallets.get(email)).toBe(10);
    expect((await points(u)).balance).toBe(10);
  });
  /** Any new reward wakes the sender. */
  const claimKick = async () => { const k = await makeUser(t, 'Kick'); x.wallets.set(await emailOf(k), 0); await claim(k); };

  it('while Indexx is down the reward waits, and the balance never dips', async () => {
    const u = await makeUser(t, 'Down'), email = await emailOf(u);
    x.wallets.set(email, 40); expect((await points(u)).balance).toBe(40);
    x.mode = 'down'; await claim(u); await sleep(150);
    expect(await points(u)).toMatchObject({ balance: 50, payout: { state: 'unavailable', wallet: 40, waiting: 10 } });
    x.mode = 'ok'; await due(); await claimKick();
    expect(await until(() => points(u), (v) => v.payout?.waiting === 0)).toMatchObject({ balance: 50, payout: { state: 'ok', wallet: 50 } });
  });

  it('without an Indexx account rewards wait, then go out once there is one', async () => {
    const u = await makeUser(t, 'New'), email = await emailOf(u);
    await claim(u);
    await until(() => entries(u), (e) => e[0]!.pay.state === 'no_account');
    expect(await points(u)).toMatchObject({ balance: 10, payout: { state: 'no_account', wallet: null, waiting: 10 } });
    x.wallets.set(email, 0);
    expect(await until(() => points(u), (v) => v.payout?.waiting === 0)).toMatchObject({ balance: 10, payout: { state: 'ok', wallet: 10 } });
  });

  it('refused by Indexx (limit, frozen, budget): kept, not lost', async () => {
    for (const why of ['limit', 'frozen', 'budget']) {
      const u = await makeUser(t, `R${why}`), email = await emailOf(u);
      x.wallets.set(email, 0); x.refuse = why; await claim(u);
      const e = await until(() => entries(u), (v) => v[0]!.pay.state === why);
      expect(e[0]!.pay.state).toBe(why); expect(e[0]!.pay.next.getTime()).toBeGreaterThan(Date.now());
      expect(await points(u)).toMatchObject({ balance: 10, payout: { waiting: 10 } });
      x.refuse = null; await due(); await claimKick();
      await until(async () => x.wallets.get(email), (v) => v === 10); expect(x.wallets.get(email)).toBe(10);
    }
  });

  it('the Indexx email someone signed in with wins over their YaysApp email', async () => {
    const u = await makeUser(t, 'Linked');
    x.wallets.set(await emailOf(u), 0); x.wallets.set('other@example.com', 0);
    await t.db.collection('users').updateOne({ _id: new ObjectId(u.id) }, { $set: { 'yc.indexx': { email: 'other@example.com', linkedAt: new Date() } } });
    await claim(u); await until(async () => x.wallets.get('other@example.com'), (v) => v === 10);
    expect(x.wallets.get('other@example.com')).toBe(10); expect(x.wallets.get(await emailOf(u))).toBe(0);
  });

  it('extra Jack’s AI messages: YaysApp tokens first, the rest from the wallet, once', async () => {
    const u = await makeUser(t, 'Buyer'), email = await emailOf(u);
    x.wallets.set(email, 60); await old(u, 30);
    await buy(u).expect(200);
    expect(await points(u)).toMatchObject({ balance: 40, payout: { wallet: 40, earlier: 0 } });
    expect((await buy(u)).body.error.message).toContain('That isn’t enough'); expect(x.wallets.get(email)).toBe(40);
    // The answer is lost after the tokens were taken: trying again gives the messages without taking more.
    x.wallets.set(email, 100); x.mode = 'lose-answer';
    expect((await buy(u)).status).toBe(503); expect(x.wallets.get(email)).toBe(50);
    x.mode = 'ok'; const before = (await t.http.get('/v1/ai/quota').set(u.auth)).body.limit;
    expect((await buy(u).expect(200)).body.limit).toBe(before + 10); expect(x.wallets.get(email)).toBe(50);
    expect((await entries(u)).filter((e) => e.amount < 0)).toHaveLength(2);
  });
});

describe('Switch off', () => {
  it('rewards stay in YaysApp and nothing is marked to send', async () => {
    const t = await startApp(); const u = await makeUser(t, 'Off');
    await t.http.post('/v1/rewards/checkin').set(u.auth).expect(200);
    const p = (await t.http.get('/v1/rewards/points').set(u.auth)).body as PointsSummary;
    expect(p.balance).toBe(10); expect(p.payout).toBeUndefined();
    expect((await t.db.collection('yc_points_ledger').findOne({}))!.pay).toBeUndefined();
    await t.close();
  });
});
