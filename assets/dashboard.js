// dashboard.js — 랜딩 대시보드. 3패널(광역단체장·기초단체장·재보궐) 레벨2 맛보기.
// 색칠 hex + 정당색 범례 + 한 줄 요약. 호버/드릴 없음 — "자세히 →" 풀뷰로.
// 시간 phase 따라 데이터 source 자동 전환 (폴 ↔ 잠정 결과 ↔ 확정 결과).

const ELECTION = new Date('2026-06-03T00:00:00+09:00');
const BLACKOUT_START = new Date('2026-05-28T00:00:00+09:00');
const BLACKOUT_END = new Date('2026-06-03T18:00:00+09:00');
const NS = 'http://www.w3.org/2000/svg';
const $ = (s) => document.querySelector(s);

const seenParties = new Set();

// === Phase 판단 — D-day 기준 offset 일수 ===
function getPhase() {
  const days = Math.floor((Date.now() - ELECTION.getTime()) / 86_400_000);
  if (days < -180) return 'PRE';        // 6개월+ 전
  if (days < -7) return 'CAMPAIGN';     // 6개월 ~ D-8
  if (days < 0) return 'BLACKOUT';      // D-7 ~ D-1 공표금지
  if (days === 0) return 'ELECTION';    // 선거 당일
  if (days <= 7) return 'POST';         // D+1 ~ D+7
  if (days <= 180) return 'RECENT';     // D+8 ~ D+180
  return 'ARCHIVED';                    // D+180+ (다음 회차 ELECTION으로 갈아끼울 때까지 결과 유지)
}

const PHASE_META = {
  PRE:       { title: '활성 · 9회 지선 · 1년 이전', subtitle: '여론조사 본격 수집 전', source: null },
  CAMPAIGN:  { title: '활성 · 9회 지선 + 재·보궐', subtitle: '16개 시·도 · 마지막 조사 1위', source: 'polls' },
  BLACKOUT:  { title: '활성 · 9회 지선 · 공표금지 중', subtitle: '5/27 이전 등록 조사만 표시', source: 'polls' },
  ELECTION:  { title: '9회 지선 · 개표 중', subtitle: '16개 시·도 · 잠정 1위', source: 'results' },
  POST:      { title: '제9회 지방선거 결과', subtitle: '16개 시·도', source: 'results', dateNote: true },
  RECENT:    { title: '제9회 지방선거 결과', subtitle: '16개 시·도', source: 'results' },
  // D+180에 '다음 회차 준비 중'으로 홈을 비우던 placeholder는 2026-11-30에 터졌다 —
  // 다음 회차 데이터가 없는데 지난 결과를 치우면 홈이 빈 판이 된다. 결과를 유지한다.
  ARCHIVED:  { title: '제9회 지방선거 결과', subtitle: '16개 시·도', source: 'results' },
};

