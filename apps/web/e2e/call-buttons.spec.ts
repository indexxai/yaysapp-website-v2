import { expect, test, type Browser, type Page } from './test';
import { apiCall, apiUser, pageAs } from './helpers';

// The call buttons always match what the camera, microphone and screen share are really doing, however fast they are
// clicked. Written up in docs/test-cases/web-call-buttons.md (the WCB numbers).

const callScreen = (p: Page) => p.getByRole('dialog', { name: /(Voice|Video) call with/ });
const button = (p: Page, name: string | RegExp) => callScreen(p).getByRole('button', { name });
/** Two clicks with nothing in between: the second lands while the first is still starting the device. */
const clickTwice = (p: Page, name: string | RegExp) => button(p, name).evaluate((el: HTMLButtonElement) => { el.click(); el.click(); });
const tile = (p: Page, who: string) => p.locator(`[data-testid="call-tile"][data-who="${who}"] video`);
async function playing(p: Page, who: string) {
  await expect(tile(p, who)).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => tile(p, who).evaluate((el: HTMLVideoElement) => el.videoWidth), { timeout: 15_000 }).toBeGreaterThan(0);
}

/** Ali and Sara on a connected call, Ali in `a`. Ali's camera and screen share take a moment to start, as real ones do. */
async function onACall(browser: Browser, media: 'Voice' | 'Video' = 'Voice') {
  const ali = await apiUser('Ali'), sara = await apiUser('Sara');
  const c = await apiCall('/v1/conversations/direct', { userId: sara.id }, ali.tokens.accessToken);
  await apiCall(`/v1/conversations/${c.id}/messages`, { clientId: crypto.randomUUID(), text: 'hi' }, ali.tokens.accessToken);
  const a = await pageAs(browser, ali), s = await pageAs(browser, sara);
  await a.page.addInitScript(() => {
    const w = window as unknown as { __screens: MediaStream[]; __screenAsks: number; __denyCamera: boolean };
    w.__screens = []; w.__screenAsks = 0; w.__denyCamera = false;
    const md = navigator.mediaDevices, gum = md.getUserMedia.bind(md), gdm = md.getDisplayMedia.bind(md);
    const wait = () => new Promise((r) => setTimeout(r, 800));
    md.getUserMedia = async (o) => {
      if (o?.video) { await wait(); if (w.__denyCamera) throw new DOMException('denied', 'NotAllowedError'); }
      return gum(o);
    };
    md.getDisplayMedia = async (o) => { w.__screenAsks++; await wait(); const m = await gdm(o); w.__screens.push(m); return m; };
  });
  await s.page.goto('/chats');
  await a.page.goto(`/chats?c=${c.id}`);
  await a.page.getByRole('button', { name: `${media} call` }).click();
  await s.page.getByRole('alertdialog').getByRole('button', { name: 'Accept' }).click();
  await expect(callScreen(a.page).getByTestId('call-status')).toHaveText(/^\d+:\d\d$/, { timeout: 15_000 });
  await expect.poll(() => s.page.getByTestId('remote-audio').count(), { timeout: 15_000 }).toBeGreaterThan(0);
  return { a: a.page, s: s.page, ali, done: async () => { await a.ctx.close(); await s.ctx.close(); } };
}

