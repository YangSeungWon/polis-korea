// 모바일 메뉴와 선거 상세. 정적 표·지도는 접어도 키보드와 기존 링크로 열린다.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from './server.mjs';

const srv = await serve(new URL('../..', import.meta.url).pathname, 8350);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 }, colorScheme: 'dark' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => route.request().url().startsWith(srv.url) ? route.continue() : route.abort());
  await page.goto(srv.url + '/archive/21st-pres-2025/');
  const toggle = page.locator('.nav-toggle');
  await toggle.press('Enter');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('href')), '/tracker.html');
  assert.deepEqual(await page.locator('.hdr-link').evaluateAll(links =>
    links.map(a => [a.textContent, a.getAttribute('href')])), [
    ['지지율', '/tracker.html'], ['선거', '/elections.html'], ['인물', '/person/'],
    ['정당', '/parties.html'], ['역사 연표', '/chronology.html'],
  ]);
  await page.keyboard.press('Escape');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.ok(await toggle.evaluate(el => el === document.activeElement));
  await toggle.click();
  await page.click('#ar-title', { position: { x: 4, y: 10 } });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await page.waitForSelector('#ar-data-export');
  assert.ok(await page.locator('main > #ar-data-export').isVisible());
  assert.ok(await page.locator('.ar-summary-cmp').isVisible());
  assert.ok(await page.locator('.ar-summary').isHidden());
  assert.match(await page.innerText('#ar-date'), /조기 대선/);
  assert.doesNotMatch(await page.innerText('#ar-date'), /%/);
  for (const summary of await page.locator('.ar-records > summary').all()) await summary.press('Enter');
  for (const selector of ['.ar-summary a', '#ar-nation-table table', '#ar-region-table table', '#ar-map-figures img']) {
    assert.ok(await page.locator(selector).first().isVisible(), selector);
  }
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await page.goto(srv.url + '/archive/22nd-general-2024/');
  await page.waitForSelector('.ar-pl-note');
  assert.match(await page.innerText('.ar-pl-note'), /국민의미래 비례 18석/);
  assert.deepEqual(errors, []);

  const plain = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 390, height: 840 } });
  await plain.route('**/*', route => route.request().url().startsWith(srv.url) ? route.continue() : route.abort());
  await plain.goto(srv.url + '/archive/21st-pres-2025/');
  assert.ok(await plain.locator('.ar-summary').isVisible());
  assert.ok(await plain.locator('.hdr-nav a[href="/person/"]').isVisible());
  await plain.locator('.ar-records summary').first().click();
  assert.ok(await plain.locator('#ar-nation-table table').isVisible());
  console.log('모바일 메뉴·키보드·상세 표·지도·의석 합산 안내·비JS 결과 확인');
} finally {
  await browser.close();
  await srv.close();
}
