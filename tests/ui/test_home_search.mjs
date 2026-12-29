// 홈에서 검색해 축약된 목록을 펼치고, 정확한 회차·인물 기록으로 이동한다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { serve } from './server.mjs';

const root = new URL('../..', import.meta.url).pathname;
const catalog = JSON.parse(fs.readFileSync(root + 'data/search_elections.json', 'utf8'));
const archives = fs.readdirSync(root + 'archive').filter(slug => fs.existsSync(root + 'archive/' + slug + '/index.html'));
assert.deepEqual(catalog.map(e => e.slug).sort(), archives.sort());
const srv = await serve(root, 8355);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({viewport: {width: 320, height: 800}, colorScheme: 'dark'});
  page.setDefaultTimeout(8000);
  await page.route('**/*', r => r.request().url().startsWith(srv.url) ? r.continue() : r.abort());
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let loads = 0;
  page.on('request', request => {
    if (request.url().endsWith('/data/results/9th-local-2026.json')) loads++;
  });
  await page.goto(srv.url + '/');
  await page.waitForSelector('#dash-election-dir a', {state: 'attached'});
  assert.equal(loads, 0);
  const mapToggle = page.locator('summary:has(#dash-phase-title)');
  await mapToggle.click();
  await page.waitForSelector('#dash-governor polygon');
  assert.equal(loads, 1);
  await mapToggle.click();
  await mapToggle.click();
  await page.waitForSelector('#dash-mayor polygon');
  assert.equal(loads, 1);
  await mapToggle.click();
  assert.equal(await page.locator('.home-recent .ar-list-row').count(), 3);
  const urls = await page.locator('.home-links a, .cap-row').evaluateAll(links => links.map(a => a.href));
  assert.equal(urls.length, new Set(urls).size);
  await page.fill('.home-search input', '서울');
  await page.press('.home-search input', 'Enter');
  const direct = page.locator('#direct-results');
  const regions = direct.locator('a[href^="/region/"]:visible');
  await regions.first().waitFor();
  assert.equal(await regions.count(), 3);
  await direct.locator('.result-more summary').press('Enter');
  assert.equal(await regions.count(), 26);
  await regions.last().click();
  assert.match(page.url(), /\/region\//);
  await page.goBack();
  const query = async value => {
    await page.fill('#q', value);
    await page.press('#q', 'Enter');
    await page.waitForURL(url => url.searchParams.get('q') === value);
    await page.waitForFunction(() => !document.querySelector('#meta').textContent.includes('불러오는 중'));
  };
  await query('1대 대선');
  assert.equal(await direct.locator('a').count(), 1);
  assert.equal(await direct.locator('a').getAttribute('href'), '/archive/1st-pres-1948/');
  await query('4대 대선');
  assert.equal(await direct.locator('a').count(), 2);
  await query('재·보궐');
  assert.equal(await direct.locator('a').count(), catalog.filter(e => e.type === 'byelection').length);
  await query('2026 재보궐');
  assert.equal(await direct.locator('a').getAttribute('href'), '/archive/9th-byelection-2026/');
  await query('이재명');
  assert.ok(await page.locator('.s-group').count() >= 2);
  const fold = page.locator('.s-history').first();
  await fold.locator('summary').click();
  assert.ok(await fold.locator('.s-sub:visible').count() > 1);
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));

  // 인물 색인을 못 받아도 지역 결과는 읽을 수 있어야 한다.
  await page.route('**/assets/search-index.json', route => route.abort());
  await page.goto(srv.url + '/search.html?q=서울');
  await regions.first().waitFor();
  assert.match(await page.innerText('#meta'), /인물 자료를 불러오지 못했습니다/);
  assert.deepEqual(errors, []);
  console.log('홈 검색, 전체 지역 펼치기, 회차 구분, 재보궐, 동명이인, 부분 로드 실패 통과');
} finally {
  await browser.close();
  await srv.close();
}