async function init() {
  const phase = getPhase();
  const meta = PHASE_META[phase];

  // countdown 라벨
  const days = Math.floor((Date.now() - ELECTION.getTime()) / 86_400_000);
  const cd = $('#countdown');
  // D+8부터는 카운트다운 내림 (개표 직후 일주일만 '선거 후 N일' — nav urgent와 동일 규칙)
  if (cd) {
    const txt = days < 0 ? `지선 D${days}`
      : days === 0 ? '선거 당일'
      : days <= 7 ? `선거 후 ${days}일`
      : '';
    cd.textContent = txt;
    cd.hidden = !txt;   // 빈 문자열이면 박스(테두리·패딩)째 숨김 — 빈 칸 잔존 방지
  }

  // 섹션 title 갱신
  const titleEl = $('#dash-phase-title');
  if (titleEl) titleEl.textContent = meta.title;

  // PRE는 데이터 fetch X — 대신 안내 표시
  if (!meta.source) {
    renderEmpty(meta);
    $('#dash-loading')?.setAttribute('hidden', '');
    return;
  }

  // 접힌 지도는 첫 열기 전까지 결과와 여론조사 자료를 내려받지 않는다.
  const panel = titleEl?.closest('details');
  if (panel && !panel.open) {
    await new Promise(resolve => {
      function whenOpen() {
        if (!panel.open) return;
        panel.removeEventListener('toggle', whenOpen);
        resolve();
      }
      panel.addEventListener('toggle', whenOpen);
    });
  }
  const loading = document.createElement('p');
  loading.setAttribute('role', 'status');
  loading.textContent = '선거 지도를 불러오는 중…';
  panel?.querySelector('.dash-grid')?.before(loading);
  let polls = [], sgHex = [], boe = null, results = null, byResults = null;
  try {
    const [sg, by, agg] = await Promise.all([
      getJson('data/geo/sigungu_hex.json', []),
      getJson('data/polls/byelection.json'),
      getJson('data/polls/aggregated_candidates.json'),
    ]);
    sgHex = sg; boe = by;
    polls = (agg?.polls || []).filter((p) => !p.is_self_poll);
    if (phase === 'BLACKOUT') {
      polls = polls.filter((p) => p.period_end && p.period_end < '2026-05-28');
    }
    if (meta.source === 'results') {
      const [main, byR] = await Promise.all([
        getJson('data/results/9th-local-2026.json'),
        getJson('data/results/9th-byelection-2026.json'),
      ]);
      // _meta.chunked → 기초단체장(tc=4) race는 .sigungu.json chunk에 있어 lazy fetch 후 합치기
      if (main) {
        results = main;
        if (main._meta?.chunked) {
          const sigungu = await getJson('data/results/9th-local-2026.sigungu.json');
          if (sigungu?.races) results.races = (results.races || []).concat(sigungu.races);
        }
      }
      byResults = byR;
    }
  } catch (e) { /* graceful */ }

  // sub-line
  const govSub = document.querySelector('[data-slot-sub="governor"]');
  // 결과 단계에선 판이 곧 1위 정당이라 부제에 되풀이하지 않는다.
  if (govSub) govSub.textContent = meta.source === 'results' ? '16개 시·도' : '16개 시·도 · 마지막 조사 1위';
  const mayorSub = document.querySelector('[data-slot-sub="mayor"]');
  // #dash-mayor-note는 renderMayor가 실제 곳 수로 채운다 — textContent로 덮으면 span이 사라진다.
  if (mayorSub) mayorSub.innerHTML = '<span id="dash-mayor-note">시군구 단위</span>'
    + (meta.source === 'results' ? '' : ' · 마지막 조사 1위');
  const boeSub = document.querySelector('[data-slot-sub="byelection"]');
  if (boeSub) boeSub.textContent = meta.source === 'results' ? '14개 선거구' : '7개 선거구 · 마지막 조사 1위';

  loading.remove();
  renderGovernor(polls, results);
  renderMayor(polls, sgHex, results);
  renderByelectionPanel(boe, byResults);
  renderLegend();
  $('#dash-loading')?.setAttribute('hidden', '');
  showDataFailBanner();
}

function renderEmpty(meta) {
  // PRE — section 전체 텅 빈 안내
  const subEl = document.querySelectorAll('.dash-panel .dash-sub');
  subEl.forEach((e) => { e.textContent = meta.subtitle; });
  // hex svg 비우기
  for (const id of ['#dash-governor', '#dash-mayor']) {
    const svg = $(id); if (svg) svg.innerHTML = '';
  }
  const wrap = $('#dash-boe-list'); if (wrap) wrap.innerHTML = '';
}

function drawHexPanel(svg, cells, r, drawBorders) {
  svg.innerHTML = '';
  const cs = cells.map((c) => c.c), rs = cells.map((c) => c.r);
  const minC = Math.min(...cs), maxC = Math.max(...cs), minR = Math.min(...rs), maxR = Math.max(...rs);
  const colW = r * Math.sqrt(3), rowH = r * 1.5;
  const offX = -minC * colW + colW / 2 + 2, offY = -minR * rowH + rowH + 2;
  svg.setAttribute('viewBox', `0 0 ${Math.ceil((maxC - minC + 2) * colW)} ${Math.ceil((maxR - minR + 2) * rowH)}`);
  const cellAt = new Map();
  for (const c of cells) cellAt.set(`${c.c},${c.r}`, c);
  for (const cell of cells) {
    const [cx, cy] = hexCenter(cell.c, cell.r, colW, rowH, offX, offY);
    const poly = document.createElementNS(NS, 'polygon');
    poly.setAttribute('points', hexPoints(cx, cy, r - 0.5));
    poly.setAttribute('fill', cell.fill);
    poly.setAttribute('stroke', '#fff');
    poly.setAttribute('stroke-width', '0.6');
    if (cell.title) {
      const tt = document.createElementNS(NS, 'title');
      tt.textContent = cell.title;
      poly.appendChild(tt);
    }
    svg.appendChild(poly);
    if (cell.label) {
      const t = document.createElementNS(NS, 'text');
      t.setAttribute('x', cx); t.setAttribute('y', cy + r * 0.18);
      t.setAttribute('text-anchor', 'middle');
      t.setAttribute('font-size', (r * 0.5).toFixed(1));
      t.setAttribute('font-weight', '700');
      t.setAttribute('fill', cell.dark ? '#fff' : '#4d5570');
      t.setAttribute('pointer-events', 'none');
      t.textContent = cell.label;
      svg.appendChild(t);
    }
  }
  if (drawBorders) drawHexBorders(svg, cells, cellAt, colW, rowH, offX, offY, r, '1.2', true);
}

