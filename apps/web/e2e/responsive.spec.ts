import { expect, test } from './test';

test('sign-in fits a phone screen with no sideways scroll', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'phone screens only');
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'Sign in to YaysApp' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.getByRole('button', { name: 'Send code' })).toBeInViewport();
});

test('on a phone, the chat list and a chat each take the whole screen', async ({ browser }) => {
  const { apiUser, pageAs } = await import('./helpers');
  const ali = await apiUser('Ali'), sara = await apiUser('Sara');
  const a = await pageAs(browser, ali, { width: 412, height: 915 });
  await a.page.goto('/chats');
  await a.page.getByRole('button', { name: 'New chat' }).first().click();
  await a.page.getByLabel('Find someone').fill(`@${sara.username}`);
  await a.page.getByRole('button', { name: 'Search' }).click();
  await a.page.getByTestId('lookup-result').click();
  await expect(a.page.getByRole('region', { name: 'Chat with Sara' })).toBeVisible();
  await expect(a.page.getByRole('navigation', { name: 'Chats' })).toBeHidden();
  await a.page.getByLabel('Message', { exact: true }).fill('from my phone');
  await a.page.getByLabel('Message', { exact: true }).press('Enter');
  await expect(a.page.getByRole('button', { name: 'Record' })).toBeInViewport();
  const overflow = await a.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await a.page.getByRole('button', { name: 'Chats' }).click();
  await expect(a.page.getByTestId('chat-row').filter({ hasText: 'Sara' })).toContainText('from my phone');
  await a.ctx.close();
});

test('phones: menu along the bottom, the chat’s name in view with its extra buttons in a menu, and past Jack chats', async ({ browser }) => {
  const { apiUser, pageAs } = await import('./helpers');
  const ali = await apiUser('Ali'), sara = await apiUser('Sara Ahmed');
  const a = await pageAs(browser, ali, { width: 360, height: 740 });
  await a.page.goto('/chats');
  await expect(a.page.getByRole('link', { name: /Settings and profile/ })).toBeInViewport({ ratio: 1 });
  expect((await a.page.getByRole('navigation', { name: 'Main' }).boundingBox())!.y).toBeGreaterThan(600);
  await a.page.getByRole('button', { name: 'New chat' }).first().click();
  await a.page.getByLabel('Find someone').fill(`@${sara.username}`);
  await a.page.getByRole('button', { name: 'Search' }).click();
  await a.page.getByTestId('lookup-result').click();
  const name = a.page.locator('.convo__who strong');
  await expect(name).toHaveText('Sara Ahmed');
  expect((await name.boundingBox())!.width).toBeGreaterThan(60);
  await a.page.getByRole('button', { name: 'More', exact: true }).click();
  await a.page.getByRole('menuitem', { name: 'Search' }).click();
  await expect(a.page.getByRole('menu', { name: 'More for this chat' })).toBeHidden();
  await a.page.goto('/ai');
  await a.page.getByLabel('Message Jack').fill('Hello Jack');
  await a.page.getByRole('button', { name: 'Send' }).click();
  await expect(a.page).toHaveURL(/\/ai\?c=/);
  await a.page.getByRole('button', { name: 'Conversations' }).click();
  await a.page.getByRole('button', { name: 'New chat' }).click();
  await expect(a.page).toHaveURL(/\/ai$/);
  await a.page.getByRole('button', { name: 'Conversations' }).click();
  await a.page.locator('.p2-ai__conv').first().click();
  await expect(a.page.getByRole('button', { name: 'Delete' })).toBeInViewport({ ratio: 1 });
  await a.ctx.close();
});

test('Discover scrolls to its end on a short screen', async ({ browser }) => {
  const { apiUser, pageAs } = await import('./helpers');
  const a = await pageAs(browser, await apiUser('Ali'), { width: 844, height: 300 });
  await a.page.goto('/circles/discover');
  const page = a.page.locator('.cpage');
  await expect(page).toBeVisible();
  await expect.poll(() => page.evaluate((e) => { e.scrollTop = 9999; return e.scrollTop; })).toBeGreaterThan(0);
  await a.ctx.close();
});