test.describe('Call buttons on the web', () => {
  test('WCB-01 camera: on, off and on again in a voice call', async ({ browser }) => {
    const { a, s, ali, done } = await onACall(browser);
    await button(a, 'Turn on video').click();
    await playing(s, ali.id);
    await button(a, 'Camera off').click();
    await expect(tile(s, ali.id)).toHaveCount(0, { timeout: 10_000 });
    await button(a, /Turn on video|Camera on/).click();
    await playing(s, ali.id);
    await expect(button(a, 'Camera off')).toBeVisible();
    await done();
  });

  test('WCB-02 camera: a second click while it starts is ignored, and the next click turns it off', async ({ browser }) => {
    const { a, s, ali, done } = await onACall(browser);
    await clickTwice(a, 'Turn on video');
    await playing(s, ali.id);
    await a.waitForTimeout(500);
    await expect(button(a, 'Camera off')).toBeVisible();
    await button(a, 'Camera off').click();
    await expect(tile(s, ali.id)).toHaveCount(0, { timeout: 10_000 });
    await expect(button(a, /Turn on video|Camera on/)).toBeVisible();
    await done();
  });

  test('WCB-03 camera: after a double click on "Camera off", one click brings it back', async ({ browser }) => {
    const { a, s, ali, done } = await onACall(browser);
    await button(a, 'Turn on video').click();
    await playing(s, ali.id);
    await clickTwice(a, 'Camera off');
    await expect(tile(s, ali.id)).toHaveCount(0, { timeout: 10_000 });
    await button(a, /Turn on video|Camera on/).click({ timeout: 5_000 });
    await playing(s, ali.id);
    await done();
  });

  test('WCB-04 camera: refused, it says why and stays off; allowed later, one click turns it on', async ({ browser }) => {
    const { a, s, ali, done } = await onACall(browser);
    await a.evaluate(() => { (window as unknown as { __denyCamera: boolean }).__denyCamera = true; });
    await button(a, 'Turn on video').click();
    await expect(callScreen(a)).toContainText('Allow microphone and camera for this site');
    await expect(button(a, 'Turn on video')).toBeVisible();
    await a.evaluate(() => { (window as unknown as { __denyCamera: boolean }).__denyCamera = false; });
    await button(a, 'Turn on video').click();
    await playing(s, ali.id);
    await expect(callScreen(a)).not.toContainText('Allow microphone and camera for this site');
    await done();
  });

  test('WCB-05 camera: in a video call, a double click on "Camera off" leaves it off and the button says so', async ({ browser }) => {
    const { a, s, ali, done } = await onACall(browser, 'Video');
    await playing(s, ali.id);
    await expect(button(a, 'Camera off')).toBeVisible();
    await clickTwice(a, 'Camera off');
    await expect(tile(s, ali.id)).toHaveCount(0, { timeout: 10_000 });
    await expect(button(a, 'Camera on')).toBeVisible();
    await done();
  });

  test('WCB-06 microphone: a double click on "Mute" leaves the button and the other side agreeing', async ({ browser }) => {
    const { a, s, done } = await onACall(browser);
    await clickTwice(a, 'Mute');
    await expect(s.getByText('Ali is muted')).toBeVisible({ timeout: 10_000 });
    await expect(button(a, 'Unmute')).toBeVisible();
    await button(a, 'Unmute').click();
    await expect(s.getByText('Ali is muted')).toHaveCount(0, { timeout: 10_000 });
    await expect(button(a, 'Mute')).toBeVisible();
    await done();
  });

  test('WCB-07 screen share: a double click asks once, shares once, and stops with one click', async ({ browser }) => {
    const { a, s, done } = await onACall(browser);
    await clickTwice(a, 'Share screen');
    await expect(s.getByText('Ali is presenting')).toBeVisible({ timeout: 15_000 });
    await a.waitForTimeout(500);
    expect(await a.evaluate(() => (window as unknown as { __screenAsks: number }).__screenAsks)).toBe(1);
    await button(a, 'Stop sharing').click({ timeout: 5_000 });
    await expect(s.getByText('Ali is presenting')).toHaveCount(0, { timeout: 15_000 });
    await expect(button(a, 'Share screen')).toBeVisible();
    await done();
  });

  test('WCB-08 screen share: stopped from the browser\'s own bar, the button goes back to "Share screen"', async ({ browser }) => {
    const { a, s, done } = await onACall(browser);
    await button(a, 'Share screen').click();
    await expect(s.getByText('Ali is presenting')).toBeVisible({ timeout: 15_000 });
    await expect(button(a, 'Stop sharing')).toBeVisible();
    // What Chrome does when you press its "Stop sharing" bar.
    await a.evaluate(() => { for (const m of (window as unknown as { __screens: MediaStream[] }).__screens) for (const t of m.getTracks()) { t.stop(); t.dispatchEvent(new Event('ended')); } });
    await expect(s.getByText('Ali is presenting')).toHaveCount(0, { timeout: 15_000 });
    await expect(button(a, 'Share screen')).toBeVisible({ timeout: 5_000 });
    await done();
  });
});
