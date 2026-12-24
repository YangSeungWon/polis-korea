// history.js entry — 회차 chrome · renderAll · detail pane · init.
// 마지막에 로드: state·routing·data·render-* 모두 정의된 후 init() 호출.

function renderHistoryLegend() {
  // detail-pane 안에 있었다가 회차/종류 전환 시 함께 지워질 수 있어 — 없으면 재생성.
  let el = $('#history-legend');
  if (!el) {
    const viz = document.querySelector('.viz');
    if (!viz) return;
    el = document.createElement('div');
    el.id = 'history-legend';
    el.className = 'hist-legend';
    el.hidden = true;
    viz.appendChild(el);
  }
  const type = state.type;
  // 총선은 기본 범례 없음. 단 옛총선 geo에 보로노이 추정 경계(점선)가 있으면 그 설명만 표시.
  if (type === 'national_assembly') {
    const feats = state.geoCache?.[state.n]?.features || [];
    const hasApprox = state.effDisplay === 'geo' && feats.some((f) => f.properties?.approx);
    if (hasApprox) {
      // .viz는 display:flex(가로)라 그 안에 두면 지도·detail 사이 칸으로 끼어 어색.
      // .viz 바로 아래(전체폭 행)로 빼서 '지도 아래 범례'로.
      const viz = document.querySelector('.viz');
      if (viz) viz.insertAdjacentElement('afterend', el);
      el.hidden = false;
      el.innerHTML = '<span class="leg-item"><span class="leg-dash"></span>점선은 추정한 경계입니다(갑·을 등으로 나뉜 선거구)</span>';
    } else {
      el.hidden = true; el.innerHTML = '';
    }
    return;
  }
  // 대선은 detail-pane(우측 그래프) 아래로 이동, 지선은 지도 위 전체 폭
  const detailPane = $('#detail-pane');
  const vizParent = detailPane?.parentElement;
  if (type === 'presidential' && detailPane && el.parentElement !== detailPane) {
    detailPane.appendChild(el);
  } else if (type !== 'presidential' && vizParent) {
    vizParent.before(el);
  }
  const parties = new Set();
  if (type === 'presidential') {
    // 시군구별 1위 정당
    for (const r of (state.results?.sigungu || [])) {
      const w = (r.candidates || [])[0];
      if (w?.party) parties.add(w.party);
    }
  } else if (type === 'local') {
    // 광역단체장은 sido, 기초단체장은 sigungu
    const list = activeOfficeData()?.sigungu || [];
    for (const r of list) {
      const w = (r.candidates || [])[0];
      if (w?.party) parties.add(w.party);
    }
  }
  if (!parties.size) {
    el.hidden = true; el.innerHTML = ''; return;
  }
  // 등장 순 정렬 (가나다순)
  const sorted = [...parties].sort((a, b) => a.localeCompare(b, 'ko'));
  el.hidden = false;
  el.innerHTML = sorted.map((p) =>
    `<span class="leg-item"><span class="leg-dot" style="background:${partyColor(p)}"></span>${p}</span>`
  ).join('') + '<span class="leg-item"><span class="leg-dot" style="background:#9aa3b3"></span>데이터 없음</span>';
}

// 간선 대선 — 지도 대신 선거 방식·선거인 득표 정보 카드.
function renderIndirectCard(el, nat) {
  const cands = (nat?.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0));
  const total = cands.reduce((s, c) => s + (c.votes || 0), 0);
  const rows = cands.slice(0, 12).map((c) => {
    const pct = total ? (c.votes / total * 100) : 0;
    const col = (typeof partyColor === 'function') ? partyColor(c.party, el.date) : '#999';
    return `<div class="ind-row">
      <span class="ind-name">${c.name}${c.party && c.party !== '무소속' ? ` <small>${c.party}</small>` : ''}</span>
      <span class="ind-bar"><span style="width:${pct.toFixed(1)}%;background:${col}"></span></span>
      <span class="ind-pct">${(c.votes || 0).toLocaleString()}<small> (${pct.toFixed(1)}%)</small></span>
    </div>`;
  }).join('');
  const kind = el.indirect_kind || '간접선거';
  const elec = total ? `선거인 ${total.toLocaleString()}명` : '';
  return `<div class="indirect-card">
    <div class="ind-badge">${kind === '간접선거' ? kind : `간접선거 (${kind})`}</div>
    <h3>${el.n}대 대통령선거 <span class="ind-date">${el.date || ''}</span></h3>
    <p class="ind-note">국민 직접투표가 아니라 <b>${kind}</b>가 대통령을 선출했습니다.
      지역별(시·도/시·군·구) 개표가 없습니다. ${elec}</p>
    <div class="ind-winner">당선 <b>${el.winner || ''}</b>${el.winner_party ? ` <small>${el.winner_party}</small>` : ''}</div>
    <div class="ind-rows">${rows}</div>
  </div>`;
}

// 옛 총선 — 지도 대신 지역구 당선 정당별 의석 카드.
function renderSeatsCard(el, district) {
  const seats = new Map();
  for (const d of district || []) {
    const wins = (d.winners && d.winners.length) ? d.winners : (d.winner_party ? [{ party: d.winner_party }] : []);
    for (const w of wins) if (w.party) seats.set(w.party, (seats.get(w.party) || 0) + 1);
  }
  const parties = [...seats.entries()].sort((a, b) => b[1] - a[1]);
  const total = parties.reduce((s, p) => s + p[1], 0);
  const rows = parties.slice(0, 14).map(([p, n]) => {
    const pct = total ? (n / total * 100) : 0;
    const col = (typeof partyColor === 'function') ? partyColor(p, el.date) : '#999';
    return `<div class="ind-row">
      <span class="ind-name">${p}</span>
      <span class="ind-bar"><span style="width:${pct.toFixed(1)}%;background:${col}"></span></span>
      <span class="ind-pct">${n}석<small> (${pct.toFixed(1)}%)</small></span>
    </div>`;
  }).join('');
  return `<div class="indirect-card">
    <div class="ind-badge" style="background:#2d6e7e">지역구 지도가 없는 옛 총선</div>
    <h3>${el.n}대 국회의원선거 <span class="ind-date">${el.date || ''}</span></h3>
    <p class="ind-note">옛 회차라 선거구 경계 지도가 없습니다. 지역구 당선 <b>정당별 의석</b> (총 ${total}석):</p>
    <div class="ind-rows">${rows}</div>
    ${el.note ? `<p class="ind-extra">📌 ${el.note}</p>` : ''}
  </div>`;
}

