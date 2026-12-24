// polls.js entry — setOffice/setScope · seg fades · init.
// 마지막에 로드 + init() 호출.

function setOffice(o) {
  state.office = o;
  document.querySelectorAll('[data-office]').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.office === o);
  });
  // scope 토글 — 정당지지만 시도/시군구 둘 다라 의미. 데이터 둘 다 있을 때만 노출.
  const scopeSeg = $('#scope-seg');
  const showScope = o === '정당지지' && hasSigunguData();
  scopeSeg.toggleAttribute('hidden', !showScope);
  if (!showScope) {
    state.scope = '시도';  // reset
  } else if (o === '정당지지') {
    // 정당지지 진입 시 시군구 기본 (지역별 격차가 더 흥미)
    state.scope = '시군구';
    document.querySelectorAll('[data-scope]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.scope === '시군구');
    });
  }
  setView(state.view);
  renderDetail();
  recalcSegFades();  // scope seg 노출 변화 → 페이드 재계산
}

function setScope(s) {
  state.scope = s;
  document.querySelectorAll('[data-scope]').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.scope === s);
  });
  setView(state.view);
  renderDetail();
}

// === 초기화 ===

// 가로 스크롤되는 컨트롤(.seg)에 "더 있다" 페이드 — 끝에 닿으면 해제.
let recalcSegFades = () => {};
function setupSegFades() {
  const segs = [...document.querySelectorAll('.controls .seg')];
  const update = (el) => {
    const more = el.scrollWidth - el.clientWidth;
    if (more <= 1) { el.classList.remove('fade-left', 'fade-right'); return; }
    el.classList.toggle('fade-left', el.scrollLeft > 1);
    el.classList.toggle('fade-right', el.scrollLeft < more - 1);
  };
  segs.forEach((el) => {
    update(el);
    el.addEventListener('scroll', () => update(el), { passive: true });
  });
  recalcSegFades = () => segs.forEach(update);
  window.addEventListener('resize', recalcSegFades, { passive: true });
}

// per-election 폴 페이지 레이아웃 — 그 선거 제목·viz를 위로, 허브 디렉터리(타임라인·최근조사)·메타를 아래로.
//   허브(election 미주입)는 그대로. per-election lede(TMI)는 제거. 대선/총선 인계 전에 호출해야 적용됨.
function arrangePerElection() {
  if (!(window.__INITIAL_STATE__ && window.__INITIAL_STATE__.election)) return;
  const main = document.querySelector('main.page'); if (!main) return;
  const sel = (s) => document.querySelector(s);
  const intro = sel('.intro'); if (intro) intro.hidden = true;     // 허브 generic intro(여론조사) — election-intro가 대체
  const lede = sel('#poll-lede'); if (lede) lede.remove();          // per-election lede 제거
  const summary = sel('.pe-round');
  const viz = sel('.viz');
  let sources = null;
  if (summary && viz) {
    viz.id = 'poll-viz';
    sources = document.createElement('section');
    sources.id = 'poll-sources';
    sources.className = 'pe-static';
    sources.innerHTML = '<h2 class="pe-static-title">비교표와 조사 출처</h2>';
    sources.append(...summary.querySelectorAll(':scope > details, :scope > .pe-static-links'));
    const jump = document.createElement('a');
    jump.className = 'pe-jump';
    // <base href="/"> 때문에 해시만 쓰면 홈페이지로 나간다. 지도 선택도 보존한다.
    jump.href = location.pathname + location.search + '#poll-sources';
    jump.addEventListener('click', () => {
      jump.href = location.pathname + location.search + '#poll-sources';
    });
    jump.textContent = '비교표와 조사 출처 ↓';
    summary.append(jump);
  }
  // 조사 요약 다음에 선거별 지도와 차트를 두고, 근거 자료와 다른 선거는 아래에서 찾는다.
  [sel('#election-intro'), sel('.controls'), viz, sources, sel('#lens-switcher-host'),
    sel('.poll-index-sec'), sel('#recent-polls'), sel('#post-banner'), sel('footer.foot')]
    .forEach((el) => { if (el) main.appendChild(el); });
}

