// archive 엔트리 — window.__ARCHIVE__ = { id } + data/elections/{id}.json 메타로
// 결과(+시군구 chunk)만 먼저 받아 상단·결과를 즉시 렌더하고,
// 무거운 2차 데이터(여론조사 2.5MB·출구조사·재보궐사유)는 백그라운드 병렬 로드 후
// 해당 섹션만 채운다(renderDeferred). → 체감 지연 최소화.
//
// 로드 순서: shared.js → local.js → pres.js → general.js → core.js.

(async function () {
  const stub = window.__ARCHIVE__ || {};
  if (!stub.id) return;

  const reg = (typeof Elections !== 'undefined') ? await Elections.loadElectionMeta(stub.id) : null;
  if (!reg) {
    // 회차 메타 하나가 안 오면 이 아래 전부가 안 돈다 — 지도·격자·여론조사가
    // 통째로 빠진 채 정적 껍데기만 남는다. console.warn은 개발자만 본다.
    console.warn('[archive] 회차 메타 로드 실패:', stub.id);
    showDataFailBanner();
    return;
  }
  const ar = reg.archive || {};
  const meta = {
    id: reg.id,
    name: reg.name,
    date: reg.date,
    electionKind: reg.kind,
    electionN: reg.n,
    sgTypecode: ar.sg_typecode,
    proportionalSgTypecode: ar.proportional_sg_typecode,
    resultsPath: ar.results_path,
    pollsPath: ar.polls_path,
    exitPollPath: ar.exit_poll_path,
    byelectionId: ar.byelection_id || null,
    comparePrevious: ar.compare_previous || null,
    pollsWindow: ar.polls_window ? { start: ar.polls_window[0], end: ar.polls_window[1] } : null,
  };

  const isPres = meta.electionKind === 'presidential';
  const isGeneral = meta.electionKind === 'general_election' || meta.electionKind === 'national_assembly';
  const isByelection = meta.electionKind === 'byelection';
  const sgTypecode = meta.sgTypecode || (isPres ? '1' : isGeneral ? '2' : '3');
  const mode = isPres ? window.Archive.pres
    : isGeneral ? window.Archive.general
      : isByelection ? window.Archive.byelection
        : window.Archive.local;

  // 정당색 시대 맥락 — 이 회차 날짜로 partyColor periods lookup 활성.
  if (typeof setPartyColorContext === 'function') setPartyColorContext(meta.date);

  // 선거별 렌즈 전환 바 — 같은 선거의 다른 보기(여론조사 vs 실제·역대 흐름)로 이동. 재보궐 제외.
  if (window.LensSwitcher && !isByelection) {
    const LT = { presidential: 'presidential', general_election: 'national_assembly', national_assembly: 'national_assembly', local: 'local' };
    window.LensSwitcher.mount({ current: 'archive', id: meta.id, type: LT[meta.electionKind], n: meta.electionN });
  }

  // === 1단계: 결과(+시군구 chunk) — 이것만 받고 즉시 코어 렌더 ===
  let results = null;
  try {
    results = await getJson(meta.resultsPath, null, { cache: 'no-cache' });
    if (results?._meta?.chunked) {
      const chunkPath = meta.resultsPath.replace(/\.json$/, '.sigungu.json');
      const chunk = await getJson(chunkPath, null, { cache: 'no-cache' });
      if (chunk?.races) results.races = (results.races || []).concat(chunk.races);
    }
  } catch { results = null; }

  // 후보→인물 링크 색인 — 결과 렌더보다 먼저 받아 둔다(작은 파일).
  if (window.Archive.personLink) { try { await window.Archive.personLink.load(meta.id); } catch {} }
  const ctx = { meta, results, polls: null, byReasons: [], exitData: null, sgTypecode };
  if (mode) await mode.render(ctx);   // 여론조사·출구조사 없이 상단·결과 먼저(가드로 2차 섹션 스킵)
  // 공약 분야 분포 — 회차 종류와 무관하게 같은 처리라 mode 밖에서 한 번만. 데이터나
  // 섹션이 없는 회차(총선 등)에서는 스스로 조용히 끝난다.
  window.Archive.comparison?.render(ctx);
  window.Archive.pledgeRealms?.render(ctx);
  mountTrust(ctx);
  showDataFailBanner();
  window.FigureTools?.mountArchive(ctx);   // 그림·결과 CSV (Extract)
  watchGroups();
  simplifyResults();

  // === 2단계: 2차 데이터 백그라운드 병렬 로드 → 해당 섹션만 채움 ===
  (async () => {
    const pollsPath = meta.pollsPath || 'data/polls/aggregated_candidates.json';
    const [polls, byReasons, exitData, pollIndex] = await Promise.all([
      getJson(pollsPath, { polls: [] })
        .then((all) => (all.polls || []).filter((p) => window.Archive.filterPoll(p, meta))),
      getJson('data/byelection_reasons.json', { reasons: [] })
        .then((br) => (br.reasons || []).filter((r) => r.elctYmd === meta.date.replace(/-/g, ''))),
      (meta.exitPollPath !== null
        ? getJsonOptional(meta.exitPollPath || `data/exit_polls/${meta.id}.json`)
        : Promise.resolve(null)),
      // /polls/{id}/ 페이지 존재 여부 — 그 회차만 폴 CTA 노출(없는 회차 링크 404 방지).
      getJson('data/polls/election_index.json', []),
    ]);
    ctx.polls = polls;
    ctx.byReasons = byReasons;
    ctx.exitData = exitData;
    ctx.pollPageExists = (pollIndex || []).some((e) => e.slug === meta.id);
    if (mode && mode.renderDeferred) await mode.renderDeferred(ctx);
    mountTrust(ctx);   // 출구조사·여론조사는 2단계에서 오므로 한 번 더 (mount는 교체 방식)
    showDataFailBanner();
    window.FigureTools?.mountArchive(ctx);   // 2단계에서 생긴 지도 섹션에도 (섹션마다 한 번만 붙는다)
  })();
})();