// 현재 단위에 맞는 hex 렌더 + detail
// 직접 방문한 회차의 정적 자료는 보존하되 다른 회차를 볼 때 섞이지 않게 한다.
function syncHistoryPage(election) {
  if (!election) return;
  const initial = window.__INITIAL_STATE__;
  const same = initial && initial.type === state.type && initial.n === state.n
    && !state.variant && (state.type !== 'local' || initial.office === state.office);
  const main = $('main.page');
  if (state.results || !same) main.classList.add('history-ready');
  const ready = main.classList.contains('history-ready');
  if (ready) {
    const round = election.btn || `${state.n}${state.type === 'local' ? '회' : '대'}`;
    const title = `${round} ${TYPE_LABEL[state.type].short}` + (state.type === 'local' ? ' ' + state.office : '');
    $('.intro h1').textContent = title;
    document.title = `${title} 선거 결과 | polis`;
    const records = $('#history-records');
    if (records) records.hidden = !same;
  }
}

function setupHistoryLayout() {
  const viz = $('.viz');
  const sections = [...document.querySelectorAll('main > #hx-map-figures, main > [id^="hx-round-table"]')];
  if (sections.length) {
    const records = document.createElement('details');
    records.id = 'history-records';
    records.innerHTML = '<summary>이 선거의 결과표와 지도</summary>';
    const target = location.hash && document.getElementById(location.hash.slice(1));
    records.open = !!target && sections.some(sec => sec.contains(target));
    records.append(...sections);
    viz.after(records);
  }
  const actions = document.createElement('div');
  actions.className = 'history-actions';
  viz.after(actions);
  for (const el of [$('#lens-switcher-host'), $('.hist-copy-link')]) {
    if (el) actions.append(el);
  }
  const start = $('.hs-start');
  if (start) {
    const more = document.createElement('details');
    more.className = 'hist-more';
    more.innerHTML = '<summary>다른 선거와 지역 찾기</summary>';
    start.before(more);
    more.append(start);
  }
}

async function renderAll() {
  const unit = activeUnit(state.type, state.office, state.results);
  // 간선 카드 — 전용 컨테이너(#indirect-card)에 그린다. 매 렌더 시작에 숨김·비움해 회차 전환 시
  // 잔류 방지. (#geomap에 직접 주입하면 Leaflet 지도 컨테이너가 망가지고 다른 회차로 가도 안 지워짐.)
  let icard = document.getElementById('indirect-card');
  if (!icard && $('#geomap')) {
    icard = document.createElement('div');
    icard.id = 'indirect-card';
    $('#geomap').after(icard);
  }
  if (icard) { icard.hidden = true; icard.innerHTML = ''; }
  // 간선(국회·통대·선거인단) 대선 — 지역별 개표가 없어 지도 대신 "어떤 선거였는지" 정보 카드.
  const elMeta0 = currentEl();
  syncHistoryPage(elMeta0);
  if (state.type === 'presidential' && elMeta0?.indirect && state.results) {
    $('#hex')?.toggleAttribute('hidden', true);
    $('#hex2')?.toggleAttribute('hidden', true);
    $('#geomap')?.toggleAttribute('hidden', true);
    $('#enc-seg')?.toggleAttribute('hidden', true);
    $('#hist-region-select').hidden = true;
    if (icard) { icard.hidden = false; icard.innerHTML = renderIndirectCard(elMeta0, activeOfficeData()?.national); }
    renderDetail();
    renderHistoryLegend();
    return;
  }
  // 옛 총선(1~8대) — 정확 경계는 없지만 시군/시도 centroid로 만든 근사 hex(district_hex_1~8) 사용.
  // 지도 view 지원 회차 — 21·22(OhmyNews) + 9~20(SGIS 읍면동 복원).
  // 9~12 중선거구(1구 2인)는 당선 2당 줄무늬, 13~22 소선거구는 1위 단색.
  // 1~8대 = 옛총선 근사 geo(시군 union). 3·4·5대는 위키 별표(선거구역)로 시군 획정 확보.
  const GEO_GENERAL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];
  const HEX_DISTRICT = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];  // 지역구 hex 레이아웃 보유
  const geoSupported = state.type === 'national_assembly' && GEO_GENERAL.includes(state.n);
  const hexSupported = geoSupported && HEX_DISTRICT.includes(state.n);
  // 지선 geo — 광역장/교육감 시도(전 회차), 기초장 시군구(회차별). 대선 geo — 시군구 margin 명도(16~20대).
  const localGeo = (typeof localGeoSupported === 'function') && localGeoSupported(unit, state.n);
  const presGeo = (typeof presGeoSupported === 'function') && presGeoSupported(state.n);
  // 요소 누락(캐시된 옛 HTML 등)에도 깨지지 않게 null guard
  const toggle = (sel, hide) => { const el = $(sel); if (el) el.toggleAttribute('hidden', hide); };
  const effDisplay = (geoSupported && !hexSupported) ? 'geo' : state.display;
  state.effDisplay = effDisplay;  // 범례(점선 추정경계)가 참조
  const geoAvailable = (geoSupported || localGeo || presGeo);
  const showGeo = geoAvailable && effDisplay === 'geo';
  toggle('#hex', showGeo || unit !== 'sido');
  toggle('#hex2', showGeo || unit === 'sido');
  toggle('#geomap', !showGeo);
  // 통합 인코딩 토글 — 표시(균등/지도)+사이징(격자/원형) 한 바. 회차별 옵션을 게이팅으로 산출.
  //   sizingApplicable = 대선 시군구(표심 분포 의미) → 비례 가족(격자/원형), 단색 균등은 회피.
  //   그 외 = 단일색 1위 가족(균등 hex / 지도 geo).
  const sizingApplicable = (unit === 'sigungu' && state.type !== 'local');
  const encOpts = [];
  if (sizingApplicable) {
    if (geoAvailable) encOpts.push({ key: 'geo', label: '지도' });
    encOpts.push({ key: '격자', label: '격자' }, { key: 'dorling', label: '원형' });
  } else {
    if (hexSupported || localGeo || presGeo) encOpts.push({ key: 'hex', label: '균등' });
    if (geoAvailable) encOpts.push({ key: 'geo', label: '지도' });
  }
  renderEncSeg(encOpts);
  renderRegionSelect(unit);
  if (showGeo) {
    if (state.type === 'local') await renderLocalGeoMap(unit);
    else if (state.type === 'presidential') await renderPresGeoMap();
    else await renderGeoMap();
  }
  else if (unit === 'sido') renderSidoHex();
  else if (unit === 'district') await renderDistrictHex();
  else renderSigunguHex();
  renderDetail();
  renderHistoryLegend();
}

async function loadDistrictHex(n) {
  if (state.districtHex[n]) return state.districtHex[n];
  try {
    state.districtHex[n] = await loadJson(`data/geo/district_hex_${n}.json`);
  } catch {
    state.districtHex[n] = null;
  }
  return state.districtHex[n];
}

