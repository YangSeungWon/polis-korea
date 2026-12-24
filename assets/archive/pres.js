// archive 대선 모드 — 전국 1개 race + 시도 17개 분포.
// 사용: Archive.pres.render(ctx). renderExitPoll은 총선도 재사용.

(function () {
  const { SIDO_ORDER, ssh, pcol, ptcol, renderTrendSVG } = window.Archive;

  function nationRace(results, sg) {
    return (results?.races || []).find((r) => r.scope === 'nation' && r.sg_typecode === sg);
  }
  function sidoRaces(results, sg) {
    return (results?.races || []).filter((r) => r.scope === 'sido' && r.sg_typecode === sg);
  }

  function renderHero(ctx) {
    const { results, polls, exitData, sgTypecode } = ctx;
    const nat = nationRace(results, sgTypecode);
    if (!nat) return;
    const cands = (nat.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0));
    const top = cands[0], second = cands[1];
    if (!top) return;
    const setText = (id, txt) => { const e = document.getElementById(id); if (e) e.textContent = txt; };
    const sc = document.getElementById('ar-scorecard');
    if (!sc) return;
    sc.removeAttribute('hidden');

    // 당선자 강조 + 전체 후보 '구도 막대'. 1·2위 2칸 대결은 다자구도(13대 등)에서
    // 공동 2위(예: 김대중 27.04 ≈ 김영삼 28.03)를 가려 왜곡 → 폐기.
    const margin = second ? (top.pct - second.pct) : null;
    const turnout = nat.electors > 0 ? (nat.voters / nat.electors * 100) : null;
    const LABEL_MIN = 2;                        // 라벨은 ≥2% 후보(당선자는 항상)
    const shown = cands.filter((c, i) => i === 0 || (c.pct || 0) >= LABEL_MIN);
    const restPct = Math.max(0, 100 - shown.reduce((s, c) => s + (c.pct || 0), 0));
    const segOf = (c) => `<span class="ar-pres-seg" style="flex:${(c.pct || 0).toFixed(3)};background:${pcol(c.party)}" title="${c.name} ${c.party} ${fmtPct(c.pct, { digits: 2 })}"></span>`;
    const segs = shown.map(segOf).join('')
      + (restPct > 0.3 ? `<span class="ar-pres-seg ar-pres-seg-etc" style="flex:${restPct.toFixed(3)}" title="기타 ${restPct.toFixed(1)}%"></span>` : '');
    const labs = shown.map((c, i) => `<span class="ar-pres-lab${i === 0 ? ' is-win' : ''}" style="color:${ptcol(c.party)}"><b>${c.name}</b> ${fmtPct(c.pct, { digits: 1 })}</span>`).join('')
      + (restPct >= 1 ? `<span class="ar-pres-lab ar-pres-lab-etc">기타 ${restPct.toFixed(1)}<span class="u">%</span></span>` : '');
    const wcol = pcol(top.party), wtcol = ptcol(top.party);
    sc.innerHTML = `
      <div class="ar-pres-winner">
        <span class="ar-pres-wname">${top.name}</span>
        <span class="ar-pres-wparty" style="color:${wtcol};border-color:${wcol}">${top.party}</span>
        <span class="ar-pres-badge">당선</span>
      </div>
      <div class="ar-pres-wstat">
        <b class="ar-pres-wpct" style="color:${wtcol}">${fmtPct(top.pct, { digits: 1 })}</b>
        <span class="ar-pres-wmeta">${(top.votes || 0).toLocaleString()}표${margin != null ? ` · 2위와 +${margin.toFixed(2)}%p` : ''}${turnout != null ? ` · 투표율 ${turnout.toFixed(1)}%` : ''}</span>
      </div>
      <div class="ar-pres-racebar">${segs}</div>
      <div class="ar-pres-racelabs">${labs}</div>`;

    const sidos = sidoRaces(results, sgTypecode);
    // 출구조사 적중
    if (exitData?.sources?.length && sidos.length) {
      const actual = {};
      for (const r of sidos) {
        const cs = (r.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0));
        if (cs[0]) actual[r.sido] = cs[0].party;
      }
      let hits = 0, total = 0;
      const src = exitData.sources[0];
      for (const sido of Object.keys(src.results || {})) {
        const pred = src.results[sido]?.[0]?.party;
        if (!pred || !actual[sido]) continue;
        total++; if (pred === actual[sido]) hits++;
      }
      if (total) {
        setText('ar-exit-hit', `${hits}/${total}`);
        document.getElementById('ar-hm-exit')?.removeAttribute('hidden');
      }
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

  function renderNation(ctx) {
    const nat = nationRace(ctx.results, ctx.sgTypecode);
    if (!nat) return;
    const host = document.getElementById('ar-nation-host');
    const cands = (nat.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0));
    const total = cands.reduce((s, c) => s + (c.votes || 0), 0) || 1;
    const top6 = cands.slice(0, 6);
    let html = '<div class="ar-nation-bars">';
    for (const c of top6) {
      const w = (c.votes / total) * 100;
      const col = pcol(c.party), tcol = ptcol(c.party);
      html += `<div class="ar-nation-row">
        <div class="ar-nation-name"><span style="color:${tcol};font-weight:700">${c.name}</span> <span class="ar-nation-party">${c.party}</span></div>
        <div class="ar-nation-bar"><span class="ar-nation-fill" style="width:${w.toFixed(2)}%;background:${col}"></span></div>
        <div class="ar-nation-pct">${fmtPct(c.pct, { digits: 2 })}</div>
        <div class="ar-nation-votes">${(c.votes || 0).toLocaleString()}표</div>
      </div>`;
    }
    html += '</div>';
    host.innerHTML = html;
    document.getElementById('ar-nation').hidden = false;
  }

  function renderCounting(ctx) {
    const sidos = sidoRaces(ctx.results, ctx.sgTypecode);
    if (!sidos.length) return;
    const host = document.getElementById('ar-counting-grid');
    const bySido = Object.fromEntries(sidos.map((r) => [r.sido, r]));
    for (const sido of SIDO_ORDER) {
      const r = bySido[sido];
      if (!r) continue;
      const cands = (r.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0));
      const top = cands[0], second = cands[1];
      if (!top) continue;
      const col = pcol(top.party);
      const margin = second ? (top.pct - second.pct) : null;
      const cell = document.createElement('div');
      cell.className = 'ar-count-cell';
      cell.innerHTML = `
        <div class="ar-count-sido">${ssh(sido)}</div>
        <div class="ar-count-bar"><span class="ar-count-fill" style="width:${(top.pct || 0).toFixed(1)}%;background:${col}"></span></div>
        <div class="ar-count-meta">
          <span style="color:${ptcol(top.party)};font-weight:700">${top.name} ${fmtPct(top.pct, { digits: 1 })}</span>
          ${margin != null ? `<span class="ar-count-pct">+${margin.toFixed(1)}%p</span>` : ''}
        </div>
      `;
      host.appendChild(cell);
    }
    document.getElementById('ar-counting').hidden = false;
  }

  // 출구조사 vs 실제 — 전국 + 시도 후보별 덤벨(공유). 총선이 동일 schema로 재사용.
  function renderExitPoll(ctx) {
    const { exitData, results, sgTypecode } = ctx;
    if (!exitData?.sources) return;
    const host = document.getElementById('ar-exitpoll-grid');
    const nat = nationRace(results, sgTypecode);
    const sidos = sidoRaces(results, sgTypecode);
    const actual = {};
    if (nat) {
      const c = (nat.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0))[0];
      if (c) actual['전국'] = { name: c.name, party: c.party, pct: c.pct };
    }
    for (const r of sidos) {
      const c = (r.candidates || []).slice().sort((a, b) => (b.votes || 0) - (a.votes || 0))[0];
      if (c) actual[r.sido] = { name: c.name, party: c.party, pct: c.pct };
    }
    const any = window.Archive.renderExitDumbbell(host, exitData.sources, actual,
      { order: ['전국', ...SIDO_ORDER], matchBy: 'name' });
    if (any) document.getElementById('ar-exitpoll').hidden = false;
  }

  function renderTrend(ctx) {
    const { polls } = ctx;
    if (!polls?.length) return;
    const candPolls = polls.filter((p) => p.office_level === '대통령' && p.metric_type === '후보지지');
    if (!candPolls.length) return;
    const byCand = new Map();
    for (const p of candPolls) {
      for (const c of (p.candidates || [])) {
        if (!c.name || c.pct == null) continue;
        if (!byCand.has(c.name)) byCand.set(c.name, { name: c.name, party: c.party, points: [] });
        byCand.get(c.name).points.push({ d: p.period_end || p.period_start, pct: c.pct });
      }
    }
    const top = Array.from(byCand.values()).sort((a, b) => b.points.length - a.points.length).slice(0, 6);
    if (!top.length) return;
    const series = top.map((c) => ({ label: c.name, color: pcol(c.party), points: c.points }));
    const host = document.getElementById('ar-trend-host');
    if (renderTrendSVG(host, series, { yMin: 60, yStep: 20 })) {
      document.getElementById('ar-polls-trend').hidden = false;
    }
  }

  // 회차별 여론조사 vs 실제 페이지 (/polls/{id}/) CTA — 폴 페이지 있는 대선만(core가 ctx.pollPageExists 판정).
  function renderPollsLink(ctx) {
    if (!ctx.pollPageExists) return;
    const host = document.getElementById('ar-polls-link-host');
    if (!host) return;
    const n = (ctx.polls || []).length;
    host.innerHTML = `
      <div class="ar-polls-link-card">
        <div class="ar-polls-link-stat">${n ? `여론조사 <b>${n}건</b>` : '여론조사와 실제 결과'}</div>
        <div class="ar-polls-link-note">선거 전 여론조사와 실제 득표를 나란히 봅니다.</div>
        ${document.querySelector(`#ar-polls-link a[href="/polls/${ctx.meta.id}/"]`) ? '' : `<a class="ar-polls-link-cta" href="/polls/${ctx.meta.id}/">여론조사와 실제 비교 →</a>`}
      </div>`;
    document.getElementById('ar-polls-link').hidden = false;
  }

  window.Archive.pres = {
    render(ctx) {
      // 시도별 결과 grid·여론조사 추이는 /history.html에서 시각화로 더 강력
      renderHero(ctx);
      // 시도 결과 헥스/지도 토글(시도 race 있을 때 — 직선 대선). tc=1.
      if (window.Archive.sidoView) {
        window.Archive.sidoView.init(ctx, { tc: ctx.sgTypecode, hostId: 'ar-pres-sido-hex' });
      } else if (window.Archive.governorHex) {
        window.Archive.governorHex.init(ctx, { tc: ctx.sgTypecode, hostId: 'ar-pres-sido-hex' });
      }
      // 시군구 1위 후보 결과(격차 명도) + 투표율 코로플레스. 투표율 섹션 생성 후 그 앞에 결과 주입.
      const CH = window.Archive.councilHex;
      if (CH?.initTurnout) Promise.resolve(CH.initTurnout(ctx)).then(() => CH.initResult && CH.initResult(ctx));
      else if (CH?.initResult) CH.initResult(ctx);
      renderNation(ctx);
      renderExitPoll(ctx);   // 코어 단계엔 exitData=null → 스킵
    },
    // 2차 데이터(여론조사 건수·출구조사) 도착 후 — 코어 섹션 재렌더 안 함.
    renderDeferred(ctx) {
      renderHero(ctx);       // 여론조사 건수·시도 출구조사 요약 갱신 (idempotent)
      renderExitPoll(ctx);
      renderPollsLink(ctx);
      // 성·연령 득표 기여(실측 투표자수×출구조사) — 데이터 있는 회차만(1회 삽입).
      if (window.Archive.demographics) window.Archive.demographics.render(ctx);
    },
    renderExitPoll,  // 총선이 재사용
  };
})();
