// Mocked browser QA: never registers a real email. See README for invocation.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const output = process.env.QA_OUTPUT || path.join(root, 'qa-output');
const port = Number(process.env.QA_PORT || 4187);
const origin = `http://127.0.0.1:${port}`;
const mockToken = '11111111-2222-4333-8444-555555555555';
const pressingUrl = `https://making-history-test-pressing.vercel.app/#t=${mockToken}`;
const thankYou = "Thank you! You're on the list. We'll email you when the pre-order goes live.";
const results = [];
let server;
let browser;
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function runCase(viewport, scenario, theme = 'dark', reducedMotion = 'reduce') {
  const context = await browser.newContext({ viewport, reducedMotion });
  const page = await context.newPage();
  const errors = [];
  const expectedHttpErrors = [];
  const calls = [];
  let copied = '';
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    if (['invalid', 'missing404', 'missingCode', 'network', 'serverError'].includes(scenario) &&
        /Failed to load resource/.test(message.text())) expectedHttpErrors.push(message.text());
    else errors.push(message.text());
  });
  // Clipboard is mocked to prove the exact value without relying on OS permission prompts.
  await page.exposeFunction('captureClipboard', value => { copied = value; });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: value => window.captureClipboard(value),
    } });
  });
  await page.route('https://pxdbewtikunsjuwmmzxi.supabase.co/rest/v1/rpc/**', async route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    calls.push(name);
    const reply = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (name === 'vinyl_interest_count') return reply(6);
    assert.equal(route.request().postDataJSON().p_email, 'cody-test-gift@example.invalid');
    if (name === 'register_vinyl_interest') return reply(7);
    assert.equal(name, 'register_vinyl_interest_v2');
    if (scenario === 'invalid') return reply({ message: 'invalid email', code: '22023' }, 400);
    if (scenario === 'missing404') return reply({ message: 'Not found' }, 404);
    if (scenario === 'missingCode') return reply({ message: 'Function missing from cache', code: 'PGRST202' }, 400);
    if (scenario === 'network') return route.abort('failed');
    if (scenario === 'serverError') return reply({ message: 'Temporary failure' }, 500);
    if (scenario === 'malformed') return reply({ total: 7, number: 7, token: 'not-a-token', existing: false });
    return reply({ total: scenario === 'existing' ? 6 : 7, number: 7, token: mockToken, existing: scenario === 'existing' });
  });
  try {
    await page.goto(`${origin}/#vinyl`, { waitUntil: 'networkidle' });
    if (theme === 'light') await page.locator('[data-theme-choice="light"]').click();
    await page.waitForFunction(() => document.querySelector('#interest-count').textContent === '6');
    assert.equal(await page.locator('#pressing-gift').isVisible(), false);
    assert.equal(await page.locator('a[href*="making-history-test-pressing"]').count(), 0);
    assert.match(await page.locator('#form-note').textContent(), /Your email is only used for Making History and vinyl news/);
    if (scenario === 'clientInvalid') {
      await page.locator('#email').fill('not-an-email');
      await page.locator('button[type="submit"]').click();
      assert.equal(await page.locator('#email').evaluate(el => el.validity.valid), false);
    } else {
      await page.locator('#email').fill('cody-test-gift@example.invalid');
      if (scenario === 'honeypot') await page.locator('#interest-website').evaluate(el => { el.value = 'bot'; });
      await page.locator('button[type="submit"]').click();
      if (scenario !== 'honeypot') await page.waitForFunction(() => !document.querySelector('button[type="submit"]').disabled);
    }
    const success = ['new', 'existing', 'copyDenied'].includes(scenario);
    assert.equal(await page.locator('#pressing-gift').isVisible(), success);
    if (success) {
      const message = scenario === 'existing'
        ? "You're already on the list. Here's your test pressing, No. 7, again."
        : 'A little thank-you: your test pressing, No. 7, is ready to play.';
      assert.equal(await page.locator('#pressing-note').textContent(), message);
      assert.equal(await page.locator('#pressing-note').getAttribute('aria-live'), 'polite');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'pressing-gift');
      assert.equal(await page.locator('#pressing-play').getAttribute('href'), pressingUrl);
      assert.equal(await page.locator('#pressing-play').getAttribute('target'), '_blank');
      assert.equal(await page.locator('#pressing-play').getAttribute('rel'), 'noopener');
      await page.waitForFunction(expected => document.querySelector('#interest-count').textContent === expected, scenario === 'existing' ? '6' : '7');
      if (reducedMotion === 'reduce') assert.equal(await page.locator('.confetti-canvas').count(), 0);
      else {
        assert.equal(await page.locator('.confetti-canvas').count(), 1);
        await page.waitForFunction(() => !document.querySelector('.confetti-canvas'));
      }
      if (theme === 'light') {
        assert.equal(await page.locator('#pressing-copy').evaluate(el => getComputedStyle(el).color), 'rgb(21, 18, 13)');
      }
      if (scenario === 'copyDenied') await page.evaluate(() => {
        navigator.clipboard.writeText = () => Promise.reject(new Error('Not allowed'));
      });
      await page.locator('#pressing-copy').click();
      await page.waitForFunction(() => document.querySelector('#pressing-copy-note').textContent !== '');
      if (scenario === 'copyDenied') assert.match(await page.locator('#pressing-copy-note').textContent(), /Couldn't copy automatically/);
      else {
        assert.equal(copied, pressingUrl);
        assert.equal(await page.locator('#pressing-copy-note').textContent(), 'Your test pressing link is copied.');
      }
      if (scenario === 'new' && reducedMotion === 'reduce') {
        await page.locator('#pressing-gift').focus();
        await page.screenshot({ path: path.join(output, 'screenshots', `gift-${viewport.width}-${theme}.png`) });
      }
    } else if (scenario === 'invalid') {
      assert.match(await page.locator('#form-note').textContent(), /doesn't look quite right/);
    } else if (['network', 'serverError'].includes(scenario)) {
      assert.match(await page.locator('#form-note').textContent(), /Sorry, that didn't go through/);
    } else if (['missing404', 'missingCode', 'malformed'].includes(scenario)) {
      assert.equal(await page.locator('#form-note').textContent(), thankYou);
      await page.waitForFunction(() => document.querySelector('#interest-count').textContent === '7');
    }
    assert.equal(calls.filter(name => name === 'register_vinyl_interest').length, ['missing404', 'missingCode'].includes(scenario) ? 1 : 0);
    assert.equal(calls.filter(name => name === 'register_vinyl_interest_v2').length, ['honeypot', 'clientInvalid'].includes(scenario) ? 0 : 1);
    assert.equal(await page.locator('#email').inputValue(), success || ['missing404', 'missingCode', 'malformed'].includes(scenario) ? '' : scenario === 'clientInvalid' ? 'not-an-email' : 'cody-test-gift@example.invalid');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'No horizontal overflow');
    assert.equal(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }).includes('11111111')), false, 'Token never stored');
    assert.equal((await context.cookies()).length, 0);
    assert.deepEqual(errors, [], 'No unexpected browser errors');
    results.push({ viewport, scenario, theme, reducedMotion, status: 'PASS', unexpectedConsoleErrors: 0, expectedHttpErrors: expectedHttpErrors.length });
    console.log(`PASS ${viewport.width} ${scenario} ${theme} ${reducedMotion}`);
  } finally {
    await context.close();
  }
}

(async () => {
  await fs.mkdir(path.join(output, 'screenshots'), { recursive: true });
  server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', root], { stdio: 'ignore' });
  for (let attempt = 0; attempt < 30; attempt++) {
    try { if ((await fetch(origin)).ok) break; } catch {}
    await delay(100);
  }
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    for (const scenario of ['new', 'existing', 'invalid', 'clientInvalid', 'honeypot', 'missing404', 'missingCode', 'network', 'serverError', 'malformed', 'copyDenied']) {
      await runCase(viewport, scenario);
    }
    await runCase(viewport, 'new', 'light');
  }
  await runCase({ width: 390, height: 844 }, 'new', 'dark', 'no-preference');
  await fs.writeFile(path.join(output, 'frontend-test-results.json'), JSON.stringify({ status: 'PASS', cases: results }, null, 2) + '\n');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await browser?.close();
  server?.kill('SIGTERM');
});