// 현재 선택 회차의 election 메타 — n + variant(예 4대 3·15 부정선거)로 구분.
function currentEl() {
  const list = state.elections[state.type]?.elections || [];
  return list.find((x) => x.n === state.n && (x.variant || null) === (state.variant || null)) || null;
}

function renderRoundsSeg() {
  const seg = $('#rounds-seg');
  seg.innerHTML = '';
  seg.setAttribute('role', 'group');
  const label = document.createElement('label');
  label.htmlFor = 'round-select';
  label.textContent = '선거 연도';
  const select = document.createElement('select');
  select.id = 'round-select';
  const list = state.elections[state.type]?.elections || [];
  const available = state.elections._available?.[state.type] || [];
  const seen = new Set();
  for (const e of list) {
    // 같은 회차의 별도 선거(예: 1960년 3·15)도 각각 선택할 수 있다.
    if (!e.variant) {
      if (seen.has(e.n)) continue;
      seen.add(e.n);
    }
    const option = document.createElement('option');
    option.value = JSON.stringify([e.n, e.variant || null]);
    const round = e.btn || `${e.n}${state.type === 'local' ? '회' : '대'}`;
    option.textContent = `${e.date.slice(0, 4)}년 (${round}${!e.file && !available.includes(e.n) ? ', 데이터 미수집' : ''})`;
    select.appendChild(option);
  }
  select.addEventListener('change', () => setRound(...JSON.parse(select.value)));
  seg.append(label, select);
}

// 교육감은 5회(2010)부터 전국 직선 동시선거 — 1~4회엔 office 선택지에서 숨기고,
// 그때 교육감을 보고 있었으면 기초단체장으로 전환.
function updateOfficeAvailability(n) {
  const supBtn = document.querySelector('[data-office="교육감"]');
  const hasSup = state.type === 'local' && n >= 5;
  if (supBtn) supBtn.toggleAttribute('hidden', !hasSup);
  if (!hasSup && state.office === '교육감') {
    state.office = '기초단체장';
    document.querySelectorAll('[data-office]').forEach((b) =>
      b.classList.toggle('is-active', b.dataset.office === state.office));
  }
}

// restore: URL 복원(초기 진입·뒤로가기)일 때 {sel, zoom} — 선택을 지우지 않고 렌더 뒤 줌을 되살린다.
let roundRequest = 0;
async function setRound(n, variant = null, restore = null) {
  const request = ++roundRequest;
  const type = state.type;
  const loadingEl = $('#loading');
  if (loadingEl) loadingEl.hidden = true;
  state.n = n;
  state.variant = variant || null;
  state.selected = restore ? (restore.sel || null) : null;
  updateOfficeAvailability(n);
  updateURL();
  const select = $('#round-select');
  if (select) select.value = JSON.stringify([n, variant || null]);
  const el = currentEl();
  if (el) {
    const archive = state.archives.find(a => a.type === state.type && a.n === n && a.date === el.date);
    if (window.LensSwitcher) {
      window.LensSwitcher.mount({ current: 'history', type: state.type, n, date: el.date, id: archive?.slug });
    }
    $('#election-date').textContent = `${el.date}${el.note ? ' (' + el.note + ')' : ''}`;
    // 정당색 시대 맥락 — 회차 변경할 때마다 그 회차 날짜로 partyColor periods 활성.
    if (typeof setPartyColorContext === 'function') setPartyColorContext(el.date);
  }
  // 캐시 — 본 회차 재방문은 즉시(역대선거 왔다갔다 매끄럽게). adapt 결과를 type|n 키로 저장.
  if (!state.roundCache) state.roundCache = new Map();
  const cacheKey = `${state.type}|${n}|${variant || ''}`;
  if (state.roundCache.has(cacheKey)) {
    state.results = state.roundCache.get(cacheKey);
    await renderAll();
    applyRestoredZoom(restore);
    return;
  }

  state.results = null;
  // 첫 로드만 로딩 표시 — 180ms 넘게 걸릴 때만(빠른 로드 깜빡임 방지). 캐시 히트는 위에서 즉시 return.
  let results = null;
  const loadingTimer = setTimeout(() => { if (request === roundRequest && loadingEl) loadingEl.hidden = false; }, 180);
  // 1차: election 메타에 file 지정(예 4대 윤보선·3·15) 우선, 없으면 새 schema path.
  const newPath = el?.file ? `data/results/${el.file}` : newSchemaPath(type, n);
  if (newPath) {
    try {
      const raw = await loadJson(newPath);
      // _meta.chunked 면 sigungu/district_sigungu race가 별도 파일 — 같이 fetch.
      if (raw._meta?.chunked) {
        const subPath = newPath.replace(/\.json$/, '.sigungu.json');
        try {
          const sub = await loadJson(subPath);
          raw.races = (raw.races || []).concat(sub.races || []);
        } catch {} // sigungu 파일 없으면 main race만으로 진행
      }
      results = adaptNewSchema(raw, type);
    } catch (e) {
      // 2차 fallback: 옛 path
      try {
        results = await loadJson(`data/results/${type}_${n}.json`);
      } catch {
        results = null;
      }
    }
  } else {
    try {
      results = await loadJson(`data/results/${type}_${n}.json`);
    } catch {
      results = null;
    }
  }
  clearTimeout(loadingTimer);
  if (request !== roundRequest) return;
  state.results = results;
  if (loadingEl) loadingEl.hidden = true;
  // 이 회차 결과가 바뀌었어도(같은 세션) 다시 안 받게 캐시. 회차당 1회만 페치.
  if (state.results) state.roundCache.set(cacheKey, state.results);
  await renderAll();
  applyRestoredZoom(restore);
}

function applyRestoredZoom(restore) {
  if (!restore || !restore.zoom || typeof HistoryFocus === 'undefined') return;
  // 렌더 직후 한 프레임 뒤 — svg-viewport·leaflet이 셀 좌표를 등록한 다음.
  requestAnimationFrame(() => HistoryFocus.apply(restore.zoom));
}

// === Parliament half-donut chart ===
// renderParliamentChart → assets/parliament.js (공용)

// === Detail Pane ===
// (회차 아카이브 링크는 상단 렌즈 바가 담당 — 옛 ARCHIVE_PAGES/populateArchivePages 제거.)

