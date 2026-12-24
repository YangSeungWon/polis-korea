// 연표 검색 → 해당 선거 지도 → 지역 선택과 주소 복원
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from './server.mjs';

const srv = await serve(new URL('../..', import.meta.url).pathname, 8353);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 }, colorScheme: 'dark' });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', r => r.request().url().startsWith(srv.url) ? r.continue() : r.abort());
  await page.goto(srv.url + '/chronology.html');
  const query = page.locator('#chrono-query');
  await query.fill('탄핵');
  await page.waitForURL(url => url.searchParams.get('q') === '탄핵');
  await page.reload();
  await page.waitForSelector('#chrono-query');
  assert.equal(await query.inputValue(), '탄핵');
  assert.ok(await page.locator('.chr-row:visible').count());
  await query.fill('없는 검색어');
  assert.equal(await page.locator('.chr-row:visible').count(), 0);
  await page.click('#chrono-reset');
  assert.equal(await query.inputValue(), '');
  await query.fill('1960');
  await page.locator('.chr-link:visible').filter({has:page.locator('.chr-mk.ann')}).click();
  const march = '.lens-chip[href="/archive/4th-pres-1960/"]';
  await page.waitForSelector(march);
  assert.equal(new URL(page.url()).searchParams.get('variant'), '315');
  assert.match(await page.innerText('#election-date'), /1960-03-15/);
  await page.selectOption('#round-select', '[4,null]');
  await page.waitForSelector('.lens-chip[href="/archive/4th-pres-1960-08/"]');
  assert.match(await page.innerText('#election-date'), /1960-08-12/);
  await page.goBack();
  await page.waitForSelector(march);
  assert.match(await page.innerText('#election-date'), /1960-03-15/);
  await page.goto(srv.url + '/history/local/9/governor/');
  const regions = page.locator('#hist-region-select');
  await regions.waitFor();
  assert.doesNotMatch(await page.innerText('#election-date'), /개표 중/);
  assert.ok((await page.locator('#hex').boundingBox()).y < 600);
  assert.equal(await page.locator('#history-records').evaluate(el => el.open), false);
  await regions.selectOption({label:'서울특별시'});
  await page.waitForURL(url => url.searchParams.get('sel') === '서울특별시');
  await page.reload();
  await page.waitForSelector('.result-card');
  assert.equal(await regions.inputValue(), '서울특별시');
  assert.match(await page.innerText('.detail-hdr'), /서울/);
  await page.click('[data-office="기초단체장"]');
  await page.waitForSelector('#history-records', {state:'hidden'});
  assert.equal(await regions.inputValue(), '');
  await regions.selectOption({index:1});
  await page.waitForSelector('.result-card');
  await regions.selectOption('');
  assert.equal(await page.locator('.result-card').count(), 0);
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  for (const path of ['/history/presidential/21/', '/history/national-assembly/22/']) {
    await page.goto(srv.url + path);
    await regions.waitFor();
    const [key] = await regions.selectOption({index: 1});
    await page.waitForSelector('.result-card');
    await page.waitForURL(url => url.searchParams.get('sel') === key);
    assert.equal(key.startsWith('d:'), path.includes('national-assembly'));
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  }
  await page.goto(srv.url + '/archive/4th-pres-1960/');
  await page.click('.ar-nav-detail');
  await page.waitForSelector(march);
  await page.reload();
  await page.waitForSelector(march);
  assert.match(await page.innerText('#election-date'), /1960-03-15/);
  assert.deepEqual(errors, []);
  console.log('연표 검색, 1960년 두 선거 이동, 지도 지역 선택과 복원 통과');
} finally {
  await browser.close();
  await srv.close();
}
