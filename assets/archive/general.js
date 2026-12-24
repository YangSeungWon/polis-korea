// archive 총선 모드 — 254 지역구 + 비례 47석.
// 사용: Archive.general.render(ctx).

(function () {
  const { SIDO_ORDER, ssh, pcol, ptcol, mainParty, renderTrendSVG } = window.Archive;

  function propSg(meta) { return meta.proportionalSgTypecode || '7'; }

  function districtRaces(results, sg) {
    return (results?.races || []).filter((r) => r.scope === 'district' && r.sg_typecode === sg);
  }
  function propNationRace(results, propSgCode) {
    return (results?.races || []).find((r) => r.scope === 'nation' && r.sg_typecode === propSgCode);
  }

  // 정당별 의석 = 지역구 winner + 비례 의석. 지역구·비례를 분리해 반환(상세표·반원 공용).
  function computeSeatSplit(results, sgTypecode, propSgCode) {
    const dist = {}, prop = {};
    for (const r of districtRaces(results, sgTypecode)) {
      // 중선거구(9~12대 2인 당선) 대응 — won 후보 전원 카운트. won 없으면 최다득표 1명 fallback.
      const won = (r.candidates || []).filter((c) => c.won);
      const winners = won.length ? won
        : (r.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0)).slice(0, 1);
      for (const c of winners) { const p = mainParty(c.party); dist[p] = (dist[p] || 0) + 1; }
    }
    const propNat = propNationRace(results, propSgCode);
    if (propNat?.candidates) {
      for (const c of propNat.candidates) {
        const n = c.proportional_seats != null ? c.proportional_seats : (c.seats != null ? c.seats : null);
        if (n != null) prop[mainParty(c.party)] = (prop[mainParty(c.party)] || 0) + n;
      }
    }
    const total = {};
    for (const p of new Set([...Object.keys(dist), ...Object.keys(prop)])) total[p] = (dist[p] || 0) + (prop[p] || 0);
    return { dist, prop, total };
  }
  function computeSeats(results, sgTypecode, propSgCode) {
    return computeSeatSplit(results, sgTypecode, propSgCode).total;
  }

  function renderHero(ctx) {
    const { results, polls, exitData, meta, sgTypecode } = ctx;
    if (!results) return;
    const { total } = computeSeatSplit(results, sgTypecode, propSg(meta));
    const sorted = Object.entries(total).sort((a, b) => b[1] - a[1]);
    if (sorted.length === 0) return;
    const sc = document.getElementById('ar-scorecard');
    if (sc) sc.removeAttribute('hidden');
    // 히어로 = 의석 반원 헤드라인(전 정당). 정당별 지역구/비례 상세는 '의회 구성' 섹션 표로.
    if (sc && typeof renderParliamentChart === 'function' && !sc.querySelector('.ar-parliament')) {
      const totalSeats = sorted.reduce((s, [, n]) => s + n, 0);
      if (totalSeats > 0) {
        const pp = sorted.map(([party, seats]) => ({ party, seats, color: pcol(party) }));
        const legend = sorted.filter(([, n]) => n >= 1).slice(0, 8)
          .map(([party, seats]) => `<span class="ar-pl-leg"><span class="ar-pl-dot" style="background:${pcol(party)}" aria-hidden="true"></span><b>${seats}</b> ${party}</span>`).join('');
        // 히어로 섹션엔 id가 없고 4계열이 공용이라, 섹션이 아니라 **차트 host**를 찍는다.
        const merged = (propNationRace(results, propSg(meta))?.candidates || [])
          .filter(c => c.party && mainParty(c.party) !== c.party && (c.proportional_seats ?? c.seats) > 0)
          .map(c => `${mainParty(c.party)} 의석에 ${c.party} 비례 ${c.proportional_seats ?? c.seats}석 포함`);
        sc.dataset.mapHost = 'seats';
        sc.insertAdjacentHTML('afterbegin', `<div class="ar-parliament">`
          + renderParliamentChart(pp, totalSeats, 460, 210, { mode: 'dots' })  // 의석=점 하나(반원). 460폭이라 점이 또렷이 읽힘.
          + `<div class="ar-pl-total">${totalSeats}석</div>`
          + `<div class="ar-pl-legend">${legend}</div>`
          + (merged.length ? `<p class="ar-pl-note">${merged.join(" · ")}</p>` : "") + '</div>');
      }
    }
    const setText = (id, txt) => { const e = document.getElementById(id); if (e) e.textContent = txt; };
    let voters = 0, electors = 0;
    for (const r of districtRaces(results, sgTypecode)) {
      electors += r.electors || 0;
      // 옛 총선(14~16대)은 지역구 voters(투표수)가 없음 — 후보 득표합+무효로 보정(없으면 valid 근사).
      voters += r.voters
        || ((r.candidates || []).reduce((s, c) => s + (c.votes || 0), 0) + (r.invalid_votes || 0));
    }
    if (electors > 0) setText('ar-turnout', (voters / electors * 100).toFixed(1) + '%');
    // 박빙 — 1·2위 차이 5%p 미만 지역구
    let closeN = 0;
    for (const r of districtRaces(results, sgTypecode)) {
      const cs = (r.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0));
      if (cs.length >= 2 && cs[0].pct != null && cs[1].pct != null && cs[0].pct - cs[1].pct < 5) closeN++;
    }
    if (closeN > 0) {
      setText('ar-close-count', `${closeN}곳`);
      document.getElementById('ar-hm-close')?.removeAttribute('hidden');
    }
    if (polls?.length) {
      setText('ar-polls-count', polls.length.toLocaleString() + '건');
      document.getElementById('ar-hm-polls')?.removeAttribute('hidden');
    }
    const m = results._meta || {};
    const sourceLabel = m.source === 'wikipedia-ko-infobox' ? '위키'
      : (m.source === 'nec-live-portal' ? '잠정' : (m.is_final ? '확정' : '진행'));
    // 받은 날짜가 없으면 갱신일을 쓰지 않는다 — 선거일로 채우면 '1952년에 갱신'이 된다.
    setText('ar-status', `${sourceLabel} 결과` + window.Archive.updatedNote(m.fetched_at));
  }

  // '의회 구성' 섹션 — 반원은 히어로가 가지므로 여기선 정당별 지역구/비례/계 상세표(중복 제거).
  function renderParliament(ctx) {
    const { results, meta, sgTypecode } = ctx;
    if (!results) return;
    const { dist, prop, total } = computeSeatSplit(results, sgTypecode, propSg(meta));
    const rows = Object.keys(total).map((p) => ({ p, d: dist[p] || 0, pr: prop[p] || 0, t: total[p] }))
      .filter((r) => r.t >= 1)
      .sort((a, b) => b.t - a.t || b.pr - a.pr);
    if (!rows.length) return;
    // 데이터 체제별 3모드:
    //  split  지역구·비례 둘 다 (17대~)  → 정당/지역구/비례/계
    //  dist   지역구만, 비례 의석 없음    → 정당/지역구 당선
    //  total  지역구 없음, 정당 총합만(13~16대) → 정당/의석
    const hasDist = rows.some((r) => r.d > 0);
    const hasProp = rows.some((r) => r.pr > 0);
    const mode = hasDist && hasProp ? 'split' : (hasDist ? 'dist' : 'total');
    const sumD = rows.reduce((s, r) => s + r.d, 0);
    const sumP = rows.reduce((s, r) => s + r.pr, 0);
    const grand = rows.reduce((s, r) => s + r.t, 0);
    let head, cells, foot, note = '';
    if (mode === 'split') {
      head = '<span></span><span>정당</span><span>지역구</span><span>비례</span><span>계</span>';
      cells = (r) => `<span class="ar-parl-n">${r.d || '·'}</span><span class="ar-parl-n">${r.pr || '·'}</span><span class="ar-parl-n ar-parl-tot">${r.t}</span>`;
      foot = `<span class="ar-parl-n">${sumD}</span><span class="ar-parl-n">${sumP}</span><span class="ar-parl-n ar-parl-tot">${grand}</span>`;
    } else if (mode === 'dist') {
      head = '<span></span><span>정당</span><span>지역구 당선</span>';
      cells = (r) => `<span class="ar-parl-n ar-parl-tot">${r.d}</span>`;
      foot = `<span class="ar-parl-n ar-parl-tot">${sumD}</span>`;
      note = '비례대표는 정당 득표율만 기록 — 의석 배분 미집계. 지역구 당선만 표시.';
    } else {
      head = '<span></span><span>정당</span><span>의석</span>';
      cells = (r) => `<span class="ar-parl-n ar-parl-tot">${r.t}</span>`;
      foot = `<span class="ar-parl-n ar-parl-tot">${grand}</span>`;
      note = '정당별 총 의석만 기록 — 지역구·비례(전국구) 미분리.';
    }
    // 연합 명부는 본당에 합산하지 않는다 — 여러 정당 몫이 섞여 있어 한 당에 몰면
    // 다른 당 의석이 사라진다(더불어시민당 17석에 기본소득당·시대전환의 첫 의석이
    // 하나씩 있었다). 대신 **관계를 지우지도 않는다**: 어느 당의 명부였는지 밝힌다.
    // 그러지 않으면 '민주당이 163석뿐'으로 읽히는 새 오해가 생긴다.
    const COAL = (typeof COALITION_TO_MAIN !== 'undefined') ? COALITION_TO_MAIN : {};
    const coalRows = rows.filter((r) => COAL[r.p]);
    if (coalRows.length) {
      note = (note ? note + ' ' : '')
        + coalRows.map((r) => `${r.p}(${r.pr}석)은 ${COAL[r.p]}이 다른 정당·시민사회와 함께 낸 `
          + '연합 비례 명부다').join(' · ')
        + '. 당선자가 각자 자기 당으로 가므로 본당 의석에 더하지 않았다.';
    }
    const table = document.getElementById('ar-parliament-table');
    table.innerHTML = `<div class="ar-parl-table${mode === 'split' ? '' : ' two-col'}">
      <div class="ar-parl-thead">${head}</div>
      ${rows.map((r) => `<div class="ar-parl-trow">
        <span class="ar-parl-swatch" style="background:${pcol(r.p)}"></span>
        <span class="ar-parl-name">${r.p}</span>${cells(r)}
      </div>`).join('')}
      <div class="ar-parl-trow ar-parl-foot"><span></span><span class="ar-parl-name">합계</span>${foot}</div>
    </div>${note ? `<p class="ar-parl-note">${note}</p>` : ''}`;
    // 표 시맨틱 — div 그리드라 SR엔 평문. ARIA role로 행/열 구조 부여(레이아웃 CSS는 그대로).
    const grid = table.querySelector('.ar-parl-table');
    if (grid) {
      grid.setAttribute('role', 'table');
      grid.setAttribute('aria-label', '정당별 의석 분포');
      const thead = grid.querySelector('.ar-parl-thead');
      if (thead) { thead.setAttribute('role', 'row'); thead.querySelectorAll('span').forEach((s) => s.setAttribute('role', 'columnheader')); }
      grid.querySelectorAll('.ar-parl-trow').forEach((row) => {
        row.setAttribute('role', 'row');
        row.querySelectorAll('span').forEach((s) => {
          if (s.classList.contains('ar-parl-name')) s.setAttribute('role', 'rowheader');
          else s.setAttribute('role', 'cell');   // swatch 포함 — 빈 장식 셀도 열 정합 위해 cell
        });
      });
    }
    document.getElementById('ar-parliament').hidden = false;
  }

  function renderProportional(ctx) {
    const propNat = propNationRace(ctx.results, propSg(ctx.meta));
    if (!propNat?.candidates) return;
    const cands = (propNat.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0));
    const total = cands.reduce((s, c) => s + (c.votes || 0), 0) || 1;
    const top8 = cands.slice(0, 8);
    let html = '<div class="ar-nation-bars">';
    for (const c of top8) {
      const w = (c.votes / total) * 100;
      const col = pcol(c.party), tcol = ptcol(c.party);
      html += `<div class="ar-nation-row">
        <div class="ar-nation-name"><span style="color:${tcol};font-weight:700">${c.party}</span></div>
        <div class="ar-nation-bar"><span class="ar-nation-fill" style="width:${w.toFixed(2)}%;background:${col}"></span></div>
        <div class="ar-nation-pct">${fmtPct(c.pct, { digits: 2 })}</div>
        <div class="ar-nation-votes">${(c.votes || 0).toLocaleString()}표</div>
      </div>`;
    }
    html += '</div>';
    document.getElementById('ar-proportional-host').innerHTML = html;
    document.getElementById('ar-proportional').hidden = false;
    renderPropMap(ctx);
  }

  // 비례 시·도별 분포 — 대선과 동일하게 sidoProp(격자/dorling, 득표 비례). 정당투표의 지리적 분포.
  function renderPropMap(ctx) {
    const SP = window.Archive.sidoProp, SV = window.Archive.sidoView;
    if (!SP) return;
    const sidoRaces = (ctx.results?.races || []).filter(
      (r) => r.scope === 'sido' && r.sg_typecode === propSg(ctx.meta) && (r.candidates || []).length);
    const sec = document.getElementById('ar-proportional');
    if (sidoRaces.length < 4 || !sec) return;
    let host = document.getElementById('ar-prop-map');
    if (!host) {
      host = document.createElement('div');
      host.id = 'ar-prop-map'; host.className = 'ar-prop-map';
      host.innerHTML = '<h3 class="ar-subhead">시·도별 비례 득표</h3>'
        + '<div class="ar-prop-map-toggle"></div>';
      sec.appendChild(host);
    }
    const SM = window.Archive.sidoMap;
    const modes = [
      { key: 'grid', label: '격자', draw: (el) => SP.drawGrid(el, sidoRaces, {}) },
      { key: 'dorling', label: '원형', draw: (el) => SP.drawDorling(el, sidoRaces, {}) },
    ];
    // 균등(시도 1위 hex 격차명도)·지도(geo) — 선두 정당. 대선 시도와 동형(1위 가족). 격자 default 유지차 뒤에.
    if (SV?.drawSidoWinnerHex) modes.push({ key: 'hex', label: '균등', draw: (el) => SV.drawSidoWinnerHex(el, sidoRaces) });
    if (SM?.draw) modes.push({ key: 'map', label: '지도', draw: (el) => SM.draw(el, sidoRaces, { margin: true, n: ctx?.meta?.electionN, kind: ctx?.meta?.electionKind }) });
    if (SV?.mount) SV.mount(host.querySelector('.ar-prop-map-toggle'), modes, null, { hostKey: 'prop' });
    else SP.drawGrid(host.querySelector('.ar-prop-map-toggle'), sidoRaces, {});
  }

  function renderDistricts(ctx) {
    const drs = districtRaces(ctx.results, ctx.sgTypecode);
    if (!drs.length) return;
    const bySido = {};
    for (const r of drs) (bySido[r.sido || '기타'] = bySido[r.sido || '기타'] || []).push(r);
    const host = document.getElementById('ar-districts-host');
    let html = '';
    for (const sido of SIDO_ORDER) {
      const list = bySido[sido];
      if (!list?.length) continue;
      html += `<div class="ar-dist-block"><h3 class="ar-dist-sido">${ssh(sido)} <span class="ar-dist-count">${list.length}곳</span></h3><div class="ar-dist-rows">`;
      list.sort((a, b) => (a.district || a.sigungu || '').localeCompare(b.district || b.sigungu || ''));
      for (const r of list) {
        const cands = (r.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0));
        const top = cands[0], second = cands[1];
        if (!top) continue;
        const col = pcol(top.party), tcol = ptcol(top.party);
        const margin = second ? (top.pct - second.pct) : null;
        const name = r.district || r.sigungu || '?';
        html += `<div class="ar-dist-row" style="border-left:3px solid ${col}">
          <span class="ar-dist-name">${name}</span>
          <span class="ar-dist-cand" style="color:${tcol};font-weight:700">${top.name}</span>
          <span class="ar-dist-meta">${fmtPct(top.pct, { digits: 1 })}${margin != null ? ` <span style="color:var(--ink-mute)">+${margin.toFixed(1)}</span>` : ''}</span>
        </div>`;
      }
      html += '</div></div>';
    }
    host.innerHTML = html;
    document.getElementById('ar-districts').hidden = false;
  }

  // 의석 예측 vs 실제 — 22대형 출구조사 (방송사별 정당 의석 범위).
  function renderExitPoll(ctx) {
    const { exitData, results, meta, sgTypecode } = ctx;
    if (!exitData?.sources) {
      // 결과·시도별 dict 형태 source가 있으면 pres 함수 fallback.
      if (exitData?.sources) window.Archive.pres.renderExitPoll(ctx);
      return;
    }
    const now = new Date();
    const seatBlocks = exitData.sources.filter((ep) => {
      const qa = ep.quote_after ? new Date(ep.quote_after) : null;
      if (qa && now < qa) return false;
      return ep.seats && Object.keys(ep.seats).length > 0;
    });
    if (!seatBlocks.length) {
      // 권역별 (results dict) source가 있으면 pres 함수 호출.
      const regionBlocks = exitData.sources.some((ep) => ep.results && Object.keys(ep.results).length);
      if (regionBlocks) window.Archive.pres.renderExitPoll(ctx);
      return;
    }
    const actualSeats = results ? computeSeats(results, sgTypecode, propSg(meta)) : {};
    // 공통 의석 스케일 — 모든 방송사·정당의 예측 max·실제 중 최대(20 단위 올림). 막대 비교 가능하게.
    let maxScale = 0;
    for (const ep of seatBlocks) for (const [p, range] of Object.entries(ep.seats)) {
      maxScale = Math.max(maxScale, range.max || 0, actualSeats[p] || 0);
    }
    maxScale = Math.max(20, Math.ceil(maxScale / 20) * 20);
    const host = document.getElementById('ar-exitpoll-grid');
    for (const ep of seatBlocks) {
      const card = document.createElement('div');
      card.className = 'ar-exit-block';
      // 적중률 — 실제가 예측 [min, max] 범위 안에 들어오나
      let hits = 0, tot = 0;
      for (const [party, range] of Object.entries(ep.seats)) {
        const actual = actualSeats[party];
        if (actual == null) continue;
        tot += 1;
        if (actual >= range.min && actual <= range.max) hits += 1;
      }
      const stats = tot ? `<span class="ar-exit-hitrate">${hits}/${tot} 범위 적중</span>` : '';
      card.innerHTML = `<h3 class="ar-exit-source">${ep.name || ep.key}${stats}</h3>`;
      // 의석 덤벨 — 정당별 예측 범위(막대) + 실제 의석(●). 대선/지선 시도 덤벨과 같은 시각 언어.
      const chart = document.createElement('div');
      chart.className = 'ar-exit-dumbbell';
      for (const [party, range] of Object.entries(ep.seats)) {
        const col = pcol(party);
        const actual = actualSeats[party];
        const hit = actual != null && actual >= range.min && actual <= range.max;
        const sat = range.satellite ? ` <span class="ar-seat-sat">+${range.satellite}</span>` : '';
        const predText = range.min === range.max ? `${range.min}` : `${range.min}~${range.max}`;
        const lo = (range.min / maxScale) * 100, hi = (range.max / maxScale) * 100;
        const ap = actual != null ? (actual / maxScale) * 100 : null;
        const row = document.createElement('div');
        row.className = 'ar-seatbar-row ' + (actual != null ? (hit ? 'is-hit' : 'is-miss') : '');
        row.innerHTML = `
          <span class="ar-seatbar-party" style="color:${ptcol(party)}">${party}${sat}</span>
          <div class="ar-seatbar-track" title="예측 ${predText}석${actual != null ? ' · 실제 ' + actual + '석' : ''}">
            <div class="ar-seatbar-range" style="left:${lo.toFixed(1)}%;width:${Math.max(hi - lo, 0.8).toFixed(1)}%;background:${col}"></div>
            ${ap != null ? `<div class="ar-seatbar-dot" style="left:${ap.toFixed(1)}%;background:${col}"></div>` : ''}
          </div>
          <span class="ar-seatbar-nums">${predText}석${actual != null ? ` <b>→ ${actual}</b> ${hit ? '✓' : '✗'}` : ''}</span>`;
        chart.appendChild(row);
      }
      card.appendChild(chart);
      host.appendChild(card);
    }
    document.getElementById('ar-exitpoll').hidden = false;
  }

  function renderTrend(ctx) {
    const { polls } = ctx;
    if (!polls?.length) return;
    const partyPolls = polls.filter((p) => p.metric_type === '정당지지');
    if (!partyPolls.length) return;
    const byParty = new Map();
    for (const p of partyPolls) {
      for (const c of (p.candidates || [])) {
        const pty = c.party || c.name;
        if (!pty || c.pct == null) continue;
        if (!byParty.has(pty)) byParty.set(pty, { party: pty, points: [] });
        byParty.get(pty).points.push({ d: p.period_end || p.period_start, pct: c.pct });
      }
    }
    const top = Array.from(byParty.values()).sort((a, b) => b.points.length - a.points.length).slice(0, 6);
    if (!top.length) return;
    const series = top.map((c) => ({ label: c.party, color: pcol(c.party), points: c.points }));
    const host = document.getElementById('ar-trend-host');
    if (renderTrendSVG(host, series, { yMin: 50, yStep: 10 })) {
      document.getElementById('ar-polls-trend').hidden = false;
    }
  }

  // 지역구 의석 — 시도별 의석 spiral 지도. 각 시도 = N개 1석 hex(정당색): 규모(hex 수)·분포(색)
  // 둘 다 표현(시도 단위 승자독식 왜곡 없음). 권역 격자 seed → Archive.packClusters로 크기대로 가변
  // 간격 packing(작은 권역 가까이) → 균일 간격 낭비 제거해 hex 크게. #ar-parliament 뒤 동적 주입.
  function renderGeneralHex(ctx) {
    const { results } = ctx;
    const drs = (results?.races || []).filter((r) => r.scope === 'district');
    if (!drs.length || typeof SIDO_HEX_LAYOUT !== 'object') return;
    const canon = (typeof canonSido === 'function') ? canonSido : (x) => x;
    const bySido = {};
    for (const r of drs) {
      const won = (r.candidates || []).filter((c) => c.won);
      const winners = won.length ? won
        : (r.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0)).slice(0, 1);
      const sd = canon(r.sido || '기타');
      const m = (bySido[sd] = bySido[sd] || {});
      for (const c of winners) { const p = mainParty(c.party); m[p] = (m[p] || 0) + 1; }
    }
    if (!Object.keys(bySido).length) return;
    let sec = document.getElementById('ar-general-hex');
    if (!sec) {
      const anchor = document.getElementById('ar-parliament');
      if (!anchor || !anchor.parentElement) return;
      sec = document.createElement('section');
      sec.className = 'ar-section';
      sec.id = 'ar-general-hex';
      sec.innerHTML = '<h2 class="ar-section-title">지역구 의석 — 시도별'
        + '<span class="info-i" tabindex="0" role="button" aria-label="설명">i<span class="info-pop">한 칸이 지역구 1석입니다.</span></span></h2>'
        + '<div class="ar-genhex-toggle"></div><div class="ar-genhex-legend ch-leg-row"></div>';
      anchor.parentElement.insertBefore(sec, anchor.nextSibling);
    }
    const toggleHost = sec.querySelector('.ar-genhex-toggle');
    const SC = window.Archive.sidoCluster;
    const modes = [
      { key: 'hex', label: '균등', draw: (el) => SC.drawHex(el, bySido) },
      { key: 'dorling', label: '원형', draw: (el) => SC.drawDorling(el, bySido) },
    ];
    // 투표율 — 선거구를 시도로 합산(투표수·선거인수)해 pseudo-race로 시도별 투표율 hex 렌더.
    const SV = window.Archive.sidoView;
    if (SV && typeof SV.drawTurnout === 'function') {
      const agg = {};
      for (const r of drs) {
        const sd = canon(r.sido || '기타');
        const a = (agg[sd] = agg[sd] || { sido: sd, electors: 0, voters: 0 });
        a.electors += r.electors || 0; a.voters += r.voters || r.voted || 0;
      }
      const pseudo = Object.values(agg).filter((a) => a.electors > 0 && a.voters > 0);
      if (pseudo.length) {
        const geo = { n: ctx?.meta?.electionN, kind: ctx?.meta?.electionKind };   // 회차별 시도 경계
        modes.push({ key: 'turnout', label: '투표율', draw: (el) => SV.drawTurnout(el, pseudo) });
        if (SV.drawTurnoutGeo) modes.push({ key: 'turnout-map', label: '투표율 지도', draw: (el) => SV.drawTurnoutGeo(el, pseudo, geo) });
      }
    }
    if (window.Archive.sidoView && typeof window.Archive.sidoView.mount === 'function') {
      window.Archive.sidoView.mount(toggleHost, modes, null, { turnoutTitle: '투표율 — 시도별', hostKey: 'sidoseat' });
    }
    else SC.drawHex(toggleHost, bySido);
    const partyTotal = {};
    for (const sd of Object.keys(bySido)) for (const [p, c] of Object.entries(bySido[sd])) partyTotal[p] = (partyTotal[p] || 0) + c;
    const legend = sec.querySelector('.ar-genhex-legend');
    if (legend) {
      legend.innerHTML = Object.entries(partyTotal).sort((a, b) => b[1] - a[1]).slice(0, 8)
        .map(([p, n]) => `<span class="ch-leg" style="color:${ptcol(p)}"><b>${n}</b> ${p}</span>`).join(' · ');
    }
  }


  // 회차별 여론조사 vs 실제 페이지 (/polls/{id}/) CTA — 폴 페이지 있는 총선만(core가 ctx.pollPageExists 판정).
  function renderPollsLink(ctx) {
    if (!ctx.pollPageExists) return;
    const host = document.getElementById('ar-polls-link-host');
    if (!host) return;
    const n = (ctx.polls || []).length;
    host.innerHTML = `
      <div class="ar-polls-link-card">
        <div class="ar-polls-link-stat">${n ? `여론조사 <b>${n}건</b>` : '여론조사와 실제 결과'}</div>
        <div class="ar-polls-link-note">선거 전 정당 지지율 조사와 실제 득표를 나란히 봅니다.</div>
        ${document.querySelector(`#ar-polls-link a[href="/polls/${ctx.meta.id}/"]`) ? '' : `<a class="ar-polls-link-cta" href="/polls/${ctx.meta.id}/">여론조사와 실제 비교 →</a>`}
      </div>`;
    document.getElementById('ar-polls-link').hidden = false;
  }

  // 지역구 선거구별 1위 맵 — 균등(hex, drawDistrictHex)/지도(geo, districtMap). 승자독식 1명 = flat 정당색.
  async function renderDistrictMap(ctx) {
    const n = ctx && ctx.meta && ctx.meta.electionN;
    if (n == null || !(window.Archive.sidoView && window.Archive.sidoView.mount)) return;
    const canon = (typeof canonSido === 'function') ? canonSido : (x) => x;
    const races = ((ctx.results && ctx.results.races) || []).filter((r) => r.scope === 'district' && (r.candidates || []).length);
    if (races.length < 10) return;
    const layout = await fetch(`data/geo/district_hex_${n}.json`).then((r) => r.json()).catch(() => null);
    const hasHex = !!(layout && layout.length && typeof drawDistrictHex === 'function');
    const hasGeo = !!window.Archive.districtMap;
    if (!hasHex && !hasGeo) return;
    const byKey = {};
    for (const r of races) byKey[`${canon(r.sido)}|${r.district || r.name || ''}`] = r;
    const resultFn = (sido, name) => byKey[`${canon(sido)}|${name}`] || null;
    const anchor = document.getElementById('ar-general-hex') || document.getElementById('ar-proportional') || document.getElementById('ar-parliament');
    if (!anchor || !anchor.parentElement) return;
    let sec = document.getElementById('ar-district-map');
    if (!sec) {
      sec = document.createElement('section'); sec.className = 'ar-section'; sec.id = 'ar-district-map';
      sec.innerHTML = '<h2 class="ar-section-title">지역구 선거구별 1위'
        + '<span class="info-i" tabindex="0" role="button" aria-label="설명">i<span class="info-pop">선거구마다 당선자의 정당색입니다. 균등은 모든 선거구를 같은 크기로 그립니다.</span></span></h2>'
        + '<div class="ar-district-map-toggle"></div>';
      anchor.parentElement.insertBefore(sec, anchor.nextSibling);
    }
    const modes = [];
    if (hasHex) modes.push({ key: 'hex', label: '균등', draw: (el) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'district-hex-svg'); el.innerHTML = ''; el.appendChild(svg);
      drawDistrictHex(svg, layout, resultFn, {});
      svg.removeAttribute('height');   // drawDistrictHex의 인라인 height:100%가 auto-height 컨테이너서 0 붕괴 → viewBox 비율로
    } });
    if (hasGeo) modes.push({ key: 'map', label: '지도', draw: (el) => window.Archive.districtMap.draw(el, { n, races }) });
    // 투표율 — 같은 선거구 hex를 정당색 대신 teal 그라데이션으로(자료 축이 다른 별 탭).
    // 근사하지 않는다: electors·voters가 둘 다 실측인 선거구만 칠하고, 나머지는 no-data로 둔다.
    const turnout = buildDistrictTurnout(layout, byKey);
    if (turnout) {
      if (hasHex) modes.push(turnout.hexMode);
      if (hasGeo) modes.push(turnout.geoMode(n, races));
    }
    if (modes.length) {
      window.Archive.sidoView.mount(sec.querySelector('.ar-district-map-toggle'), modes, null, {
        hostKey: 'district',
        turnoutTitle: '지역구 선거구별 투표율',
        turnoutCaption: '투표수를 선거인 수로 나눈 값입니다. 진할수록 높습니다.',
      });
    }
  }

  // 9~12대 중선거구 이름은 '제1선거구(춘천시·춘성군·화천군·양구군·철원군)' 꼴 — hex 한 칸에
  // 들어가지 않는다. 1위 탭은 이 칸에 당선인 이름을 쓰지만 투표율 탭엔 후보가 없으므로,
  // 레이아웃이 가진 시군구 목록에서 대표 하나(+ 더 있으면 '+')로 줄인다.
  function districtCellLabel(cell) {
    // '제1선거구(춘천시·춘성군…)'·'제주도선거구(제주시·…)' 둘 다 — 괄호 안이 실제 지역명이다.
    const m = /선거구\((.+)\)$/.exec(cell.name || '');
    if (!m) return null;
    const sgg = (cell.sigungus && cell.sigungus.length) ? cell.sigungus : m[1].split(/[·,]/);
    if (!sgg.length) return null;
    const head = sgg[0].trim().replace(/[갑을병정무]$/, '').replace(/(시|군|구)$/, '');
    return head + (sgg.length > 1 ? '+' : '');
  }

  // 선거구 투표율 탭 — 데이터가 부족하면 null(탭 자체를 안 만든다).
  function buildDistrictTurnout(layout, byKey) {
    const canon = (typeof canonSido === 'function') ? canonSido : (x) => x;
    const pctOf = (cell) => {
      const r = byKey[`${canon(cell.sido)}|${cell.name}`];
      if (!r) return null;
      const el = r.electors || 0, vt = r.voters ?? r.voted ?? 0;
      // 후보 득표합으로 투표수를 추정하지 않는다 — 무효표가 빠져 투표율이 낮게 나오고,
      // 실측 선거구와 한 스케일에 섞이면 지역차가 아니라 자료 출처 차이가 색이 된다.
      return el > 0 && vt > 0 ? (vt / el) * 100 : null;
    };
    // 조랭이떡(중선거구)은 한 선거구가 두 칸 — 값은 같으니 lo/hi 계산에선 선거구 단위로 센다.
    const seen = new Set(), vals = [];
    for (const cell of layout) {
      const key = `${canon(cell.sido)}|${cell.name}`;
      if (seen.has(key)) continue;
      const v = pctOf(cell);
      if (v != null) { seen.add(key); vals.push(v); }
    }
    if (vals.length < 10) return null;
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const A = window.Archive;
    const color = A.turnout?.color || (() => '#88a');
    const stops = A.turnout?.stops || [[196, 224, 216], [78, 163, 145], [10, 74, 66]];
    // 범례는 균등·지도가 같은 문장을 쓴다 — 두 방식이 같은 스케일임을 화면이 말해야 한다.
    const legendEl = (n) => {
      const ramp = `rgb(${stops[0]}), rgb(${stops[1]}), rgb(${stops[2]})`;
      const leg = document.createElement('div');
      leg.className = 'ar-turnout-legend';
      leg.innerHTML = `<span>${lo.toFixed(1)}%</span><span class="ar-turnout-bar" style="background:linear-gradient(90deg,${ramp})"></span>`
        + `<span>${hi.toFixed(1)}%</span><span class="ar-turnout-range">이 선거 최저–최고 · ${n}개 선거구</span>`;
      return leg;
    };
    const raceTurnout = (r) => {
      const el = r.electors || 0, vt = r.voters ?? r.voted ?? 0;
      return el > 0 && vt > 0 ? (vt / el) * 100 : null;
    };
    const hexMode = {
      key: 'turnout',
      label: '투표율',
      draw: (el) => {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        // 클래스는 turnout-map이 아니라 district-turnout — 총선 페이지엔 시도 투표율 hex도 있어
        // 같은 키가 되면 og/공유가 서로를 덮어쓴다(둘은 입도가 다른 별개 지도다).
        svg.setAttribute('class', 'district-hex-svg district-turnout');
        el.innerHTML = ''; el.appendChild(svg);
        drawDistrictHex(svg, layout, () => null, {
          fillOf: (_res, cell) => { const v = pctOf(cell); return v == null ? null : color(v, lo, hi); },
          labelOf: districtCellLabel,
          titleOf: (cell) => {
            const v = pctOf(cell);
            return `${cell.sido} ${cell.name} · ${v != null ? '투표율 ' + v.toFixed(1) + '%' : '데이터 없음'}`;
          },
        });
        svg.removeAttribute('height');   // 결과 탭과 동일 — 인라인 height:100%가 auto-height서 0 붕괴
        el.appendChild(legendEl(vals.length));
      },
    };
    // 같은 값을 실제 선거구 경계로. 그라데이션이라 승자독식 단색 금지에 걸리지 않는다.
    const geoMode = (n, races) => ({
      key: 'turnout-map',
      label: '투표율 지도',
      draw: (el) => window.Archive.districtMap.draw(el, {
        n, races, range: [lo, hi],   // 균등 hex와 같은 자 — 탭을 오가도 색이 같은 뜻
        valueFn: raceTurnout, valueLabel: (v) => `투표율 ${v.toFixed(1)}%`,
      }).then((geom) => { if (geom) el.appendChild(legendEl(geom.shown)); }),
    });
    return { hexMode, geoMode };
  }

  window.Archive.general = {
    render(ctx) {
      // 254 지역구·정당지지 추이는 /history.html에서 시각화로 더 강력
      renderHero(ctx);
      renderParliament(ctx);
      renderGeneralHex(ctx);
      renderProportional(ctx);
      renderDistrictMap(ctx);
      renderExitPoll(ctx);   // 코어 단계엔 exitData=null → 스킵
    },
    // 2차 데이터(여론조사 건수·출구조사) 도착 후 — 코어 섹션 재렌더 안 함.
    renderDeferred(ctx) {
      renderHero(ctx);       // 여론조사 건수 갱신 (setText·차트 가드라 idempotent)
      renderExitPoll(ctx);
      renderPollsLink(ctx);
    },
  };
})();