// 비지역구 의석 제도 — 회차별 명칭·배분 규칙 설명. (유정회/전국구/비례대표)
function propSystemInfo(n) {
  if (n === 9 || n === 10) return { label: '유정회', note: '유신정우회 — 선거 아님. 대통령이 추천하고 통일주체국민회의가 선출. 지역구 정수의 1/2.' };
  if (n <= 8) return { label: '전국구', note: '지역구의 약 1/3. 지역구 의석 비율로 배분하되 제1당이 과반 미달이면 1/2을 우선 배정. (정당 득표 아님)' };
  if (n <= 12) return { label: '전국구', note: '지역구의 1/2. 제1당이 2/3를 자동 배분받고, 나머지는 지역구 5석 이상 정당에 의석 비율로. (정당 득표 아님)' };
  if (n <= 16) return { label: '전국구', note: '지역구 의석·득표 비율로 배분.' };
  return { label: '비례대표', note: '정당 득표율에 따른 비례 배분 (1인 2표 정당명부, 2004~).' };
}

function renderDetail() {
  const pane = $('#detail-pane');
  const el = currentEl();
  const regions = $('#hist-region-select');
  regions.value = encodeSel(state.selected) || '';
  if (regions.selectedIndex < 0) regions.selectedIndex = 0;

  if (!state.results) {
    pane.innerHTML = `<div class="detail-empty">
      <strong>${state.n}${state.type === 'local' ? '회' : '대'} ${TYPE_LABEL[state.type].ko}</strong>
      ${el ? `(${el.date})` : ''}
      <br><br>데이터를 아직 수집하지 않았습니다.
    </div>`;
    return;
  }

  const data = activeOfficeData();
  const nat = data?.national;
  let html = '';
  if (state.type === 'national_assembly' && nat) {
    // 정당별 총 의석 (지역구 + 비례). 중선거구(9~12대)는 winners[]에 1구 2인 → 둘 다 카운트.
    const seatsByParty = new Map();
    for (const d of state.results?.district || []) {
      const wins = (d.winners && d.winners.length) ? d.winners
        : (d.winner_party ? [{ party: d.winner_party }] : []);
      for (const w of wins) {
        if (!w.party) continue;
        seatsByParty.set(w.party, (seatsByParty.get(w.party) || 0) + 1);
      }
    }
    for (const p of nat.proportional_seats || []) {
      seatsByParty.set(p.party, (seatsByParty.get(p.party) || 0) + (p.seats || 0));
    }
    const parties = [...seatsByParty.entries()]
      .map(([party, seats]) => ({ party, seats, color: partyColor(party) }))
      .sort((a, b) => b.seats - a.seats);
    const total = parties.reduce((s, p) => s + p.seats, 0);
    // 비지역구 의석(유정회/전국구/비례) — geo 모드엔 hex 비례 컬럼이 없으니 상세 패널에 표기.
    const propSeats = [...(nat.proportional_seats || [])].sort((a, b) => (b.seats || 0) - (a.seats || 0));
    const propTotal = propSeats.reduce((s, p) => s + (p.seats || 0), 0);
    const distSeats = total - propTotal;
    const prop = propSystemInfo(state.n);
    // 큰 정당 헤드라인(ns-name/ns-party)은 도넛 차트와 중복 → 제거. 제목+투표율만.
    html += `<div class="national-summary">
      <div class="ns-title">${state.n}${state.type === 'local' ? '회' : '대'} ${TYPE_LABEL[state.type].ko} · 전국 의석 (총 ${total}석)</div>
      ${propTotal ? `<div class="seat-split" title="${prop.note}">
        <span class="ss-seg ss-dist" style="flex:${distSeats}">지역구 ${distSeats}</span>
        <span class="ss-seg ss-prop" style="flex:${propTotal}">${prop.label} ${propTotal}</span>
      </div>` : ''}
      <div class="ns-stat">
        <span>투표율 ${turnoutLabel(nat?.turnout, el)}</span>
        ${el?.date ? `<span>${el.date}</span>` : ''}
      </div>
      ${el?.note ? `<div class="ns-note">📌 ${el.note}</div>` : ''}
    </div>
    <div class="parliament-wrap">
      ${renderParliamentChart(parties, total)}
      <div class="party-seats">
        ${parties.map((p) => `<span class="ps-item" title="${p.party} ${p.seats}석">
          <span class="ps-dot" style="background:${p.color}"></span>${p.party} <b>${p.seats}</b>
        </span>`).join('')}
      </div>
      ${propTotal ? `<div class="party-seats prop-seats">
        <span class="prop-label">${prop.label} ${propTotal}석 —</span>
        ${propSeats.map((p) => `<span class="ps-item" title="${p.party} ${prop.label} ${p.seats}석">
          <span class="ps-dot" style="background:${partyColor(p.party)}"></span>${p.party} <b>${p.seats}</b>
        </span>`).join('')}
      </div>
      <div class="prop-note"><b>${prop.label}</b> ${prop.note}</div>` : ''}
    </div>`;
  } else if (state.type === 'local') {
    // 지선 — 광역단체장·기초단체장·교육감 winner_party 카운트 (정당별 당선 곳 수)
    //
    // **직위가 뽑히는 단위로 센다.** data.sigungu는 시군구별 표심 breakdown이라,
    // 광역단체장에서 그걸 세면 시도 16곳이 아니라 시군구 256곳이 나온다.
    const winsByParty = new Map();
    for (const r of data?.units || data?.sigungu || []) {
      const winner = r.candidates?.[0];
      if (!winner?.party) continue;
      winsByParty.set(winner.party, (winsByParty.get(winner.party) || 0) + 1);
    }
    const parties = [...winsByParty.entries()]
      .map(([party, wins]) => ({ party, wins, color: partyColor(party) }))
      .sort((a, b) => b.wins - a.wins);
    const total = parties.reduce((s, p) => s + p.wins, 0);
    const top = parties[0];
    // 교육감은 정당 공천이 없다. 정당이 하나도 없는 직위에서 '—'를 헤드라인으로 두면
    // '자료가 없다'로 읽힌다 — 없는 것은 자료가 아니라 정당이다.
    const units = (data?.units || data?.sigungu || []).filter((r) => r.candidates?.[0]);
    const nonpartisan = !parties.length && units.length > 0;
    html += `<div class="national-summary" style="border-left-color:${top ? top.color : 'var(--ink)'}">
      <div class="ns-title">${state.n}${state.type === 'local' ? '회' : '대'} ${TYPE_LABEL[state.type].ko} · ${state.office}</div>
      <div class="ns-name" style="color:${top ? _textLegible(top.color) : 'var(--ink)'}">${top ? top.party : (nonpartisan ? '정당 공천 없음' : '—')}</div>
      <div class="ns-party">${top ? `${top.wins}곳 / 총 ${total}곳`
        : (nonpartisan ? `${units.length}곳 선출 · 정당 소속 없음` : (el?.date || ''))}</div>
      <div class="ns-stat">
        <span>투표율 ${turnoutLabel(nat?.turnout, el)}</span>
        ${el?.date ? `<span>${el.date}</span>` : ''}
      </div>
    </div>
    ${parties.length ? `<div class="party-seats">
      ${parties.map((p) => `<span class="ps-item" title="${p.party} ${p.wins}곳">
        <span class="ps-dot" style="background:${p.color}"></span>${p.party} <b>${p.wins}</b>
      </span>`).join('')}
    </div>` : ''}`;
  } else if (nat?.candidates?.length) {
    const sorted = [...nat.candidates].sort((a, b) => (b.pct || 0) - (a.pct || 0));
    const top = sorted[0];
    const color = partyColor(top.party);
    const maxPct = top.pct || 0;
    // 1·2위 격차 그리고 전체 분포 (최대 10명 막대그래프)
    const barRows = sorted.slice(0, 10).map((c) => {
      const cColor = partyColor(c.party);
      const w = maxPct > 0 ? ((c.pct || 0) / maxPct) * 100 : 0;
      return `<div class="rc-bar-row">
        <span class="name">${candLabel(c)}</span>
        <span class="rc-bar"><span class="rc-bar-fill" style="width:${w}%;background:${cColor}"></span></span>
        <span class="pct" style="color:${_textLegible(cColor)}">${c.pct != null ? c.pct.toFixed(1) + '%' : '—'}</span>
      </div>`;
    }).join('');
    html += `<div class="national-summary" style="border-left-color:${color}">
      <div class="ns-title">${state.n}${state.type === 'local' ? '회' : '대'} ${TYPE_LABEL[state.type].ko} · 전국</div>
      <div class="ns-name" style="color:${_textLegible(color)}">${candLabel(top) || el?.winner || '—'}</div>
      <div class="ns-party">${top.party} ${top.pct?.toFixed(1)}%</div>
      <div class="ns-stat">
        <span>투표율 ${turnoutLabel(nat?.turnout, el)}</span>
        ${el?.date ? `<span>${el.date}</span>` : ''}
      </div>
    </div>
    <div class="result-card" style="border-left-color:${color}">${barRows}</div>`;
  } else if (el) {
    html += `<div class="national-summary">
      <div class="ns-title">${state.n}${state.type === 'local' ? '회' : '대'} ${TYPE_LABEL[state.type].ko}</div>
      <div class="ns-name">${el.winner || '—'}</div>
      <div class="ns-party">${el.winner_party || ''} · 투표율 ${el.turnout ?? '—'}%</div>
      <div class="ns-stat"><span>${el.date}</span></div>
    </div>`;
  }

  // 선택된 지역 결과 (시도/시군구/지역구)
  if (state.selected) {
    const summary = html;
    html = '';
    const isSido = !state.selected.name;
    const isDistrict = state.selected.kind === 'district';
    const result = isSido
      ? resultForSido(state.selected.sido)
      : isDistrict
        ? resultForDistrict(state.selected.sido, state.selected.name)
        : resultForSigungu(state.selected.sido, state.selected.name);
    const isSeon = !isSido && !isDistrict && /시(제\d+|[갑을병정무]구)$/.test(state.selected.name || '');
    const psido = periodSidoName(state.selected.sido, el && el.date);   // 옛 선거엔 강원도·전라북도·제주도
    const titleText = isSido ? psido : `${psido} · ${fmtUnitName(state.selected.name)}`;
    const tag = isSido ? '시도 합산' : isDistrict ? '지역구' : isSeon ? '선거구' : '시군구';
    html += `<div class="detail-hdr">
      <h2>${titleText}</h2>
      <span class="count">${tag}</span>
    </div>`;
    if (result?.candidates?.length) {
      const sorted = [...result.candidates].sort((a, b) => b.pct - a.pct);
      const maxPct = sorted[0].pct;
      const top = sorted[0];
      const leftColor = partyColor(top.party);
      const unopposed = result.uncontested || result.is_uncontested;  // 데이터 플래그명은 is_uncontested
      // 단독 출마(투표 시행) — 후보 1명·무투표 아님. pct=찬성률(votes/투표수), 나머지=무효(반대).
      const single = !unopposed && sorted.length === 1;
      const barRows = sorted.slice(0, 10).map((c) => {
        const color = partyColor(c.party);
        const w = unopposed ? 100 : (single ? (c.pct || 0) : (maxPct > 0 ? (c.pct / maxPct) * 100 : 0));
        // 득표율이 없다고 무투표인 것이 아니다. 결손을 '무투표'로 쓰면 '투표가
        // 없었다'는 사실을 데이터 없이 주장하게 된다 — 옛 회차는 득표율만 빠진
        // 경우가 흔하다. 사실(무투표)과 결손(—)은 다른 표기를 쓴다.
        const pctTxt = (unopposed || c.uncontested) ? '무투표'
          : (c.pct != null ? c.pct.toFixed(1) + '%' : '—');
        return `<div class="rc-bar-row">
          <span class="name">${candLabel(c)}</span>
          <span class="rc-bar"><span class="rc-bar-fill" style="width:${w}%;background:${color}"></span></span>
          <span class="pct" style="color:${_textLegible(color)}">${pctTxt}</span>
        </div>`;
      }).join('');
      const meta = unopposed ? '단독 출마(무투표)'
        : single ? `단독 출마 · 무효 ${(100 - (top.pct || 0)).toFixed(1)}% · 투표율 ${turnoutLabel(result.turnout, el)}`
          : '투표율 ' + turnoutLabel(result.turnout, el);
      html += `<div class="result-card" style="border-left-color:${leftColor}">
        <div class="rc-hdr">
          <span class="rc-name">${candLabel(top)} ${unopposed ? '무투표 당선' : (single ? '단독 출마' : '1위')}</span>
          <span class="rc-meta">${meta}</span>
        </div>
        ${barRows}
      </div>`;
    } else {
      html += `<div class="detail-empty">이 지역 데이터 없음</div>`;
    }
    html += summary;
  } else {
    // 선택 X — '박빙 top 5' 시군구/지역구 highlight (격차 작은 순)
    const closeRaces = computeCloseRaces();
    if (closeRaces.length) {
      html += `<div class="hist-close">
        <div class="hist-close-title">박빙 ${closeRaces.length}곳 <span class="hist-close-sub">1·2위 차이가 작은 순서입니다.</span></div>
        ${closeRaces.map((r) => {
          const top = r.candidates[0], second = r.candidates[1];
          const col1 = partyColor(top.party), col2 = partyColor(second.party);
          return `<a class="hist-close-row" data-sido="${r.sido}" data-name="${r.name}" data-kind="${r.scope}">
            <span class="hist-close-loc">${r.sido} ${r.name}</span>
            <span class="hist-close-cands">
              <span class="hist-close-cand" style="color:${_textLegible(col1)}">${top.name}(${top.party}) ${fmtPct(top.pct, { digits: 1, unit: false })}</span>
              <span class="hist-close-cand" style="color:${_textLegible(col2)}">${second.name}(${second.party}) ${fmtPct(second.pct, { digits: 1, unit: false })}</span>
            </span>
            <span class="hist-close-margin">${fmtPp(r.margin, { digits: 2, sign: true })}</span>
          </a>`;
        }).join('')}
      </div>
      <div class="detail-empty hist-empty-hint">지역을 고르면 그 지역 결과가 여기 나옵니다.</div>`;
    } else {
      html += `<div class="detail-empty">지역을 고르면 그 지역 결과가 여기 나옵니다.</div>`;
    }
  }
  pane.innerHTML = html;
  // 고른 곳 → 그 지역의 역대 선거. 지역구(선거구)는 장소가 아니라 잇지 않는다.
  if (state.selected && state.selected.kind !== 'district' && window.RegionPaths) {
    window.RegionPaths.attach(pane.querySelector('.detail-hdr'), state.selected.sido, state.selected.name || null);
  }
  syncSelURL();   // 모든 선택 경로(지도·박빙 목록·geo)가 여기로 모인다 — URL ?sel= 기록
  // 박빙 row 클릭 → 선택
  pane.querySelectorAll('.hist-close-row').forEach((row) => {
    row.addEventListener('click', () => {
      const sido = row.dataset.sido, name = row.dataset.name, kind = row.dataset.kind;
      state.selected = { sido, name, kind };
      renderDetail();
    });
  });
}

