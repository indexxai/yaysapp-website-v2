import { createHmac } from 'crypto';
import { ObjectId } from 'mongodb';
import type { BtcyPayout } from '@yays/shared';
import type { Logger } from '../common/logger';
import type { LedgerDoc, RewardsService } from './rewards.service';

type Answer = { result?: string; repeated?: boolean; balance?: number; account?: boolean; frozen?: boolean };
/** Indexx took the request but said no, or couldn't be reached (status 0). */
export class IndexxRewardsError extends Error { constructor(readonly status: number, message: string) { super(message); } }

/** Signed server-to-server calls to Indexx: pay a reward as BTCY, spend BTCY, read a BTCY wallet. */
export class IndexxRewardsClient {
  constructor(private readonly o: { url: string; key: string; secret: string }) {}
  async post(path: '/credit' | '/spend' | '/balance', body: Record<string, unknown>, timeoutMs = 15_000): Promise<Answer> {
    const at = String(Date.now()), text = JSON.stringify(body);
    const signature = createHmac('sha256', this.o.secret).update(`${at}.${path}.${text}`).digest('hex');
    let res: Response;
    try {
      res = await fetch(`${this.o.url.replace(/\/$/, '')}${path}`, {
        method: 'POST', body: text, signal: AbortSignal.timeout(timeoutMs),
        headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'YaysApp/2.0 (+https://yaysapp.com)', 'x-yays-api-key': this.o.key, 'x-yays-timestamp': at, 'x-yays-signature': signature },
      });
    } catch { throw new IndexxRewardsError(0, 'no answer'); }
    const j = await res.json().catch(() => null) as { data?: Answer; message?: string } | null;
    if (!res.ok || !j?.data) throw new IndexxRewardsError(res.status, j?.message ?? 'unexpected answer');
    return j.data;
  }
}

const MIN = 60_000, HOUR = 60 * MIN;
const LEASE = 2 * MIN;
/** How long until a reward that couldn't be paid is tried again. */
const RETRY: Record<string, () => number> = {
  no_account: () => HOUR, no_email: () => HOUR, frozen: () => 6 * HOUR, budget: () => HOUR,
  limit: () => 86400_000 - (Date.now() % 86400_000) + MIN, // the limit is per UTC day
};

/**
 * Sends each new reward to the person's BTCY wallet on Indexx, once: the ledger entry's id is the payment's id, and
 * Indexx pays an id only once. Rewards wait here (and count in the balance) until Indexx says they are paid.
 */
export class PayoutsService {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private again = false;
  private stopped = false;

  constructor(readonly client: IndexxRewardsClient, private readonly rewards: RewardsService, private readonly log: Logger) {}

  start(everyMs = 30_000) { this.timer = setInterval(() => this.kick(), everyMs); this.timer.unref(); this.kick(); }
  async stop() { this.stopped = true; clearInterval(this.timer); await this.running; }
  /** Pay what is waiting, now. */
  kick() {
    if (this.stopped) return;
    if (this.running) { this.again = true; return; }
    this.running = this.drain().catch((e) => this.log.warn({ err: e }, 'sending rewards to Indexx failed')).finally(() => { this.running = undefined; if (this.again) { this.again = false; this.kick(); } });
  }

  /** The email of this person's Indexx account: the one they signed in to Indexx with, or else their checked YaysApp email. */
  async emailOf(me: ObjectId): Promise<string | null> {
    const u = await this.rewards.users.findOne({ _id: me }, { projection: { 'yc.indexx.email': 1, 'yc.emailLower': 1, 'yc.emailVerifiedAt': 1 } });
    const yc = u?.yc as { indexx?: { email?: string }; emailLower?: string; emailVerifiedAt?: Date } | undefined;
    return yc?.indexx?.email?.toLowerCase() ?? (yc?.emailVerifiedAt ? yc.emailLower ?? null : null);
  }

  private async drain() {
    while (!this.stopped) {
      const now = new Date();
      // Taking an entry hides it for two minutes, so two servers don't send it together (and if they did, it pays once).
      const e = await this.rewards.ledger.findOneAndUpdate({ 'pay.next': { $lte: now } }, { $set: { 'pay.next': new Date(now.getTime() + LEASE) }, $inc: { 'pay.tries': 1 } }, { sort: { 'pay.next': 1 }, returnDocument: 'after' });
      if (!e) return;
      if (!(await this.pay(e))) return;
    }
  }

  /** Returns false when Indexx isn't answering: stop, and try everything again later. */
  private async pay(e: LedgerDoc): Promise<boolean> {
    const later = (state: string, ms: number) => this.rewards.ledger.updateOne({ _id: e._id, 'pay.next': { $exists: true } }, { $set: { 'pay.state': state, 'pay.next': new Date(Date.now() + ms) } });
    const accountEmail = await this.emailOf(e.userId);
    if (!accountEmail) { await later('no_email', RETRY.no_email!()); return true; }
    try {
      const r = await this.client.post('/credit', { id: `yays:${e._id.toHexString()}`, accountEmail, amount: e.amount, title: e.title, kind: e.kind });
      if (r.result === 'paid') await this.rewards.paid(e, r.balance);
      else await later(r.result ?? 'waiting', (RETRY[r.result ?? ''] ?? (() => HOUR))());
      return true;
    } catch (err) {
      const status = err instanceof IndexxRewardsError ? err.status : -1;
      const refused = status === 400 || status === 409;
      await later('waiting', refused ? 6 * HOUR : Math.min(HOUR, 15_000 * 2 ** Math.min(8, e.pay?.tries ?? 1)));
      this.log[refused ? 'error' : 'warn']({ status, entry: e._id.toHexString(), said: err instanceof Error ? err.message : '' }, 'a reward was not sent to Indexx');
      return refused;
    }
  }

  /** The BTCY wallet as Indexx has it now. If Indexx doesn't answer, the last number it gave. */
  async wallet(me: ObjectId, last: number | null): Promise<Pick<BtcyPayout, 'state' | 'wallet'>> {
    const accountEmail = await this.emailOf(me);
    if (!accountEmail) return { state: 'no_account', wallet: null };
    try {
      const a = await this.client.post('/balance', { accountEmail }, 6_000);
      if (a.account) {
        await this.rewards.balances.updateOne({ _id: me }, { $set: { wallet: a.balance ?? 0 }, $setOnInsert: { balance: 0, pending: 0 } }, { upsert: true });
        // They have an account now: whatever waited for one goes out straight away.
        const woke = await this.rewards.ledger.updateMany({ userId: me, 'pay.state': { $in: ['no_account', 'no_email'] }, 'pay.next': { $gt: new Date(Date.now() + LEASE) } }, { $set: { 'pay.next': new Date(), 'pay.state': 'waiting' } });
        if (woke.modifiedCount) this.kick();
      }
      return { state: a.frozen ? 'frozen' : a.account ? 'ok' : 'no_account', wallet: a.account ? a.balance ?? 0 : null };
    } catch { return { state: 'unavailable', wallet: last }; }
  }
}