// 광역단체장 — 17 시도 hex (라벨 포함). 폴 vs 결과 source 자동 전환.
function renderGovernor(polls, results) {
  const svg = $('#dash-governor');
  if (svg) svg.dataset.mapHost = 'dashgov';
  if (!svg) return;
  // source: results 우선 (결과 데이터 있으면), 아니면 폴
  const useResults = !!results;
  let bySido = {};  // sido → { party, pct }
  if (useResults) {
    const sidoRaces = (results.races || []).filter((r) => r.scope === 'sido' && r.sg_typecode === '3');
    for (const r of sidoRaces) {
      const top = (r.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0))[0];
      if (top) bySido[canonSido(r.sido)] = { party: top.party, pct: top.pct };
    }
  } else {
    const gw = polls.filter((p) => p.office_level === '광역단체장' && !p.sigungu);
    const sidoPolls = {};
    for (const p of gw) (sidoPolls[canonSido(p.sido)] = sidoPolls[canonSido(p.sido)] || []).push(p);
    for (const [s, ps] of Object.entries(sidoPolls)) {
      const top = summarizeLatest(ps);
      if (top) bySido[s] = top;
    }
  }
  // 메인은 현 회차(9회·2026) — 광주·전남은 '전남광주' 한 셀(통합 광역단체장 1선거).
  const layout = honamMergedLayout(SIDO_HEX_LAYOUT);
  // 데이터 sido명 변형(전남광주특별시/통합특별시) 모두 '전남광주특별시' 셀로 수렴.
  if (!bySido['전남광주특별시'] && bySido['전남광주통합특별시']) bySido['전남광주특별시'] = bySido['전남광주통합특별시'];
  const seen = new Set();
  const cells = [];
  for (const [sido, pos] of Object.entries(layout)) {
    const key = `${pos.col},${pos.row}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const top = bySido[canonSido(sido)];
    if (top) seenParties.add(top.party);
    cells.push({
      c: pos.col, r: pos.row,
      fill: top ? partyColor(top.party) : 'var(--bg3, #e6e9ef)',
      label: pos.label, dark: !!top,
      title: top
        ? `${pos.label} · ${top.party} ${typeof top.pct === 'number' ? top.pct.toFixed(1) : top.pct}%`
        : `${pos.label} · 데이터 없음`,
    });
  }
  drawHexPanel(svg, cells, 26, false);
}

// 기초단체장 — 250 시군구 hex
function renderMayor(polls, sgHex, results) {
  const svg = $('#dash-mayor');
  if (svg) svg.dataset.mapHost = 'dashmayor';
  if (!svg || !sgHex.length) return;
  const useResults = !!results;
  let byKey = {};  // 'sido|name' → { party, pct }
  // 통합 시도 → 옛 시도로 split (hex 데이터는 옛 광주광역시·전라남도 분리 유지).
  // results의 sido='전남광주특별시'면 sigungu가 광주 자치구(5개)면 광주광역시, 아니면 전라남도.
  const GWANGJU_DISTRICTS = new Set(['동구', '서구', '남구', '북구', '광산구']);
  const splitMergedSido = (sido, sigungu) => {
    if (sido === '전남광주특별시') {
      return GWANGJU_DISTRICTS.has(sigungu) ? '광주광역시' : '전라남도';
    }
    return sido;
  };
  if (useResults) {
    const sigunguRaces = (results.races || []).filter((r) => r.scope === 'sigungu' && r.sg_typecode === '4');
    for (const r of sigunguRaces) {
      const top = (r.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0))[0];
      if (!top) continue;
      const lookupSido = splitMergedSido(r.sido, r.sigungu);
      byKey[`${canonSido(lookupSido)}|${r.sigungu}`] = { party: top.party, pct: top.pct };
    }
    // 단층 자치단체(세종·제주) — 기초장 race 없음, 광역장(tc=3) 결과를 hex에 fallback.
    // hex name 매칭: 세종 → '세종시', 제주 → '제주시'/'서귀포시'(둘 다 광역결과로).
    const SINGLE_TIER = {
      '세종특별자치시': ['세종시'],
      '제주특별자치도': ['제주시', '서귀포시'],
    };
    for (const r of (results.races || [])) {
      if (r.scope !== 'sido' || r.sg_typecode !== '3') continue;
      const names = SINGLE_TIER[canonSido(r.sido)];
      if (!names) continue;
      const top = (r.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0))[0];
      if (!top) continue;
      for (const n of names) {
        byKey[`${canonSido(r.sido)}|${n}`] = { party: top.party, pct: top.pct };
      }
    }
  } else {
    const gc = polls.filter((p) => p.office_level === '기초단체장' && p.sigungu);
    const kPolls = {};
    for (const p of gc) {
      const k = `${canonSido(p.sido)}|${p.sigungu}`;
      (kPolls[k] = kPolls[k] || []).push(p);
    }
    for (const [k, ps] of Object.entries(kPolls)) {
      const top = summarizeLatest(ps);
      if (top) byKey[k] = top;
    }
  }
  let covered = 0;
  const cells = sgHex.map((h) => {
    const top = byKey[`${canonSido(h.sido)}|${h.name}`];
    if (top) { seenParties.add(top.party); covered++; }
    return {
      c: h.c, r: h.r, sido: h.sido,
      fill: top ? partyColor(top.party) : 'var(--bg3, #e6e9ef)',
      title: top
        ? `${h.name} · ${top.party} ${typeof top.pct === 'number' ? top.pct.toFixed(1) : top.pct}%`
        : `${h.name} · 데이터 없음`,
    };
  });
  drawHexPanel(svg, cells, 8.5, true);
  const note = $('#dash-mayor-note');
  if (note) note.textContent = useResults ? `시군구 ${covered}곳` : `시군구 ${covered}곳 조사`;
}

// 재보궐 — 폴 vs 결과 자동 전환
function renderByelectionPanel(boe, byResults) {
  const wrap = $('#dash-boe-list');
  if (!wrap) return;
  const useResults = !!byResults;
  let items = [];
  if (useResults) {
    const districts = (byResults.races || []).filter((r) => r.scope === 'district' && r.sg_typecode === '2');
    items = districts.map((r) => {
      const top = (r.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0))[0];
      return { name: `${r.sido} ${r.district || ''}`, party: top?.party, label: top ? `${top.name} ${top.pct?.toFixed(1)}%` : '—' };
    });
  } else if (boe?.districts?.length) {
    items = boe.districts.map((d) => {
      const latest = d.polls?.[0];
      const top = latest?.candidates?.length
        ? latest.candidates.reduce((a, b) => (a.pct >= b.pct ? a : b)) : null;
      return { name: d.district, party: top?.party, label: top ? `${top.name} ${top.pct}%` : '—' };
    });
  }
  if (!items.length) {
    wrap.innerHTML = `<div class="dash-empty">${emptyText('데이터 없음')}</div>`;
    return;
  }
  wrap.innerHTML = items.map((d) => {
    if (d.party) seenParties.add(d.party);
    const color = d.party ? partyColor(d.party) : '#888';
    return `<div class="dash-boe-item">
      <span class="dash-dot" style="background:${color}"></span>
      <span class="dash-boe-name">${d.name}</span>
      <span class="dash-boe-top" style="color:${(typeof _textLegible==='function')?_textLegible(color):color}">${d.label}</span>
    </div>`;
  }).join('');
}

function renderLegend() {
  const wrap = $('#dash-legend');
  if (!wrap) return;
  const ORDER = ['더불어민주당', '국민의힘', '조국혁신당', '개혁신당', '진보당', '무소속'];
  const CANON = { 민주당: '더불어민주당', 국힘: '국민의힘' };
  const parties = [...new Set([...seenParties].map((p) => CANON[p] || p || '무소속'))]
    .sort((a, b) => {
      const ia = ORDER.indexOf(a), ib = ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
  wrap.innerHTML = parties.map((p) =>
    `<span class="dash-leg-item"><span class="dash-dot" style="background:${partyColor(p)}"></span>${p}</span>`
  ).join('') + '<span class="dash-leg-item"><span class="dash-dot" style="background:var(--bg3,#e6e9ef)"></span>데이터 없음</span>';
}

init();

// 역대 섹션 '선거 고르기' — 3레인 타임라인(아카이브 있는 전 대선/총선/지선 → 종합 결과).
//   같은 선거의 여론조사 vs 실제·역대 흐름은 아카이브 안 렌즈 바로 전환.
(function () {
  const host = document.getElementById('dash-election-dir');
  if (!host || !window.ElectionTimeline) { if (host) host.remove(); return; }
  getJson('data/archive_index.json', []).then((list) => {
    if (!Array.isArray(list) || !list.length) { host.remove(); showDataFailBanner(); return; }
    window.ElectionTimeline.render(host, list, {
      hrefFn: (e) => `/archive/${e.slug}/`,
      ariaFn: (e) => `${e.name} 종합 결과${e.party ? ' · ' + e.party : ''}`,
      // 노드 = 중립 단색, 최신 회차만 레인색으로 강조(정당색 rainbow는 과함). 정당은 hover 툴팁에만.
      nodeColorFn: (e, lane, isCur) => (isCur ? lane : 'var(--ink-soft, #5a6378)'),
    });
  }).catch(() => host.remove());
})();
