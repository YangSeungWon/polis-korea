// 여론조사 회차 찾기, 출처 열기, 최근 1년과 전체 추이 전환
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from './server.mjs';

const srv = await serve(new URL('../..', import.meta.url).pathname, 8354);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 }, colorScheme: 'dark' });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().url().startsWith(srv.url) ? route.continue() : route.abort());
  const fits = async () => assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth), page.url());

  await page.goto(srv.url + '/polls.html');
  const filters = page.locator('.pe-kinds button');
  await filters.first().waitFor();
  assert.equal(await filters.count(), 3);
  for (const button of await filters.all()) {
    await button.click();
    const id = await button.getAttribute('aria-controls');
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#poll-acc-hub .ar-section:visible').count(), 1);
    assert.ok(await page.locator('#' + id + ' a:visible').count() > 0);
    assert.equal(new URL(page.url()).hash, '#' + id);
    await fits();
  }
  await page.reload();
  await page.click('#poll-acc-local a[href="/polls/9th-local-2026/"]');
  await page.waitForSelector('#poll-viz');
  assert.ok((await page.locator('#poll-viz').boundingBox()).y < 800);
  assert.match(await page.innerText('.pe-rate:first-of-type'), /14곳/);
  await page.click('.pe-jump');
  const sources = page.locator('#poll-sources');
  await sources.locator('summary').first().click();
  await sources.locator('table').first().waitFor();
  await sources.locator('.pe-cites summary').first().click();
  await sources.locator('.pe-cite-list li').first().waitFor();
  await fits();

  await page.goto(srv.url + '/tracker.html');
  await page.waitForSelector('#tk-party svg.tk-body');
  for (const id of ['tk-approval', 'tk-party']) {
    const host = page.locator('#' + id);
    const period = page.locator('.tk-period button[aria-controls="' + id + '"]');
    const meta = page.locator('#' + id + '-meta');
    const before = await meta.innerText();
    const dots = host.locator('.tk-body circle');
    const count = await dots.count();
    assert.ok(count > 0);
    assert.ok(await host.locator('.tk-scroll').evaluate(sc => sc.scrollWidth <= sc.clientWidth));
    await period.last().click();
    assert.ok(await dots.count() > count);
    assert.notEqual(await meta.innerText(), before);
    assert.ok(await host.locator('.tk-scroll').evaluate(sc => sc.scrollLeft > 0));
    await period.first().click();
    assert.equal(await meta.innerText(), before);
    assert.equal(await dots.count(), count);
    await fits();
  }
  await page.setViewportSize({width: 1280, height: 900});
  await page.waitForFunction(() => document.querySelector('#tk-approval svg.tk-body').viewBox.baseVal.width > 600);
  await fits();
  assert.deepEqual(errors, []);
  console.log('선거 종류 전환, 회차별 출처, 1년·전체 기간 전환, 화면 크기 변경 통과');
} finally {
  await browser.close();
  await srv.close();
}