async function init() {
  setCountdown();
  setPhase();
  arrangePerElection();
  setInterval(setCountdown, 60_000);
  // 선거별 렌즈 전환 바 — per-election 폴 페이지에서만(허브는 election 없어 no-op).
  if (window.LensSwitcher && window.__INITIAL_STATE__ && window.__INITIAL_STATE__.election) {
    const el = window.__INITIAL_STATE__.election;
    const LT = { presidential: 'presidential', general_election: 'national_assembly', national_assembly: 'national_assembly', local: 'local' };
    if (LT[el.kind]) window.LensSwitcher.mount({ current: 'polls', id: el.slug, type: LT[el.kind], n: el.n });
  }
  await loadData();
  // 대선/총선 페이지면 전용 렌더 경로가 인계 — 지선 모놀리식 스킵.
  if (typeof initPresIfNeeded === 'function' && await initPresIfNeeded()) return;
  if (typeof initGenIfNeeded === 'function' && await initGenIfNeeded()) return;
  // 시각화 방식 토글(지도/균등) — 공용 EncodingToggle. 둘 다 1위 가족이라 가족 라벨 없이 아이콘 seg로.
  const vtog = document.querySelector('.view-toggle');
  if (vtog && window.EncodingToggle) {
    window.EncodingToggle.render(vtog, {
      options: [{ key: 'map', label: '지도' }, { key: 'hex', label: '균등' }],
      active: state.view,
      onSelect: (v) => setView(v),
    });
  } else {
    document.querySelectorAll('[data-view]').forEach((b) => {
      b.addEventListener('click', () => setView(b.dataset.view));
    });
  }
  document.querySelectorAll('[data-office]').forEach((b) => {
    b.addEventListener('click', () => setOffice(b.dataset.office));
  });
  document.querySelectorAll('[data-scope]').forEach((b) => {
    b.addEventListener('click', () => setScope(b.dataset.scope));
  });
  setupSegFades();
  // 과거 선거는 실제 결과 기본 모드 — 첫 렌더 전 실제결과 맵 로드(빈 회색 깜빡임 방지).
  if (state.mode === 'result' && typeof window.pollEnsureActual === 'function') await window.pollEnsureActual();
  // 정적 prerender가 주입한 초기 상태 (URL 기반)
  const init0 = (typeof window !== 'undefined' && window.__INITIAL_STATE__) || {};
  // URL(공유 링크) > prerender 주입 > 기본. 모르는 값은 버린다(낡은 링크가 빈 화면을 만들지 않게).
  const VS = (typeof ViewState !== 'undefined') ? ViewState : null;
  const u = VS ? { office: VS.get('office'), scope: VS.get('scope'), view: VS.get('view'), mode: VS.get('mode'), sel: VS.get('sel') } : {};
  const officeOK = (o) => o && document.querySelector(`[data-office="${CSS.escape(o)}"]`);
  const office0 = officeOK(u.office) ? u.office : init0.office;
  if (office0) setOffice(office0);
  if ((u.scope === '시도' || u.scope === '시군구') && !$('#scope-seg').hidden && u.scope !== state.scope) setScope(u.scope);
  if ((u.mode === 'polls' || u.mode === 'result') && u.mode !== state.mode && typeof window.pollSetMode === 'function') {
    await window.pollSetMode(u.mode);
  }
  if (u.sel) {
    const i = u.sel.indexOf('|');
    state.selectedSido = i < 0 ? u.sel : u.sel.slice(0, i);
    state.selectedSigungu = i < 0 ? null : u.sel.slice(i + 1);
  }
  const view0 = (u.view === 'map' || u.view === 'hex') ? u.view : (init0.view || state.view);
  if (vtog && window.EncodingToggle && window.EncodingToggle.setActive) window.EncodingToggle.setActive(vtog, view0);
  setView(view0);  // 기본 hex (prerender가 view 주입 시 그것)
  if (state.selectedSido) renderDetail();
  // 지선 per-election 페이지 — 선거 무렵 국정·정당 지지 배경(허브는 election 없어 no-op)
  if (window.PollClimate) PollClimate.mount({ after: 'poll-viz' });
}

init();
