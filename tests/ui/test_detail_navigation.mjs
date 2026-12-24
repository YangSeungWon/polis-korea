// 모바일에서 바로 찾고, 펼치고, 원래의 목록으로 돌아오는 흐름
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from './server.mjs';

const srv = await serve(new URL('../..', import.meta.url).pathname, 8330);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 }, colorScheme: 'dark' });
  await page.route('**/*', r => r.request().url().startsWith(srv.url) ? r.continue() : r.abort());
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(srv.url + '/region/');
  await page.fill('#rg-q', '분당');
  const hit = page.locator('#rg-list .rg-item:visible').first();
  assert.ok((await hit.boundingBox()).y < 800);
  assert.equal(await page.locator('#rg-list .rg-count:visible, #rg-list .rg-past:visible').count(), 0);
  await page.fill('#rg-q', '없는이름');
  assert.match(await page.innerText('#rg-hit'), /없습니다/);
  await page.fill('#rg-q', '');
  assert.equal(await page.locator('#rg-list').evaluate(el => el.open), false);
  await page.click('.rg-map-fold summary');
  await page.waitForSelector('#rg-map.is-ready a');
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await page.fill('#rg-q', '김천');
  await page.locator('#rg-list .rg-item:visible').first().click();
  assert.ok(await page.locator('.pp-scroll').evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.ok(await page.locator('.pp-static tbody td:nth-child(7)').first().isVisible());

  await page.goto(srv.url + '/parties.html');
  const search = page.locator('#lin-query');
  await search.fill('미래 통합당');
  const link = page.locator('#lin-find').getByRole('link', {name: '미래통합당', exact: true});
  assert.equal(decodeURIComponent(await link.getAttribute('href')), '/party/미래통합당/');
  await search.fill('없는이름');
  assert.match(await page.innerText('#lin-find [role=status]'), /없습니다/);
  await search.fill('');
  assert.ok(await page.locator('#s-cr').isVisible());
  assert.equal(await page.locator('#s-etc').count(), 1);
  await page.click('.lin-chart summary');
  await page.waitForSelector('.lin-bar-label');
  assert.ok(await page.locator('.lin-node').evaluateAll(nodes =>
    nodes.every(el => el.querySelector('text')?.textContent === el.getAttribute('aria-label'))));
  assert.ok(await page.locator('.lin-bar-label').evaluateAll(labels =>
    labels.every(el => parseFloat(getComputedStyle(el).fontSize) >= 14)));
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));

  await page.goto(srv.url + '/party/더불어민주당/');
  assert.equal(await page.locator('.pty-runs li:visible').count(), 3);
  await page.click('.pty-older summary');
  const total = Number(await page.locator('.pty-sec:has(.pty-runs) .pty-cnt').innerText());
  assert.equal(await page.locator('.pty-runs li:visible').count(), total);
  await page.goto(srv.url + '/person/이재명-1964-12-22/');
  const years = await page.locator('.pp-yr').allTextContents();
  assert.ok(years.length > 1);
  assert.deepEqual(years, years.slice().sort().reverse());
  assert.deepEqual(errors, []);
  console.log('320px 지역 검색·지도·득표 표, 옛 정당 검색·계보도, 출마 이력 통과');
} finally {
  await browser.close();
  await srv.close();
}
