import { readFileSync } from 'fs';
import path from 'path';
import { expect, test } from '@playwright/test';

/** The approved wording of the legal pages (content/*.html), without its tags. */
const approvedText = (file: string) => readFileSync(path.join(__dirname, '../content', file), 'utf8')
  .replace(/<!--[\s\S]*?-->|<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;|&#\d+;/g, ' ');
/** Letters and digits only, lower case: the wording must match exactly; styling and spacing may not. */
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

test('home: the same page as the web app, with Open web app going to the web app', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The chat app that rewards you for showing up.');
  await expect(page.getByRole('link', { name: 'Open web app' }).first()).toHaveAttribute('href', /\/sign-in$/);
  await expect(page.getByRole('link', { name: 'Download YaysApp on the App Store' }).first()).toHaveAttribute('href', /apps\.apple\.com\/app\/yaysapp\/id6795224627$/);
  await expect(page.getByRole('link', { name: 'Get YaysApp on Google Play' }).first()).toHaveAttribute('href', /id=com\.indexx\.yaysapp$/);
  for (const id of ['features', 'earn', 'communities', 'download', 'faq']) await expect(page.locator(`#${id}`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open the chat assistant' })).toBeVisible();
  for (const img of await page.locator('img:visible').all()) expect(await img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
});

test('light and dark: the button switches, and the choice is kept', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.goto('/privacy');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'Switch to light theme' })).toBeVisible();
});

for (const [route, file, title] of [['/privacy', 'privacy.html', 'Privacy Policy'], ['/terms', 'terms.html', 'Terms of Use'], ['/support', 'support.html', 'Support'], ['/delete-account', 'delete-account.html', 'Delete Your Account']] as const) {
  test(`${route}: shows the approved wording, and the old .html address still works`, async ({ page, request }) => {
    await page.goto(route);
    await expect(page).toHaveTitle(`${title} — YaysApp`);
    const now = words((await page.locator('main').textContent()) ?? '');
    expect(now).toBe(words(approvedText(file)));
    expect((await request.get(`/${file}`)).status()).toBe(200);
  });
}

test('footer links reach every page', async ({ page }) => {
  for (const [name, url] of [['Privacy policy', '/privacy'], ['Delete account', '/delete-account'], ['Terms', '/terms'], ['Support', '/support']]) {
    await page.goto('/');
    await page.getByRole('contentinfo').getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${url}$`));
    await expect(page.locator('main h1')).toBeVisible();
    await expect(page.getByRole('link', { name: 'YaysApp home' })).toBeVisible();
  }
});

test('support form sends the same request as before and reports success or failure', async ({ page }) => {
  let body: Record<string, string> | null = null;
  let fail = false;
  await page.route('https://api.v1.indexx.ai/api/v1/inex/basic/emailToAdmin', async (r) => {
    body = r.request().postDataJSON();
    await r.fulfill(fail ? { status: 500, json: { message: 'down' } } : { status: 200, json: { status: 200 } });
  });
  await page.goto('/support');
  await page.locator('#support-name').fill('Sara');
  await page.locator('#support-email').fill('Sara@Example.com');
  await page.locator('#support-message').fill('My points did not arrive.');
  await page.locator('#support-submit').click();
  await expect(page.locator('#support-status')).toHaveText('Your support request was sent. We will reply by email.');
  expect(body).toMatchObject({ name: 'Sara', email: 'sara@example.com', message: 'My points did not arrive.', website: 'YAYSAPP-WEBSITE' });
  expect(body!.subject).toMatch(/^YaysApp support — /);
  fail = true;
  await page.locator('#support-name').fill('Sara');
  await page.locator('#support-email').fill('sara@example.com');
  await page.locator('#support-message').fill('Again');
  await page.locator('#support-submit').click();
  await expect(page.locator('#support-status')).toHaveText('We could not send the form. Please email support@bitcoinyay.com instead.');
});

test('delete account: says how to delete in the app, on the web and without access, and asks for no password', async ({ page }) => {
  await page.goto('/delete-account');
  const main = page.locator('main');
  await expect(main).toContainText('open Me › Profile and account › Delete account');
  await expect(main).toContainText('open Settings › Profile and account › Delete account');
  await expect(main.getByRole('link', { name: 'web.yaysapp.com' })).toHaveAttribute('href', /^https:\/\/web\.yaysapp\.com/);
  await expect(main.getByRole('link', { name: 'privacy@bitcoinyay.com' })).toHaveAttribute('href', /^mailto:privacy@bitcoinyay\.com/);
  await expect(main.locator('input')).toHaveCount(0);
});
