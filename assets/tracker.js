// tracker.js — 선거에 안 묶이는 상시 지표 연속 시계열.
//   ① 대통령 국정수행 평가(여러 기관) — 긍정/부정 + 임기 band.
//   ② 정당지지 연속(aggregated_*.json metric_type='정당지지' & 전국) — 주요정당 라인.
//   ③ 차기 대선주자 선호(다자대결).  ③-c 장래 지도자 자유응답(한국갤럽 self, gallup_leaders.json).
// parties.js(partyColor)·utils.js(PARTY_SHORT)·poll-stats.js(kernelSmooth) 의존.
(function () {
  'use strict';

  const PRES = [
    { name: '박근혜', a: '2013-02-25', b: '2017-03-10' },
    { name: '문재인', a: '2017-05-10', b: '2022-05-09' },
    { name: '윤석열', a: '2022-05-10', b: '2025-04-04' },
    { name: '이재명', a: '2025-06-04', b: '2030-12-31' },
  ];
  const POS = '#1f7a4d', NEG = '#c0392b';
  // 정당과 국정평가 모두 본문용 명도 대비 보정을 쓴다.
  const legible = _textLegible;
  let _rerender = null;
  function _onThemeChange() { if (_rerender) _rerender(); }
  new MutationObserver(_onThemeChange).observe(document.documentElement,
    { attributes: true, attributeFilter: ['data-theme'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', _onThemeChange);
  const AGG_FILES = ['19pres', '20pres', '21pres', '20th', '21st', '22nd', '7th', '8th', 'etc', 'gallup']
    .map((s) => `data/polls/aggregated_${s}.json`);
  const CANON = { '민주당': '더불어민주당', '국힘': '국민의힘', '국민의 힘': '국민의힘' };
  const NON_PARTY = new Set(['무소속', '없음', '기타', '무당층', '지지정당없음', '기타정당', '지지정당 없음']);

  // 한 조사의 candidates → [{party(canon), pct}]. 핵심 보정: '더불어민주당'이 명시된 조사에
  // 별도 '민주당'(1~8%)이 또 있으면 그건 열린민주당 등 군소의 split-header 오라벨이므로
  // 더불어민주당으로 합치지 않음(그대로 두면 CANON이 합쳐 더불어민주당 추세를 끌어내림).
  function cleanCands(poll) {
    const cs = (poll.candidates || []).filter((c) => c.pct != null && c.party);
    const hasDLP = cs.some((c) => c.party === '더불어민주당');
    const out = [];
    for (const c of cs) {
      if (c.party === '민주당' && hasDLP) continue;  // 오라벨 군소 — 제외
      out.push({ party: CANON[c.party] || c.party, pct: c.pct });
    }
    return out;
  }
  const ms = (d) => Date.parse(d);
  const ym = (d) => d.slice(0, 7);

  // ---- 공통 축 ----
  // 기간은 그리는 범위만 바꾼다. 추세 계산과 원본 CSV에는 전체 조사를 쓴다.
  const recent = { 'tk-approval': true, 'tk-party': true };
  function startDate(first, last, id) {
    if (!recent[id]) return first;
    const d = new Date(last);
    d.setUTCFullYear(d.getUTCFullYear() - 1);
    return Math.max(first, +d);
  }
  const chartWidth = id => recent[id]
    ? Math.max(280, Math.min(960, document.getElementById(id).clientWidth)) : 960;

  function gridAxes(W, H, P, tMin, tMax, yMax, yStep, xOf, yOf, opts = {}) {
    let g = '';
    for (let v = 0; v <= yMax; v += yStep) {
      const y = yOf(v);
      g += `<line x1="${P.l}" y1="${y.toFixed(1)}" x2="${W - P.r}" y2="${y.toFixed(1)}" stroke="var(--rule,#e6e9ef)" stroke-width="0.5"/>`;
      g += `<text x="${P.l - 6}" y="${(y + 3).toFixed(1)}" font-size="14" fill="var(--ink-soft,#39465a)" text-anchor="end">${v}</text>`;
    }
    if (opts.noYears) return g;   // 차기주자: 연도선은 클러스터별 라벨로 별도 처리
    if (opts.recent) {
      const count = Math.max(2, Math.floor((W - P.l - P.r) / 78));
      for (let i = 0; i <= count; i++) {
        const t = tMin + (tMax - tMin) * i / count;
        const x = xOf(t).toFixed(1);
        const label = fmtD(t).slice(2, 7).replace('-', '.');
        g += `<line x1="${x}" x2="${x}" y1="${P.t}" y2="${H - P.b}" stroke="var(--rule)" stroke-dasharray="2 3"/>`;
        g += `<text x="${x}" y="${H - 6}" font-size="14" fill="var(--ink-soft)" text-anchor="middle">${label}</text>`;
      }
      return g;
    }
    const y0 = new Date(tMin).getFullYear(), y1 = new Date(tMax).getFullYear();
    for (let yr = y0; yr <= y1; yr++) {
      const t = Date.parse(`${yr}-01-01`);
      if (t < tMin || t > tMax) continue;
      const x = xOf(t);
      g += `<line x1="${x.toFixed(1)}" y1="${P.t}" x2="${x.toFixed(1)}" y2="${H - P.b}" stroke="var(--rule,#e6e9ef)" stroke-width="0.4" stroke-dasharray="2 3"/>`;
      g += `<text x="${x.toFixed(1)}" y="${H - P.b + 14}" font-size="14" fill="var(--ink-soft,#39465a)" text-anchor="middle">${yr}</text>`;
    }
    return g;
  }

  // 차트 래핑: 본문 svg를 가로 스크롤 컨테이너에 + 모바일용 Y축 고정 오버레이.
  // 그리는 쪽이 자기 이름을 말한다. 차트 컨테이너에 붙이면 그 안의 svg.tk-body가 잡힌다.
  function declareHost(id, token) {
    const el = document.getElementById(id);
    if (el) el.dataset.mapHost = token;
  }

  // 데스크톱은 CSS에서 오버레이 숨김 → 본문 svg 자체 Y축 사용(현행과 동일).
  function wrapChart(W, H, P, yMax, yStep, yOf, inner, aria) {
    let ax = `<rect x="0" y="0" width="${P.l}" height="${H}" fill="var(--bg,#fff)"/>`;
    for (let v = 0; v <= yMax; v += yStep) {
      ax += `<text x="${P.l - 6}" y="${(yOf(v) + 3).toFixed(1)}" font-size="14" fill="var(--ink-soft,#39465a)" text-anchor="end">${v}</text>`;
    }
    return `<svg class="tk-axisfix" viewBox="0 0 ${P.l} ${H}" preserveAspectRatio="xMaxYMid meet" aria-hidden="true">${ax}</svg>`
      + `<div class="tk-scroll"><svg class="tk-body" viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${aria}">${inner}</svg></div>`;
  }

  const pathOf = (pts, xOf, yOf) =>
    pts.map((p, i) => `${i ? 'L' : 'M'}${xOf(p.t).toFixed(1)},${yOf(p.v).toFixed(1)}`).join(' ');

  // 평활·house effect — assets/poll-stats.js 공유 모듈 사용.
  const kernelSmooth = (pts, bwDays) => PollStats.kernelSmooth(pts, bwDays);
  const houseEffects = (pts) => PollStats.houseEffects(pts, { bwDays: 30, shrinkK: 10, minN: 3 });  // 아래 lean 표 전용

  // 개별 점(=특정 1개 조사) 호버 시 인용공표 참조 한 줄. 클릭하면 그 조사 NESDC 등록페이지로.
  // (점 단독 노출은 '추세'보다 단독 인용에 가까워 조사기관·일시 + 심의위 참조를 함께 표기.)
  const srcLine = (su) => `<br><span class="tk-tip-src">중앙선거여론조사심의위원회 등록${su ? ' (누르면 원자료)' : ''}</span>`;

  // ===== 인터랙션: hover 툴팁 (차트별 점 좌표 저장 → 최근접 점 표시) =====
  const HOVER = {};  // chartId → [{x,y,tip,color,su}]
  function tipEl() {
    let t = document.getElementById('tk-tip');
    if (!t) { t = document.createElement('div'); t.id = 'tk-tip'; document.body.appendChild(t); }
    return t;
  }
  function attachHover(id) {
    const host = document.getElementById(id);
    const svg = host && host.querySelector('svg.tk-body');
    const pts = HOVER[id];
    if (!svg || !pts || !pts.length) return;
    const tip = tipEl();
    const nearest = (e) => {
      const ctm = svg.getScreenCTM();
      if (!ctm) return null;
      const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
      let best = null, bd = 20 * 20;
      for (const q of pts) {
        const dx = q.x - pt.x, dy = q.y - pt.y, d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = q; }
      }
      return best;
    };
    const move = (e) => {
      const best = nearest(e);
      if (best) {
        tip.style.display = 'block';
        tip.innerHTML = `<span class="tk-tip-dot" style="background:${best.color}"></span>${best.tip}`;
        tip.style.left = Math.max(6, Math.min(innerWidth - tip.offsetWidth - 6, e.clientX + 14)) + 'px';
        tip.style.top = Math.max(6, Math.min(innerHeight - tip.offsetHeight - 6, e.clientY + 12)) + 'px';
        svg.style.cursor = best.su ? 'pointer' : 'default';
      } else { tip.style.display = 'none'; svg.style.cursor = 'default'; }
    };
    svg.addEventListener('mousemove', move);
    svg.addEventListener('mouseleave', () => { tipEl().style.display = 'none'; svg.style.cursor = 'default'; });
    // 점 클릭 → 그 조사 NESDC 등록페이지(원자료). 인용공표 '그 밖의 사항은 심의위 홈페이지 참조' 동선.
    svg.addEventListener('click', (e) => {
      const best = nearest(e);
      if (best && best.su) window.open(best.su, '_blank', 'noopener');
    });
  }
  const fmtD = (t) => new Date(t).toISOString().slice(0, 10);

  // ===== ① 국정평가 =====
  function renderApproval(records) {
    if (!records.length) return `<div class="tk-empty">${emptyText('데이터 없음')}</div>`;
    const houseOf = {};   // house effect는 아래 표로만 노출 — 추세선엔 미적용(원자료 그대로).
    const W = chartWidth('tk-approval'), H = W < 600 ? 286 : 360;
    const P = { l: 38, r: 44, t: 28, b: 26 };
    const tMax = Math.max(...records.map((r) => ms(r.period_end)));
    const tMin = startDate(Math.min(...records.map(r => ms(r.period_end))), tMax, 'tk-approval');
    const yMax = 100;
    const xOf = (t) => P.l + (t - tMin) / (tMax - tMin || 1) * (W - P.l - P.r);
    const yOf = (v) => P.t + (1 - v / yMax) * (H - P.t - P.b);

    // 대통령 임기 band (범위 내 clip) + 라벨
    let bands = '';
    PRES.forEach((p, i) => {
      const a = Math.max(ms(p.a), tMin), b = Math.min(ms(p.b), tMax);
      if (b <= a) return;
      const x0 = xOf(a), x1 = xOf(b);
      bands += `<rect x="${x0.toFixed(1)}" y="${P.t}" width="${(x1 - x0).toFixed(1)}" height="${H - P.t - P.b}" fill="${i % 2 ? 'var(--ink)' : 'transparent'}" opacity="${i % 2 ? 0.03 : 0}"/>`;
      if (x1 - x0 > 46) bands += `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${P.t - 12}" font-size="14" font-weight="700" fill="var(--ink-soft,#5b6573)" text-anchor="middle">${p.name}</text>`;
      bands += `<line x1="${x0.toFixed(1)}" y1="${P.t}" x2="${x0.toFixed(1)}" y2="${H - P.b}" stroke="var(--rule-strong,#c4c9d2)" stroke-width="0.6"/>`;
    });

    // 긍정·부정 — 개별 조사 점(옅게) + 대통령별 평활 추세선(다기관 통합, house effect 완화).
    const grid = gridAxes(W, H, P, tMin, tMax, yMax, 20, xOf, yOf, { recent: recent['tk-approval'] });
    HOVER['tk-approval'] = [];
    function lineFor(key, color) {
      color = legible(color);
      let body = '';
      const house = houseOf[key] || {};
      const klabel = key === 'positive' ? '긍정' : '부정';
      for (const p of PRES) {
        const pts = records.filter((r) => r.subject === p.name && r[key] != null)
          .map((r) => ({ t: ms(r.period_end), v: r[key] - (house[r.agency] || 0), ag: r.agency, su: r.source_url }));
        if (!pts.length) continue;
        for (const r of pts) {
          if (r.t < tMin) continue;
          body += `<circle cx="${xOf(r.t).toFixed(1)}" cy="${yOf(r.v).toFixed(1)}" r="1.2" fill="${color}" opacity="0.2"/>`;
          HOVER['tk-approval'].push({ x: xOf(r.t), y: yOf(r.v), color, su: r.su, tip: `${p.name} ${klabel} <b>${r.v.toFixed(1)}%</b><br>${r.ag || ''} · ${fmtD(r.t)}${srcLine(r.su)}` });
        }
        const segs = kernelSmooth(pts, 30).map(seg => seg.filter(p => p.t >= tMin)).filter(seg => seg.length);
        for (const seg of segs) {
          if (seg.length >= 2) body += `<path d="${pathOf(seg, xOf, yOf)}" fill="none" stroke="${color}" stroke-width="2" stroke-opacity="0.95"/>`;
        }
        const tail = segs[segs.length - 1];
        const last = tail && tail[tail.length - 1];
        if (last) {
          body += `<circle cx="${xOf(last.t).toFixed(1)}" cy="${yOf(last.v).toFixed(1)}" r="2.6" fill="${color}"/>`;
          body += `<text x="${(xOf(last.t) + 4).toFixed(1)}" y="${(yOf(last.v) + 3).toFixed(1)}" font-size="14" fill="${color}" font-weight="700">${Math.round(last.v)}%</text>`;
        }
      }
      return body;
    }
    const lines = lineFor('positive', POS) + lineFor('negative', NEG);
    return wrapChart(W, H, P, yMax, 20, yOf, `${bands}${grid}${lines}`, '대통령 국정수행 평가 추이');
  }

  // ===== ② 정당지지 =====
  function renderPartySupport(polls) {
    const hoverKey = 'tk-party', title = '정당 지지도 추이';
    // 개별 조사 점(전국) — party -> [{t,v,ag}]
    const byParty = {};
    for (const p of polls) {
      if (!p.period_end || !p.candidates) continue;
      const t = ms(p.period_end);
      if (!isFinite(t)) continue;
      for (const c of cleanCands(p)) {
        (byParty[c.party] ||= []).push({ t, v: c.pct, ag: p.agency || '?', su: p.source_url });
      }
    }
    const series = {};
    let tMin = Infinity, tMax = -Infinity, yMax = 10;
    for (let [party, pts] of Object.entries(byParty)) {
      if (NON_PARTY.has(party)) continue;
      pts.sort((a, b) => a.t - b.t);
      // 주요 정당만 — 평활 추세 최고 ≥ 5% (단발 이상치 말고 추세 기준).
      const segments = kernelSmooth(pts, 30);
      const sm = segments.flat();
      const peak = Math.max(...sm.map((p) => p.v), 0);
      if (peak < 5) continue;
      series[party] = { pts, sm, segments };
      for (const pt of pts) { tMin = Math.min(tMin, pt.t); tMax = Math.max(tMax, pt.t); }
      yMax = Math.max(yMax, peak);
    }
    tMin = startDate(tMin, tMax, hoverKey);
    const parties = Object.keys(series).filter(party => series[party].pts.some(p => p.t >= tMin));
    if (!parties.length) return `<div class="tk-empty">${emptyText('데이터 없음')}</div>`;
    yMax = Math.min(60, Math.ceil(yMax / 10) * 10 + 5);
    const W = chartWidth(hoverKey), H = W < 600 ? 300 : 380;
    const P = { l: 32, r: 98, t: 16, b: 26 };  // r: 풀네임 라벨 여백
    const xOf = (t) => P.l + (t - tMin) / (tMax - tMin || 1) * (W - P.l - P.r);
    const yOf = (v) => P.t + (1 - v / yMax) * (H - P.t - P.b);
    const grid = gridAxes(W, H, P, tMin, tMax, yMax, 10, xOf, yOf, { recent: recent[hoverKey] });

    const mean = (ps) => ps.reduce((s, p) => s + p.v, 0) / ps.length;
    parties.sort((a, b) => mean(series[b].sm) - mean(series[a].sm));
    HOVER[hoverKey] = [];
    let dots = '', lines = '';
    const GONE = 200 * 864e5;   // 마지막 조사가 최신보다 200일+ 전이면 '사라진 정당'
    const labelsArr = [];       // {party, x, y, color, gone}
    for (const party of parties) {
      const { pts, sm, segments } = series[party];
      const color = legible(partyColor(party, new Date(tMax).toISOString().slice(0, 10)));
      // 개별 조사 = 옅은 점 (house effect 산포)
      for (const p of pts) {
        if (p.t < tMin) continue;
        dots += `<circle cx="${xOf(p.t).toFixed(1)}" cy="${yOf(p.v).toFixed(1)}" r="1" fill="${color}" opacity="0.16"/>`;
        HOVER[hoverKey].push({ x: xOf(p.t), y: yOf(p.v), color, su: p.su, tip: `${party} <b>${p.v.toFixed(1)}%</b><br>${p.ag || ''} · ${fmtD(p.t)}${srcLine(p.su)}` });
      }
      // 평활 추세선 (공백 끊김 segment별)
      for (const all of segments) {
        const seg = all.filter(p => p.t >= tMin);
        if (seg.length >= 2) lines += `<path d="${pathOf(seg, xOf, yOf)}" fill="none" stroke="${color}" stroke-width="1.8" stroke-opacity="0.95"/>`;
      }
      const last = sm[sm.length - 1];
      if (last && last.t >= tMin) labelsArr.push({ party, x: xOf(last.t), y: yOf(last.v), color, gone: (tMax - last.t) > GONE });
    }
    // 라벨(풀네임): 현역 정당은 우측 끝(세로 충돌 회피), 사라진 정당은 선이 끝난 지점에.
    let labels = '';
    const activeL = labelsArr.filter((L) => !L.gone).sort((a, b) => a.y - b.y);
    let ly = -99;
    for (const [i, L] of activeL.entries()) {
      const yy = Math.min(H - P.b - (activeL.length - i - 1) * 17, Math.max(L.y + 3, ly + 17));
      ly = yy;
      if (Math.abs(yy - L.y) > 6) {
        labels += `<path d="M${L.x},${L.y} L${W - P.r + 3},${yy - 4}" fill="none" stroke="${L.color}" stroke-width="1"/>`;
      }
      labels += `<text x="${(W - P.r + 5).toFixed(1)}" y="${yy.toFixed(1)}" font-size="14" fill="${L.color}" font-weight="700">${L.party}</text>`;
    }
    const goneL = labelsArr.filter((L) => L.gone).sort((a, b) => a.x - b.x || a.y - b.y);
    const placed = [];
    for (const L of goneL) {
      let yy = L.y;
      for (const q of placed) if (Math.abs(q.x - L.x) < 72 && Math.abs(q.yy - yy) < 16) yy = q.yy + 16;
      placed.push({ x: L.x, yy });
      labels += `<circle cx="${L.x.toFixed(1)}" cy="${L.y.toFixed(1)}" r="1.8" fill="${L.color}"/>`;
      if (yy - L.y > 2) labels += `<line x1="${L.x.toFixed(1)}" y1="${L.y.toFixed(1)}" x2="${(L.x + 4).toFixed(1)}" y2="${(yy).toFixed(1)}" stroke="${L.color}" stroke-width="0.5" stroke-opacity="0.4"/>`;
      labels += `<text x="${(L.x + 5).toFixed(1)}" y="${(yy + 3).toFixed(1)}" font-size="14" fill="${L.color}" font-weight="700">${L.party}</text>`;
    }
    const body = dots + lines + labels;  // 점 먼저(아래), 선·라벨 위에
    return wrapChart(W, H, P, yMax, 10, yOf, `${grid}${body}`, title);
  }

  // ===== ③ 차기 대선주자 선호 (다자대결) =====
  function renderCandidatePref(polls) {
    const hoverKey = 'tk-cand', aria = '차기 대선주자 선호 추이';
    // 다자대결만 — 후보 4명+, 합 70~106, 1위 <55 (양자·단독 적합 배제). 인물별 점+평활.
    const byCand = {};  // name -> {pts:[{t,v,ag}], party}
    for (const p of polls) {
      const cs = (p.candidates || []).filter((c) => c.pct != null && c.name);
      const s = cs.reduce((a, c) => a + c.pct, 0), mx = Math.max(0, ...cs.map((c) => c.pct));
      if (cs.length < 4 || s < 70 || s > 106 || mx >= 55) continue;
      const t = ms(p.period_end);
      if (!isFinite(t)) continue;
      for (const c of cs) {
        (byCand[c.name] ||= { pts: [], party: c.party }).pts.push({ t, v: c.pct, ag: p.agency || '?', su: p.source_url });
        if (c.party) byCand[c.name].party = c.party;
      }
    }
    const series = {};
    let tMin = Infinity, tMax = -Infinity, yMax = 10;
    for (const [name, o] of Object.entries(byCand)) {
      o.pts.sort((a, b) => a.t - b.t);
      const sm = kernelSmooth(o.pts, 25).flat();
      const peak = Math.max(0, ...sm.map((p) => p.v));
      if (peak < 8) continue;  // 주요 주자만
      series[name] = { ...o, sm, peak };
      for (const pt of o.pts) { tMin = Math.min(tMin, pt.t); tMax = Math.max(tMax, pt.t); }
      yMax = Math.max(yMax, peak);
    }
    const names = Object.keys(series);
    if (!names.length) return `<div class="tk-empty">${emptyText('데이터 없음')}</div>`;
    yMax = Math.min(60, Math.ceil(yMax / 10) * 10 + 5);
    const W = 960, H = 380, P = { l: 38, r: 96, t: 16, b: 26 };
    const yOf = (v) => P.t + (1 - v / yMax) * (H - P.t - P.b);

    // 빈 구간 압축 — 활성 시점을 대선 국면 클러스터로(200일+ 비면 끊김), 폭은 지속기간 비례.
    const allT = [];
    for (const n of names) for (const pt of series[n].pts) allT.push(pt.t);
    allT.sort((a, b) => a - b);
    const GAP = 200 * 864e5, BREAK = 52;
    const clusters = [];
    for (const t of allT) {
      const c = clusters[clusters.length - 1];
      if (!c || t - c.tEnd > GAP) clusters.push({ tStart: t, tEnd: t });
      else c.tEnd = t;
    }
    const availW = (W - P.l - P.r) - BREAK * (clusters.length - 1);
    const totDur = clusters.reduce((s, c) => s + Math.max(c.tEnd - c.tStart, 1), 0);
    let cx = P.l;
    for (const c of clusters) {
      c.w = availW * Math.max(c.tEnd - c.tStart, 1) / totDur;
      c.x0 = cx; c.x1 = cx + c.w; cx = c.x1 + BREAK;
    }
    const clusterIdx = (t) => {
      for (let i = 0; i < clusters.length; i++) if (t >= clusters[i].tStart && t <= clusters[i].tEnd) return i;
      let bi = 0, bd = Infinity;
      for (let i = 0; i < clusters.length; i++) { const d = Math.min(Math.abs(t - clusters[i].tStart), Math.abs(t - clusters[i].tEnd)); if (d < bd) { bd = d; bi = i; } }
      return bi;
    };
    const xOf = (t) => { const c = clusters[clusterIdx(t)]; return c.x0 + (t - c.tStart) / Math.max(c.tEnd - c.tStart, 1) * c.w; };

    // y 그리드만 + 클러스터별 연도 라벨 + 끊김(∥) 표시
    let grid = gridAxes(W, H, P, 0, 1, yMax, 10, xOf, yOf, { noYears: true });
    clusters.forEach((c, i) => {
      const ya = new Date(c.tStart).getFullYear(), yb = new Date(c.tEnd).getFullYear();
      const lab = ya === yb ? `${ya}` : `${ya}–${String(yb).slice(2)}`;
      grid += `<text x="${((c.x0 + c.x1) / 2).toFixed(1)}" y="${(H - P.b + 16).toFixed(1)}" font-size="14" fill="var(--ink-soft,#39465a)" text-anchor="middle">${lab}</text>`;
      if (i > 0) grid += `<text x="${(c.x0 - BREAK / 2).toFixed(1)}" y="${((P.t + H - P.b) / 2).toFixed(1)}" font-size="15" fill="var(--rule-strong,#c4c9d2)" text-anchor="middle" font-weight="700">∥</text>`;
    });

    names.sort((a, b) => series[b].peak - series[a].peak);
    HOVER[hoverKey] = [];
    let dots = '', lines = '';
    const ends = clusters.map(() => []);  // 클러스터별 [{x,y,name,color}] (선 끝 라벨)
    for (const name of names) {
      const { pts, party } = series[name];
      const color = legible(party ? partyColor(party, fmtD(pts[pts.length - 1].t)) : '#888');
      for (const p of pts) {
        dots += `<circle cx="${xOf(p.t).toFixed(1)}" cy="${yOf(p.v).toFixed(1)}" r="1" fill="${color}" opacity="0.16"/>`;
        HOVER[hoverKey].push({ x: xOf(p.t), y: yOf(p.v), color, su: p.su, tip: `${name} <b>${p.v.toFixed(1)}%</b><br>${p.ag || ''} · ${fmtD(p.t)}${srcLine(p.su)}` });
      }
      // 클러스터(대선 국면)별로 나눠 평활·라벨 — 라벨이 그 국면 선 끝에 위치.
      const byC = clusters.map(() => []);
      for (const p of pts) byC[clusterIdx(p.t)].push(p);
      byC.forEach((cpts, k) => {
        if (cpts.length < 2) return;
        const segs = kernelSmooth(cpts, 25);
        for (const seg of segs) if (seg.length >= 2) lines += `<path d="${pathOf(seg, xOf, yOf)}" fill="none" stroke="${color}" stroke-width="1.8" stroke-opacity="0.95"/>`;
        const flat = segs.flat(), last = flat[flat.length - 1];
        if (last && Math.max(...cpts.map((p) => p.v)) >= 6) ends[k].push({ x: xOf(last.t), y: yOf(last.v), name, color });
      });
    }
    // 라벨 — 클러스터 직후(마지막은 우측 여백)에, 세로 충돌 회피 + 선 끝까지 leader.
    let labels = '';
    ends.forEach((arr, k) => {
      arr.sort((a, b) => a.y - b.y);
      for (let i = 1; i < arr.length; i++) if (arr[i].y - arr[i - 1].y < 13) arr[i].y = arr[i - 1].y + 13;
      const lx = (k === clusters.length - 1) ? (W - P.r + 5) : (clusters[k].x1 + 5);
      for (const L of arr) {
        labels += `<circle cx="${L.x.toFixed(1)}" cy="${L.y.toFixed(1)}" r="1.8" fill="${L.color}"/>`;
        if (lx - L.x > 6) labels += `<line x1="${(L.x + 2).toFixed(1)}" y1="${L.y.toFixed(1)}" x2="${(lx - 1).toFixed(1)}" y2="${L.y.toFixed(1)}" stroke="${L.color}" stroke-width="0.5" stroke-opacity="0.4"/>`;
        labels += `<text x="${lx.toFixed(1)}" y="${(L.y + 3).toFixed(1)}" font-size="14" fill="${L.color}" font-weight="700">${L.name}</text>`;
      }
    });
    return wrapChart(W, H, P, yMax, 10, yOf, `${grid}${dots}${lines}${labels}`, aria);
  }

  // ===== ③-c 장래 정치 지도자 — 자유응답(한국갤럽 월간 연속) =====
  let GLEAD = null;
  function renderGallupLeaders() {
    const host = document.getElementById('tk-glead');
    if (!host || !GLEAD || !GLEAD.records || !GLEAD.records.length) return;
    const byCand = {};
    for (const r of GLEAD.records) {
      const t = ms(r.date);
      if (!isFinite(t) || r.pct == null) continue;
      (byCand[r.candidate] ||= { pts: [], party: r.party }).pts.push({ t, v: r.pct, ag: '한국갤럽' });
      if (r.party) byCand[r.candidate].party = r.party;
    }
    const series = {};
    let tMin = Infinity, tMax = -Infinity, yMax = 10;
    for (const [name, o] of Object.entries(byCand)) {
      o.pts.sort((a, b) => a.t - b.t);
      const sm = kernelSmooth(o.pts, 45).flat();
      if (Math.max(0, ...sm.map((p) => p.v)) < 5) continue;   // 자발적 top-of-mind 주요 인물만
      series[name] = { ...o, sm };
      for (const p of o.pts) { tMin = Math.min(tMin, p.t); tMax = Math.max(tMax, p.t); }
      yMax = Math.max(yMax, ...o.pts.map((p) => p.v));
    }
    const names = Object.keys(series);
    if (!names.length) { host.innerHTML = `<div class="tk-empty">${emptyText('데이터 없음')}</div>`; return; }
    yMax = Math.min(60, Math.ceil(yMax / 10) * 10);
    const W = 960, H = 360, P = { l: 38, r: 84, t: 16, b: 22 };
    const xOf = (t) => P.l + (t - tMin) / (tMax - tMin || 1) * (W - P.l - P.r);
    const yOf = (v) => P.t + (1 - v / yMax) * (H - P.t - P.b);
    const grid = gridAxes(W, H, P, tMin, tMax, yMax, 10, xOf, yOf);
    HOVER['tk-glead'] = [];
    let dots = '', lines = '', labels = '';
    const lab = [];
    names.sort((a, b) => series[b].sm[series[b].sm.length - 1].v - series[a].sm[series[a].sm.length - 1].v);
    for (const name of names) {
      const o = series[name];
      const color = legible(partyColor(o.party, new Date(tMax).toISOString().slice(0, 10)));
      for (const p of o.pts) {
        dots += `<circle cx="${xOf(p.t).toFixed(1)}" cy="${yOf(p.v).toFixed(1)}" r="1.3" fill="${color}" opacity="0.2"/>`;
        HOVER['tk-glead'].push({ x: xOf(p.t), y: yOf(p.v), color, tip: `${name} <b>${p.v}%</b><br>한국갤럽 자유응답 · ${fmtD(p.t)}` });
      }
      for (const seg of kernelSmooth(o.pts, 45)) if (seg.length >= 2) lines += `<path d="${pathOf(seg, xOf, yOf)}" fill="none" stroke="${color}" stroke-width="1.8" stroke-opacity="0.95"/>`;
      const last = o.sm[o.sm.length - 1];
      if (last) lab.push({ name, x: xOf(last.t), y: yOf(last.v), color });
    }
    lab.sort((a, b) => a.y - b.y); let ly = -99;
    for (const L of lab) { let yy = L.y + 3; if (yy - ly < 16) yy = ly + 16; ly = yy; labels += `<text x="${(W - P.r + 5).toFixed(1)}" y="${yy.toFixed(1)}" font-size="14" fill="${L.color}" font-weight="700">${L.name}</text>`; }
    host.innerHTML = `<div class="tk-scroll"><svg class="tk-body" viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="장래 정치 지도자 자유응답 추이">${grid}${dots}${lines}${labels}</svg></div>`;
    attachHover('tk-glead');
    declareHost('tk-glead', 'tkglead');
    const meta = document.getElementById('tk-glead-meta');
    const months = new Set(GLEAD.records.map((r) => r.date));
    if (meta) meta.textContent = `한국갤럽 자유응답 · ${months.size}개월`;
    requestAnimationFrame(() => { const sc = host.querySelector('.tk-scroll'); if (sc) sc.scrollLeft = sc.scrollWidth; });
  }

  // ---- load ----
  async function load() {
    const APPR_FILES = ['gallup', 'realmeter', 'nbs', 'hrc', 'general']
      .map((s) => `data/polls/approval_${s}.json`);
    const all = await Promise.all([
      ...APPR_FILES.map((f) => getJson(f, { records: [] })),
      ...AGG_FILES.map((f) => getJson(f, { polls: [] })),
    ]);
    const apprData = all.slice(0, APPR_FILES.length);
    const aggs = all.slice(APPR_FILES.length);
    // 국정평가 — 4기관 + 범용(기타 기관) 통합. ntt 중복 제거.
    const seen = new Set();
    const recs = apprData.flatMap((d) => d.records || [])
      .filter((r) => r.subject && r.positive != null && !seen.has(r.ntt_id) && seen.add(r.ntt_id))
      .sort((a, b) => ms(a.period_end) - ms(b.period_end));
    // 장래 정치 지도자 자유응답(한국갤럽 self) — 별도 섹션. 있으면 노출.
    GLEAD = await fetch('data/polls/gallup_leaders.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (GLEAD && GLEAD.records && GLEAD.records.length) {
      document.getElementById('tk-glead-section')?.removeAttribute('hidden');
    } else { GLEAD = null; }
    // 정당지지(전국) · 차기 대선주자(대통령 후보지지, 전국)
    const polls = [], candPolls = [];
    for (const a of aggs) for (const p of (a.polls || [])) {
      if (p.sido) continue;
      if (p.metric_type === '정당지지') polls.push(p);
      else if (p.metric_type === '후보지지' && p.office_level === '대통령') candPolls.push(p);
    }

    const trends = {
      'tk-approval': { rows: recs, draw: renderApproval, name: '국정수행 평가' },
      'tk-party': { rows: polls, draw: renderPartySupport, name: '정당 지지도' },
    };
    function drawTrend(id) {
      const { rows, draw } = trends[id];
      const host = document.getElementById(id);
      host.classList.toggle('tk-recent', recent[id]);
      host.innerHTML = draw(rows);
      const dates = rows.map(r => ms(r.period_end)).filter(Number.isFinite);
      if (dates.length) {
        const last = Math.max(...dates);
        const first = startDate(Math.min(...dates), last, id);
        const n = dates.filter(t => t >= first).length;
        document.getElementById(id + '-meta').textContent =
          `${fmtD(first)} ~ ${fmtD(last)} · ${n.toLocaleString()}건`;
      }
      attachHover(id);
      const sc = host.querySelector('.tk-scroll');
      if (sc && !recent[id]) {
        sc.tabIndex = 0;
        sc.scrollLeft = sc.scrollWidth;
      }
    }
    for (const [id, trend] of Object.entries(trends)) {
      if (!trend.rows.length) continue;
      const host = document.getElementById(id);
      const controls = document.createElement('div');
      controls.className = 'seg tk-period';
      controls.setAttribute('role', 'group');
      controls.setAttribute('aria-label', trend.name + ' 기간');
      for (const [label, value] of [['최근 1년', true], ['전체 기간', false]]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'seg-btn';
        button.textContent = label;
        button.setAttribute('aria-controls', id);
        button.setAttribute('aria-pressed', String(recent[id] === value));
        button.addEventListener('click', () => {
          if (recent[id] === value) return;
          recent[id] = value;
          for (const b of controls.children) b.setAttribute('aria-pressed', String(b === button));
          drawTrend(id);
        });
        controls.append(button);
      }
      const note = document.createElement('p');
      note.className = 'tk-trend-note';
      note.textContent = '점은 개별 조사, 선은 조사 시점에 가중치를 둔 추세입니다.';
      host.closest('section').querySelector('.tk-section-head').after(controls, note);
    }
    let resizeTimer;
    let width = document.getElementById('tk-approval').clientWidth;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const next = document.getElementById('tk-approval').clientWidth;
        if (next === width) return;
        width = next;
        for (const id of Object.keys(trends)) if (recent[id]) drawTrend(id);
      }, 120);
    });

    function renderAll() {
      Object.keys(trends).forEach(drawTrend);
      document.getElementById('tk-cand').innerHTML = renderCandidatePref(candPolls);
      // 이 차트들이 무엇인지 선언한다 — 캡처(build_og_maps --pages static)가 읽는다.
      // 지지율 추이는 이 사이트에서만 볼 수 있는 시계열인데, 2026-08까지 JS 안에만
      // 있어서 검색엔진도 공유 카드도 못 봤다(tracker.html 정적 그림 0장).
      declareHost('tk-approval', 'tkapproval');
      declareHost('tk-party', 'tkparty');
      declareHost('tk-cand', 'tkcand');
      if (GLEAD) renderGallupLeaders();
      document.getElementById('tk-cand-meta').textContent = '다자대결 조사만';
      attachHover('tk-cand');
      // 모바일 가로 스크롤은 최신(우측 끝)이 보이도록 초기 스크롤.
      // requestAnimationFrame으로 레이아웃 완료 후 실행.
      requestAnimationFrame(() => {
        for (const id of ['tk-cand', 'tk-glead']) {
          const sc = document.querySelector(`#${id} .tk-scroll`);
          if (sc) sc.scrollLeft = sc.scrollWidth;
        }
      });
    }
    _rerender = renderAll;
    renderAll();
    mountCSV(recs, polls, candPolls);
    renderLeanTable(recs, polls);
    document.getElementById('tk-loading')?.remove();
    showDataFailBanner();
  }

  // ---- CSV (Extract) — 평활선이 아니라 **개별 조사 점**을 낸다. 추세는 우리가 만든
  // 해석이고, 받는 사람이 자기 방식으로 다시 그릴 수 있어야 한다. 출처 URL을 행마다.
  function mountCSV(recs, polls, candPolls) {
    const FT = window.FigureTools;
    if (!FT) return;
    const today = new Date().toISOString().slice(0, 10);
    const COLS = [
      { key: 'metric', label: '지표' }, { key: 'agency', label: '조사기관' },
      { key: 'start', label: '조사시작' }, { key: 'end', label: '조사종료' },
      { key: 'item', label: '항목' }, { key: 'party', label: '정당' }, { key: 'pct', label: '값(%)' },
      { key: 'url', label: '출처' },
    ];
    const pollRows = (ps, metric, itemOf) => ps.flatMap((p) => (p.candidates || [])
      .filter((c) => c.pct != null)
      .map((c) => ({ metric, agency: p.agency, start: p.period_start, end: p.period_end,
        item: itemOf(c), party: c.party, pct: c.pct, url: p.source_url })));
    const sets = {
      'tk-approval': () => recs.flatMap((r) => [
        { metric: '국정수행 평가', agency: r.agency, start: r.period_start, end: r.period_end, item: `${r.subject} 긍정`, pct: r.positive, url: r.source_url },
        { metric: '국정수행 평가', agency: r.agency, start: r.period_start, end: r.period_end, item: `${r.subject} 부정`, pct: r.negative, url: r.source_url },
      ]),
      'tk-party': () => pollRows(polls, '정당 지지도', (c) => c.party),
      'tk-cand': () => pollRows(candPolls, '차기 대선주자', (c) => c.name || c.party),
    };
    for (const [id, rowsOf] of Object.entries(sets)) {
      const head = document.getElementById(id)?.closest('.tk-section')?.querySelector('.tk-section-head');
      if (!head || head.querySelector('.fig-tool')) continue;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'fig-tool';
      b.textContent = '전체 CSV';
      b.title = '개별 조사 값 CSV (출처 링크 포함)';
      b.addEventListener('click', () => {
        const rows = rowsOf();
        FT.download(`polis-${id.replace('tk-', '')}-${today}.csv`, FT.toCSV(COLS, rows, [
          `${rows[0] ? rows[0].metric : id} · 개별 조사 ${rows.length}행 · 받은 날 ${today}`,
          '출처: 중앙선거여론조사심의위원회(NESDC) 등록 공표 조사 등 · polis.ysw.kr 정리',
          `내려받은 화면: ${location.href}`,
        ]));
      });
      head.appendChild(b);
    }
  }

  // ---- 기관별 lean 표 (538식 투명성) — 민주·국힘·국정긍정 잔차 평균 ----
  function renderLeanTable(recs, polls) {
    const host = document.getElementById('tk-lean');
    if (!host) return;
    const ptsOf = (party) => {
      const out = [];
      for (const p of polls) {
        if (!p.period_end) continue;
        const t = ms(p.period_end);
        for (const c of cleanCands(p)) {
          if (c.party === party) out.push({ t, v: c.pct, ag: p.agency || '?' });
        }
      }
      return out;
    };
    const dem = houseEffects(ptsOf('더불어민주당'));
    const ppp = houseEffects(ptsOf('국민의힘'));
    const app = houseEffects(recs.map((r) => ({ t: ms(r.period_end), v: r.positive, ag: r.agency })));
    // 표본 수 (민주 기준)
    const cnt = {};
    for (const p of polls) cnt[p.agency || '?'] = (cnt[p.agency || '?'] || 0) + 1;
    const ags = [...new Set([...Object.keys(dem), ...Object.keys(ppp), ...Object.keys(app)])]
      .filter((a) => (dem[a] || ppp[a] || app[a]) && (cnt[a] || 0) >= 15)
      .sort((a, b) => (dem[b] || 0) - (dem[a] || 0));
    const cell = (v) => v == null || v === 0 ? '<td class="z">·</td>'
      : `<td class="${v > 0 ? 'pos' : 'neg'}">${v > 0 ? '+' : ''}${v.toFixed(1)}</td>`;
    const rows = ags.map((a) =>
      `<tr><td class="ag">${a.replace(/\(주\)|주식회사/g, '').trim()}</td>${cell(dem[a])}${cell(ppp[a])}${cell(app[a])}<td class="n">${cnt[a] || ''}</td></tr>`).join('');
    host.innerHTML = `<table class="tk-lean-tbl"><thead><tr><th>조사기관</th><th>민주</th><th>국힘</th><th>국정<br>긍정</th><th>n</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load);
  else load();
})();