// 박빙 top N race 추출 — 2위 있고 격차 작은 순
function computeCloseRaces(N = 5) {
  const data = activeOfficeData();
  const pool = [];
  // core.js _raceToOldRow가 race를 {sido, name, candidates, ...}로 정규화 — name이
  // sigungu(또는 district). list별로 scope만 따로 부여.
  for (const [list, scope] of [[data?.sigungu || [], 'sigungu'], [data?.district || [], 'district']]) {
    for (const r of list) {
      if (!r.candidates || r.candidates.length < 2) continue;
      const sorted = [...r.candidates].filter((c) => c.pct != null).sort((a, b) => b.pct - a.pct);
      if (sorted.length < 2) continue;
      const margin = sorted[0].pct - sorted[1].pct;
      if (margin >= 30) continue;  // 너무 큰 격차 X
      pool.push({ sido: r.sido, name: r.name, scope, candidates: sorted, margin });
    }
  }
  pool.sort((a, b) => a.margin - b.margin);
  return pool.slice(0, N);
}


// 확대 시 "전체" 리셋 버튼 — 공용 1개, 보이는 지도가 확대돼 있으면 표시.
const _zoomables = [];
let _resetBtn = null;
function updateResetBtn() {
  const viz = document.querySelector('.viz');
  if (!viz) return;
  if (!_resetBtn) {
    _resetBtn = document.createElement('button');
    _resetBtn.type = 'button';
    _resetBtn.className = 'pz-reset';
    _resetBtn.innerHTML = '⤢ 전체';
    _resetBtn.hidden = true;
    _resetBtn.addEventListener('click', () => _zoomables.forEach((z) => z.reset()));
    viz.appendChild(_resetBtn);
  }
  _resetBtn.hidden = !_zoomables.some((z) => !z.svg.hasAttribute('hidden') && z.isZoomed());
}