// 서사 그룹은 섹션이 하나라도 보일 때만 보인다. 섹션은 렌더러가 데이터가 있을 때
// hidden을 걷는데, 그룹 제목은 정적이라 1952년 대선처럼 비교 자료가 없는 회차에
// '지난 선거와 비교' 제목만 덩그러니 남았다. 렌더가 늦게 끝나는 섹션(출구조사 등)도
// 있으므로 한 번 세고 끝내지 않고 hidden 변화를 지켜본다.
function syncGroups() {
  document.querySelectorAll('.ar-group').forEach((g) => {
    const secs = g.querySelectorAll(':scope > .ar-section');
    if (!secs.length) return;
    const empty = [...secs].every((s) => s.hidden);
    if (g.hidden !== empty) g.hidden = empty;   // 같은 값이면 건드리지 않는다(관찰 루프 방지)
  });
}
function watchGroups() {
  syncGroups();
  if (typeof MutationObserver !== 'function') return;
  new MutationObserver(syncGroups).observe(document.body,
    { subtree: true, attributes: true, attributeFilter: ['hidden'] });
}

// 신뢰 상태 한 줄을 각 섹션 제목 아래에 붙인다 — docs/trust-states.md.
// 한 곳에서만 부른다: 섹션마다 _meta를 따로 해석하면 규칙이 갈라진다.
function mountTrust(ctx) {
  const T = window.Trust;
  if (!T) return;
  const meta = ctx.results?._meta || {};
  const races = ctx.results?.races || [];

  // 개표율 — 잠정일 때만 뜻이 있다(확정본의 count_pct는 무투표 race의 100뿐).
  const cps = races.map((r) => r.count_pct).filter((v) => typeof v === 'number');
  const countPct = cps.length ? cps.reduce((a, b) => a + b, 0) / cps.length : null;

  // 결과 기반 섹션은 같은 데이터셋이다 — '결과' 그룹에 한 번만 쓰고, 자식 섹션에는
  // 부모와 다른 사실만 남긴다(기초의원 비례의 '일부 집계 중' 같은 것).
  const base = T.deriveDataset(meta, { countPct });
  const pending = races.filter((r) => r.votes_pending).length;
  const groupEl = document.querySelector('.ar-group');   // 첫 그룹 = 결과
  const overrides = {};
  if (pending) {
    overrides['ar-council-hex-section'] =
      T.deriveDataset(meta, { countPct, pendingCount: pending });
  }
  if (groupEl && T.mountGroup) {
    T.mountGroup(groupEl, base, overrides);
  } else {
    ['ar-offices', 'ar-governor-hex-section', 'ar-metro-hex-section',
      'ar-council-hex-section', 'ar-winners-section'].forEach((id) => T.mount(id, base));
  }

  // 출구조사는 시리즈(3사 공동·JTBC)마다 발표 시각이 다르다. 섹션에 뭉뚱그리면 어느
  // 값이 언제 나온 건지 사라지므로, provenance는 renderExitDumbbell이 카드마다 붙인다.
}

// 차트가 실제로 채워진 뒤에만 정적 요약을 접는다. 로딩 실패 시에는 본문이 남는다.
function simplifyResults() {
  const card = document.querySelector('#ar-scorecard:not([hidden])');
  const summary = document.querySelector('main.page > .ar-summary');
  const tables = document.querySelector('main.page > .ar-records:has(table)');
  if (!card?.textContent.trim() || !summary || !tables) return;
  const comparison = summary.querySelector('.ar-summary-cmp');
  if (comparison) summary.before(comparison);
  tables.querySelector('summary').after(summary);
  document.querySelectorAll('#ar-date .ar-tally').forEach(el => { el.hidden = true; });
}
