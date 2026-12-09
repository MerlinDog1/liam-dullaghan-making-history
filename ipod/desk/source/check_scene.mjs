// Required visual/network checks. Authoring only; no dependencies ship to the site.
import {mkdir, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const output = process.argv[2] || 'test-output/desk';
const url = process.argv[3] || 'http://127.0.0.1:4186/ipod/desk/preview.html';
await mkdir(output, {recursive: true});
const browser = await chromium.launch({executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage']});
const results = [];
const failures = [];
try {
  for (const [width, height, phone] of [[1280,800,false], [1440,900,false], [1920,1080,false], [2560,1440,false], [1024,768,false], [3440,1440,false], [390,844,true]]) {
    const context = await browser.newContext({viewport: {width, height}, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone});
    const page = await context.newPage();
    const errors = [];
    const requests = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', r => requests.push({url: new URL(r.url()).pathname, status: r.status(), bytes: Number(r.headers()['content-length'] || 0)}));
    await page.goto(url, {waitUntil: 'networkidle'});
    if (!phone) await page.waitForFunction(() => document.documentElement.classList.contains('desk-active') && [...document.images].every(i => i.complete && i.naturalWidth > 0));
    await page.evaluate(() => Promise.all([...document.images].map(i => i.decode())));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const details = await page.evaluate(() => {
      const r = document.querySelector('.ipod').getBoundingClientRect();
      const scene = document.querySelector('.desk-scene');
      return {
        active: document.documentElement.classList.contains('desk-active'),
        sceneChildren: scene.childElementCount,
        sceneDisplay: getComputedStyle(scene).display,
        device: {x: r.x, y: r.y, width: r.width, height: r.height},
        deviceWidth: document.querySelector('.ipod').offsetWidth,
        deviceHeight: document.querySelector('.ipod').offsetHeight,
        overflow: document.documentElement.scrollWidth > innerWidth,
        selectedBase: document.querySelector('.desk-base img')?.currentSrc,
      };
    });
    const name = phone ? 'phone-390x844' : `desktop-${width}x${height}`;
    await page.screenshot({path: `${output}/${name}.png`, fullPage: false});
    const deskRequests = requests.filter(r => /\/desk\/(?:images\/|desk\.(css|js))/.test(r.url));
    const sceneBytes = deskRequests.reduce((sum, r) => sum + r.bytes, 0);
    if (errors.length || requests.some(r => r.status >= 400)) failures.push(`${name}: browser or network error`);
    if (details.overflow) failures.push(`${name}: horizontal overflow`);
    if (phone && (details.active || details.sceneChildren || deskRequests.length)) failures.push(`${name}: mobile desk download/render`);
    if (!phone && (details.device.x < 0 || details.device.y < 0 || details.device.x + details.device.width > width || details.device.y + details.device.height > height)) failures.push(`${name}: device outside viewport`);
    if (width === 1920 && sceneBytes > 1500000) failures.push(`${name}: scene exceeds 1.5 MB`);
    results.push({name, ...details, sceneBytes, errors, requests});
    await context.close();
  }
  const page = await browser.newPage({viewport: {width: 1440, height: 900}});
  await page.goto(url, {waitUntil: 'networkidle'});
  await page.waitForSelector('.desk-world');
  await page.setViewportSize({width: 390, height: 844});
  await page.waitForFunction(() => !document.documentElement.classList.contains('desk-active') && !document.querySelector('.desk-scene').childElementCount);
  await page.setViewportSize({width: 1920, height: 1080});
  await page.waitForFunction(() => document.querySelectorAll('.desk-world').length === 1);
  results.push({name: 'desktop-mobile-desktop-resize', passed: true});
  await page.close();
} finally {
  await browser.close();
}
await writeFile(`${output}/browser-checks.json`, JSON.stringify({url, results, failures}, null, 2) + '\n');
console.log(JSON.stringify({results: results.map(({name, sceneBytes, active, selectedBase, passed}) => ({name, sceneBytes, active, selectedBase, passed})), failures}, null, 2));
if (failures.length) process.exitCode = 1;