// 모바일 핀치 확대·드래그 — 빽빽한 전국 hex를 viewBox 조작으로 확대(렌더 시 자동 리셋).
//  2손가락: 핀치 줌 + 드래그 pan. 확대 상태에서만 1손가락 pan(아니면 페이지 스크롤 허용).
//  더블탭: 리셋. 셀 탭은 그대로 선택, 제스처 직후 합성 click은 억제.
function enablePinchZoom(svg) {
  if (!svg || svg._pz) return;
  svg._pz = true;
  const MAX = 4;   // 최대 확대 배율 (8 → 4, 과도 확대 방지)
  let base, vb, lastSet;
  const read = () => (svg.getAttribute('viewBox') || '0 0 100 100').split(/\s+/).map(Number);
  function updateTA() {
    const zoomed = vb && base && vb[2] < base[2] - 0.5;
    svg.style.touchAction = zoomed ? 'none' : 'pan-y';
    svg.style.cursor = zoomed ? 'grab' : '';
    updateResetBtn();
  }
  function clamp(b) {
    let [x, y, w, h] = b;
    if (w >= base[2]) return base.slice();
    const minW = base[2] / MAX;
    if (w < minW) { const s = minW / w; w *= s; h *= s; }
    const padX = base[2] * 0.12, padY = base[3] * 0.12;
    x = Math.min(Math.max(x, base[0] - padX), base[0] + base[2] - w + padX);
    y = Math.min(Math.max(y, base[1] - padY), base[1] + base[3] - h + padY);
    return [x, y, w, h];
  }
  function set(b) { vb = clamp(b); lastSet = vb.map((v) => +v.toFixed(2)).join(' '); svg.setAttribute('viewBox', lastSet); updateTA(); }
  function sync() { base = read(); vb = base.slice(); lastSet = svg.getAttribute('viewBox'); updateTA(); }
  sync();
  // report/focusOn — 방식 전환(균등↔지도) 포커스 전이용. svg._focusCells(렌더러가 저장)로 지역 앵커.
  const entry = {
    svg, reset: () => set(base.slice()), isZoomed: () => base && vb[2] < base[2] - 0.5,
    report() {
      const cells = svg._focusCells;
      if (!cells || !cells.length || !base) return { region: null, scale: 1 };
      const cxv = vb[0] + vb[2] / 2, cyv = vb[1] + vb[3] / 2, scale = base[2] / vb[2];
      let best = null, bd = Infinity;
      for (const c of cells) { const d = (c.cx - cxv) ** 2 + (c.cy - cyv) ** 2; if (d < bd) { bd = d; best = c; } }
      return { region: best ? best.region : null, scale };
    },
    focusOn(region, scale) {
      const cells = svg._focusCells; if (!cells || !base) return;
      const c = region && cells.find((x) => x.region === region);
      if (!c) { set(base.slice()); return; }
      const w = base[2] / Math.max(1, scale || 1), h = base[3] / Math.max(1, scale || 1);
      set([c.cx - w / 2, c.cy - h / 2, w, h]);
    },
  };
  _zoomables.push(entry);
  svg._pzEntry = entry;
  new MutationObserver(() => { const cur = svg.getAttribute('viewBox'); if (cur && cur !== lastSet) sync(); })
    .observe(svg, { attributes: true, attributeFilter: ['viewBox'] });

  const rect = () => svg.getBoundingClientRect();
  const toSvg = (cx, cy, b, r) => [b[0] + (cx - r.left) / r.width * b[2], b[1] + (cy - r.top) / r.height * b[3]];
  const dist2 = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  let moved = false, mode = null, startD = 0, startVb = null, anchor = null, pan0 = null, lastTap = 0;

  svg.addEventListener('touchstart', (e) => {
    moved = false;
    const r = rect();
    if (e.touches.length === 2) {
      mode = 'pinch'; startD = dist2(e.touches); startVb = vb.slice();
      anchor = toSvg((e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2, vb, r);
      e.preventDefault();
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTap < 300 && vb[2] < base[2] - 0.5) { set(base.slice()); e.preventDefault(); }
      lastTap = now;
      mode = (vb[2] < base[2] - 0.5) ? 'pan' : 'tap';
      pan0 = { x: e.touches[0].clientX, y: e.touches[0].clientY, vb: vb.slice() };
    }
  }, { passive: false });

  svg.addEventListener('touchmove', (e) => {
    const r = rect();
    if (mode === 'pinch' && e.touches.length === 2) {
      e.preventDefault(); moved = true;
      const s = dist2(e.touches) / (startD || 1);
      const w = startVb[2] / s, h = startVb[3] / s;
      const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2, my = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const fx = (mx - r.left) / r.width, fy = (my - r.top) / r.height;
      set([anchor[0] - fx * w, anchor[1] - fy * h, w, h]);
    } else if (mode === 'pan' && e.touches.length === 1) {
      const dx = e.touches[0].clientX - pan0.x, dy = e.touches[0].clientY - pan0.y;
      if (!moved && Math.hypot(dx, dy) < 6) return;
      e.preventDefault(); moved = true;
      set([pan0.vb[0] - dx / r.width * vb[2], pan0.vb[1] - dy / r.height * vb[3], vb[2], vb[3]]);
    }
  }, { passive: false });

  svg.addEventListener('touchend', () => { mode = null; });
  svg.addEventListener('click', (e) => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
  svg.addEventListener('wheel', (e) => {
    if (!base || !(e.ctrlKey || e.metaKey)) return;   // 데스크톱: Ctrl+휠만 줌(일반 휠=페이지 스크롤)
    e.preventDefault();
    const r = rect();
    const s = e.deltaY < 0 ? 1 / 1.2 : 1.2;
    const w = vb[2] * s, h = vb[3] * s;
    const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
    set([vb[0] + fx * vb[2] - fx * w, vb[1] + fy * vb[3] - fy * h, w, h]);
  }, { passive: false });

  // 데스크톱 마우스 드래그 pan — 확대 상태에서만.
  let mDrag = null;
  svg.addEventListener('mousedown', (e) => {
    if (!base || vb[2] >= base[2] - 0.5) return;
    mDrag = { x: e.clientX, y: e.clientY, vb: vb.slice() };
    moved = false;
    svg.style.cursor = 'grabbing';
    e.preventDefault();
  });
  window.addEventListener('mousemove', (e) => {
    if (!mDrag) return;
    const r = rect();
    const dx = e.clientX - mDrag.x, dy = e.clientY - mDrag.y;
    if (!moved && Math.hypot(dx, dy) < 4) return;
    moved = true;
    const w = mDrag.vb[2], h = mDrag.vb[3];
    set([mDrag.vb[0] - dx / r.width * w, mDrag.vb[1] - dy / r.height * h, w, h]);
  });
  window.addEventListener('mouseup', () => { if (mDrag) { mDrag = null; updateTA(); } });
}

// 방식 전환(균등↔지도) 시 보던 지역 유지 — 현재 보이는 지도(svg #hex/#hex2 또는 #geomap leaflet)의
// 포커스를 capture → 새 뷰에 apply. region 앵커(시도 / 시도|시군구)라 같은 단위면 키 일치.
const HistoryFocus = {
  _visible() {
    const gm = document.getElementById('geomap');
    if (gm && !gm.hasAttribute('hidden') && globalThis.geoFocus) return globalThis.geoFocus;
    for (const id of ['hex2', 'hex']) {
      const s = document.getElementById(id);
      if (s && !s.hasAttribute('hidden') && s._pzEntry) return s._pzEntry;
    }
    return null;
  },
  capture() { const t = this._visible(); const r = t && t.report ? t.report() : null; return (r && (r.scale || 1) > 1.05) ? r : null; },
  apply(keep) { if (!keep) return; const t = this._visible(); if (t && t.focusOn) t.focusOn(keep.region, keep.scale); },
};
window.HistoryFocus = HistoryFocus;

// 통합 인코딩 토글 렌더 — 회차별 옵션을 공용 EncodingToggle로. <2 옵션이면 숨김.
//   active는 현재 (display,sizing) 모드로 clamp(옵션에 없으면 첫 옵션) — 단색-회피 등 게이팅과 무관히 안전.
function renderEncSeg(options) {
  const host = $('#enc-seg');
  if (!host) return;
  if (!options || options.length < 2) { host.hidden = true; return; }
  host.hidden = false;
  const cur = (typeof currentEncMode === 'function') ? currentEncMode() : 'hex';
  const active = options.some((o) => o.key === cur) ? cur : options[0].key;
  if (window.EncodingToggle) {
    window.EncodingToggle.render(host, { options, active, onSelect: setEncMode });
  } else {
    host.innerHTML = options.map((o) =>
      `<button type="button" class="seg-btn${o.key === active ? ' is-active' : ''}" data-enc="${o.key}">${o.label}</button>`).join('');
    host.querySelectorAll('[data-enc]').forEach((b) => b.addEventListener('click', () => setEncMode(b.dataset.enc)));
  }
}

// 지도의 작은 칸을 누르지 않고도 같은 지역 결과를 선택할 수 있다.
let regionRows;
function renderRegionSelect(unit) {
  const select = $('#hist-region-select');
  const data = activeOfficeData();
  const rows = unit === 'district' ? data?.district : data?.sigungu;
  select.hidden = !rows?.length;
  if (select.hidden) return;
  if (regionRows === rows && select.dataset.unit === unit) {
    select.hidden = select.options.length <= 1;
    return;
  }
  regionRows = rows;
  select.dataset.unit = unit;
  const names = new Map();
  const date = currentEl()?.date;
  for (const row of rows) {
    if (!row.sido || (unit !== 'sido' && !row.name)) continue;
    const name = unit === 'sido' ? null : row.name;
    const label = periodSidoName(row.sido, date) + (name ? ' · ' + fmtUnitName(name) : '');
    names.set(encodeSel({sido: row.sido, name, kind: unit}), label);
  }
  const area = {sido: '시도', sigungu: '시군구', district: '선거구'}[unit];
  const options = [...names].sort((a,b) => a[1].localeCompare(b[1], 'ko'));
  select.replaceChildren(new Option(area + ' 선택', ''), ...options.map(([key, label]) => new Option(label, key)));
  select.hidden = !options.length;
}

// === Bootstrap ===
async function init() {
  enablePinchZoom($('#hex'));
  enablePinchZoom($('#hex2'));
  // 지도와 조작 버튼은 서로 가리지 않도록 분리한다.
  (function () {
    const viz = document.querySelector('.viz'), enc = $('#enc-seg');
    if (!viz || !enc) return;
    const tg = document.createElement('div'); tg.className = 'hist-viz-toggles';
    tg.appendChild(enc);
    const regions = document.createElement('select');
    regions.id = 'hist-region-select';
    regions.hidden = true;
    regions.setAttribute('aria-label', '지역별 결과 선택');
    regions.addEventListener('change', async () => {
      state.selected = parseSel(regions.value);
      await renderAll();
      if (state.selected && matchMedia('(max-width: 900px)').matches) {
        $('.result-card')?.scrollIntoView({block: 'nearest'});
      }
    });
    tg.append(regions);
    // 링크 복사 — URL이 회차·방식·선택·줌을 담고 있으므로 지금 화면 그대로 보낸다(Extract).
    if (window.FigureTools) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'fig-tool hist-copy-link';
      b.textContent = '링크 복사';
      b.title = '지금 화면 그대로 여는 링크';
      b.addEventListener('click', async () => {
        const ok = await window.FigureTools.copyText(location.href);
        b.textContent = ok ? '복사됨' : '복사 실패';
        setTimeout(() => { b.textContent = '링크 복사'; }, 1800);
      });
      tg.appendChild(b);
    }
    viz.before(tg);
  })();
  // 모바일 핀치 힌트 — 한 번만, 첫 터치/5초 후 사라짐.
  if (matchMedia('(hover: none)').matches) {
    const viz = document.querySelector('.viz');
    if (viz && !viz.querySelector('.pz-hint')) {
      const hint = document.createElement('div');
      hint.className = 'pz-hint';
      hint.textContent = '두 손가락으로 확대, 두 번 탭하여 원래 크기로';
      viz.appendChild(hint);
      const kill = () => hint.remove();
      viz.addEventListener('touchstart', kill, { once: true, passive: true });
      setTimeout(kill, 5000);
    }
  }
  const [elections, hex, hexLegacy, hexPres, hexLocal, manifest, archives] = await Promise.all([
    loadJson('data/elections.json'),
    loadJson('data/geo/sigungu_hex.json'),
    loadJson('data/geo/sigungu_hex_legacy.json').catch(() => null),
    loadJson('data/geo/sigungu_hex_pres.json').catch(() => null),
    loadJson('data/geo/sigungu_hex_local.json').catch(() => null),
    loadJson('data/results/manifest.json').catch(() => ({ presidential: [], national_assembly: [], local: [] })),
    loadJson('data/archive_index.json').catch(() => []),
  ]);
  state.archives = archives;
  setupHistoryLayout();
  state.elections = elections;
  state.elections._available = manifest;
  state.hexData = hex;
  state.hexLegacy = hexLegacy;
  state.hexPres = hexPres;   // 옛 대선 회차별 period 구 레이아웃 (회차→셀). 2~18대.
  state.hexLocal = hexLocal; // 지선 기초장 회차별 period 시군구 레이아웃 (회차→셀). 1~9회.

  document.querySelectorAll('[data-type]').forEach((b) => {
    b.addEventListener('click', () => setType(b.dataset.type));
  });
  document.querySelectorAll('[data-office]').forEach((b) => {
    b.addEventListener('click', () => setOffice(b.dataset.office));
  });
  // 인코딩 토글(균등/지도/격자/원형)은 renderEncSeg가 EncodingToggle.onSelect=setEncMode로 바인딩.

  // 초기 상태 — path 우선 (prerender path 호환), 쿼리스트링·INITIAL_STATE fallback
  // path: /history/presidential/16/ or /history/local/8/governor/
  // 복원은 URL을 고쳐 쓰지 않는다(quiet → replace만). 같은 화면을 한 번만 그리도록
  // 방식·선택은 state에 먼저 넣고 setRound 한 번으로 렌더한다.
  const restoreFromURL = (s, first) => {
    const typeChanged = !!(s.type && s.type !== state.type);
    if (first || typeChanged) setType(s.type || 'presidential', /*skipDefaultRound=*/ s.n != null);
    if (s.office && s.office !== state.office) {
      state.office = s.office;
      document.querySelectorAll('[data-office]').forEach((b) =>
        b.classList.toggle('is-active', b.dataset.office === s.office));
    }
    const enc = s.view ? VIEW_TO_ENC[s.view] : null;
    if (enc) {
      state.display = enc === 'geo' ? 'geo' : 'hex';
      if (enc !== 'geo') state.sizing = enc === 'hex' ? '동일' : enc;
    } else if (s.sizing) {
      state.sizing = s.sizing;              // 옛 링크 ?sizing= 호환
      state.display = 'hex';
    } else {
      state.display = 'hex';
      state.sizing = typeDefaultSizing(state.type);
    }
    if (s.n != null) {
      const variant = state.elections[state.type]?.elections.find(e => e.n === s.n && e.variant === s.variant)?.variant;
      return setRound(s.n, variant, { sel: s.sel, zoom: s.zoom });
    }
    // n 없는 진입(/history.html)은 setType이 기본 회차로 setRound까지 했다.
    if (!first && !typeChanged) return renderAll();
  };
  const run = (fn) => (typeof ViewState !== 'undefined' ? ViewState.quiet(fn) : fn());
  run(() => restoreFromURL(parseInitialState(), true));

  // 뒤로·앞으로 — 경로(회차·유형·직위)와 쿼리(방식·선택·줌) 전부 되살린다.
  window.addEventListener('popstate', () => run(() => restoreFromURL(parseInitialState(), false)));

  // 줌·팬이 끝나면 ?z= 기록(replace). 드래그 중 매 프레임 쓰지 않게 잠깐 모은다.
  const viz = document.querySelector('.viz');
  if (viz) {
    let zt = 0;
    const later = () => { clearTimeout(zt); zt = setTimeout(syncZoomURL, 400); };
    ['wheel', 'mouseup', 'touchend', 'dblclick'].forEach((ev) => viz.addEventListener(ev, later, { passive: true }));
  }

  $('#loading').hidden = true;
}

init();
