// 통합 검색 — 이름·지역·정당 fuzzy match. 인덱스: assets/search-index.json.

(function () {
  const $ = (s) => document.querySelector(s);
  let items = [];
  let partyList = [];   // registry.json parties — 정당명 검색 최상단 노출용
  let regionList = [];  // data/regions/index.json — 지역 페이지 카드
  let electionList = []; // data/archive_index.json — 선거 페이지 카드
  let filterRound = '';
  const PAGE_SIZE = 10;

  async function load() {
    try {
      const r = await fetch('assets/search-index.json');
      const j = await r.json();
      items = j.items || [];
      window.__searchMeta = j._meta || {};
    } catch (e) {
      $('#meta').textContent = '검색 자료를 불러오지 못했습니다.';
      return;
    }
    // 정당 메타(단일 출처) — 정당명/등록약칭 매칭 → 정당 페이지 카드. 실패해도 인물검색은 동작.
    try {
      const rp = await fetch('data/parties/registry.json');
      const jp = await rp.json();
      partyList = Object.entries(jp.parties || {}).map(([name, info]) => ({ name, ...info }));
    } catch (e) { partyList = []; }
    // 지역·선거도 검색 대상이다 — 사람만 찾히면 '성남'을 쳐도 성남 출신 정치인만 나오고
    // 성남의 선거 기록으로 가는 길이 없다. 실패해도 인물검색은 동작.
    const [ri, ai] = await Promise.all([
      fetch('data/regions/index.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('data/archive_index.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    regionList = (ri && ri.regions) || [];
    electionList = Array.isArray(ai) ? ai : [];
    render($('#q').value || '');
  }

  // 정당명·등록약칭 매칭 — 정확>접두>부분 순. 상위 6개.
  function matchParties(q) {
    if (!q) return [];
    const scored = [];
    for (const p of partyList) {
      const n = normalize(p.name), a = normalize(p.abbr || '');
      let score = -1;
      if (n === q || (a && a === q)) score = 0;
      else if (n.startsWith(q) || (a && a.startsWith(q))) score = 1;
      else if (n.includes(q) || (a && a.includes(q))) score = 2;
      if (score >= 0) scored.push({ p, score });
    }
    scored.sort((x, y) => x.score - y.score || (x.p.founded || '').localeCompare(y.p.founded || ''));
    return scored.slice(0, 6).map((s) => s.p);
  }

  // 지역 — 정확>접두>부분. 시도 페이지가 시군구보다 앞(같은 점수일 때).
  function matchRegions(q) {
    if (!q || q.length < 2) return [];
    const scored = [];
    for (const r of regionList) {
      const nm = normalize(r.name), sh = normalize(r.short), full = normalize(r.sido + r.name);
      let score = -1;
      if (nm === q || sh === q) score = 0;
      else if (nm.startsWith(q) || sh.startsWith(q)) score = 1;
      else if (nm.includes(q) || full.includes(q)) score = 2;
      if (score >= 0) scored.push({ r, score: score + (r.name === r.sido ? 0 : 0.5) });
    }
    scored.sort((a, b) => a.score - b.score || a.r.short.localeCompare(b.r.short, 'ko'));
    return scored.slice(0, 6).map((x) => x.r);
  }

  const KIND_SHORT = { presidential: '대선', national_assembly: '총선', local: '지선', byelection: '재보궐' };
  // 선거 — '20대 대선'·'2022 지선'·'제8회 전국동시지방선거' 어느 꼴로 쳐도.
  function matchElections(q) {
    if (!q || q.length < 2) return [];
    const out = [];
    for (const e of electionList) {
      const short = KIND_SHORT[e.type] || '';
      if (filterRound && short !== filterRound) continue;
      if (!archiveHref(e.slug)) continue;   // 갈 페이지가 없는 선거는 카드를 내지 않는다
      const unit = e.type === 'local' ? '회' : '대';
      const hay = normalize(`${e.name} ${(e.date || '').slice(0, 4)}${short} ${e.n}${unit}${short} ${(e.date || '').slice(0, 4)}`);
      if (hay.includes(q)) out.push(e);
    }
    out.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    return out.slice(0, 6);
  }

  function regionCard(r) {
    return `<li class="s-item s-party-card s-entity-card">
      <a class="s-link" href="/region/${encodeURIComponent(r.slug)}/">
        <span class="s-name">${escapeHtml(r.name === r.sido ? r.sido : r.short)}</span>
        <span class="s-meta">${r.name === r.sido ? '시도 — 광역단체장·교육감·대선' : escapeHtml(r.sido) + ' — 역대 대선·총선·지선 1위'}</span>
        <span class="s-group-arrow">지역 →</span>
      </a>
    </li>`;
  }

  function electionCard(e) {
    return `<li class="s-item s-party-card s-entity-card">
      <a class="s-link" href="${archiveHref(e.slug)}">
        <span class="s-name">${escapeHtml(e.name)}</span>
        <span class="s-pty-life">${escapeHtml(e.date || '')}</span>
        <span class="s-group-arrow">선거 →</span>
      </a>
    </li>`;
  }

  function partyCard(p) {
    const col = (typeof partyColor === 'function') ? partyColor(p.name) : '#888';
    const life = (p.founded || '') + (p.dissolved ? ` ~ ${p.dissolved}` : (p.founded ? ' ~ 현재' : ''));
    const atc = (typeof pickTextColor === 'function') ? pickTextColor(col) : '#fff';  // 밝은 당색이면 검정 글씨
    const abbr = p.abbr ? ` <span class="s-pty-abbr" style="background:${col};color:${atc}">${escapeHtml(p.abbr)}</span>` : '';
    return `<li class="s-item s-party-card">
      <a class="s-link" href="/party/${encodeURIComponent(p.name)}/">
        <span class="s-pty-bar" style="background:${col}" aria-hidden="true"></span>
        <span class="s-name">${escapeHtml(p.name)}</span>${abbr}
        <span class="s-pty-life">${escapeHtml(life)}</span>
        <span class="s-meta">${escapeHtml((p.note || '').slice(0, 60))}</span>
        <span class="s-group-arrow">정당 →</span>
      </a>
    </li>`;
  }

  function normalize(s) {
    return (s || '').toString().toLowerCase().replace(/\s+/g, '');
  }

  function match(it, q) {
    if (!q) return true;
    const hay = normalize(it.n + ' ' + it.p + ' ' + it.d + ' ' + (it.y || ''));
    return hay.includes(q);
  }

  // archive 페이지가 실재하는 회차만 링크한다. eid로 조립만 하면 결과 데이터는 있고
  // archive는 없는 회차(9회 재보궐)에서 404가 난다 — UI 감사가 잡았다.
  let _archivePages = null;
  function hasArchive(eid) {
    if (_archivePages === null) {
      const m = (window.__searchMeta || {}).archive_pages;
      _archivePages = Array.isArray(m) ? new Set(m) : null;
    }
    return _archivePages ? _archivePages.has(eid) : true;
  }
  function archiveHref(eid) {
    return hasArchive(eid) ? `/archive/${eid}/` : null;
  }

  function partyBadge(party) {
    const col = (typeof partyColor === 'function') ? partyColor(party) : '#888';
    // 테두리는 마크(원색), 글씨는 대비 보정색 — 원색 글씨는 대비가 안 나온다.
    const tcol = (typeof partyTextColor === 'function') ? partyTextColor(party) : col;
    return `<span class="s-party" style="color:${tcol};border-color:${col}">${party || '무소속'}</span>`;
  }

  // 검색어·종류 ↔ URL(replace). 결과 화면을 그대로 링크로 보낼 수 있게 — 예전엔 ?q=를
  // 읽기만 하고 쓰지 않아서, 입력창에서 고친 검색은 주소창에 안 남았다.
  function syncURL(q) {
    if (typeof ViewState === 'undefined') return;
    ViewState.set({ q: String(q || '').trim() || null, round: filterRound || null });
  }

  function render(rawQ) {
    syncURL(rawQ);
    const q = normalize(rawQ);
    const listEl = $('#list');
    const more = $('#search-more');
    $('#search-examples').hidden = Boolean(q || filterRound);
    more.hidden = true;
    more.onclick = null;
    if (!q && !filterRound) {
      listEl.replaceChildren();
      $('#meta').textContent = '검색어를 입력하거나 선거 종류를 선택하세요.';
      return;
    }
    const partyMatches = filterRound ? [] : matchParties(q);
    const regionMatches = filterRound ? [] : matchRegions(q);
    const electionMatches = matchElections(q);
    const filtered = items.filter((it) => {
      if (filterRound && it.r !== filterRound) return false;
      return match(it, q);
    });
    // 인물 단위 group — assembly_id 있으면 그 ID, 없으면 생년월일(name_dob), 둘 다 없으면
    // name__unmatched. 같은 이름이라도 dob/aid 다르면 동명이인 → 별도 카드(단체장 동명이인도 분리).
    const byPerson = new Map();
    for (const it of filtered) {
      const key = it.aid || (it.dob ? `${it.n}_${it.dob}` : `${it.n}__unmatched`);
      if (!byPerson.has(key)) byPerson.set(key, { name: it.n, aid: it.aid, dob: it.dob, page: it.pg, items: [] });
      const g = byPerson.get(key);
      g.items.push(it);
      if (it.dob && !g.dob) g.dob = it.dob;
      if (it.pg) g.page = 1;   // 한 회차라도 정적 페이지 있으면(=당선 이력) 직링크
    }
    const groups = Array.from(byPerson.values());
    // 정렬: race 많은 사람 먼저, 동수면 최근 연도
    groups.sort((a, b) => b.items.length - a.items.length
      || (Math.max(...b.items.map((x) => x.y || 0)) - Math.max(...a.items.map((x) => x.y || 0))));
    const partyMeta = [[electionMatches, '선거'], [regionMatches, '지역'], [partyMatches, '정당']]
      .filter(([m]) => m.length).map(([m, l]) => `${l} ${m.length} · `).join('');
    $('#meta').textContent = partyMeta || groups.length
      ? `${partyMeta}인물 ${groups.length.toLocaleString()}명 · 출마 기록 ${filtered.length.toLocaleString()}건`
      : '검색 결과가 없습니다. 이름이나 지역을 짧게 입력해 보세요.';

    // 정적 페이지(/person/{name-dob}/)는 dob + 당선 이력(pg) 있을 때만. 없으면 동적 검색.
    const personHref = (g) =>
      (g.dob && g.page) ? `/person/${encodeURIComponent(g.name + '-' + g.dob)}/`
                        : `/person.html?name=${encodeURIComponent(g.name)}`;

    const renderGroup = (g) => {
      const list = g.items.slice().sort((a, b) => (a.y || 0) - (b.y || 0));  // 최근이 아래로(오름차순)
      const parties = [...new Set(list.map((x) => x.p).filter(Boolean))].slice(0, 4);
      const years = list.map((x) => x.y).filter(Boolean);
      const yspan = years.length ? [...new Set([Math.min(...years), Math.max(...years)])].join('–') : '';
      const wins = list.filter((x) => x.w).length;
      const meta = [];
      if (g.dob) meta.push(g.dob);
      if (g.aid) meta.push('국회');
      const metaTxt = meta.length ? meta.join(' · ') : (list.length === 1 ? list[0].r : '');
      // 회차 sub-rows → archive 직행. 당선/낙선 태그.
      const sub = list.map((it) => {
        // archive가 없는 회차는 링크가 아니라 글자로 — 죽은 링크를 만들지 않는다.
        const href = archiveHref(it.e);
        const tag = href ? 'a' : 'span';
        return `
        <${tag} class="s-sub${it.w ? '' : ' s-sub-lost'}"${href ? ` href="${href}"` : ''}>
          <span class="s-sub-yr">${it.y || ''}</span>
          <span class="s-sub-rd">${it.r}</span>
          ${partyBadge(it.p)}
          <span class="s-sub-place">${escapeHtml(it.d)}</span>
          ${it.pct != null ? `<span class="s-sub-pct">${(+it.pct).toFixed(1)}%</span>` : ''}
          <span class="s-sub-tag ${it.w ? 's-won' : 's-lost'}">${it.w ? '당선' : '낙선'}</span>
        </${tag}>`;
      }).join('');
      const records = `<div class="s-sub-list">${sub}</div>`;
      const fold = list.length > 1 && groups.length > 1 && normalize(g.name) !== q;
      return `<li class="s-item s-group">
        <a class="s-link s-group-hdr" href="${personHref(g)}">
          <span class="s-name">${escapeHtml(g.name)}</span>
          <span class="s-group-count">${wins === list.length ? `당선 ${wins}회` : `당선 ${wins} · 출마 ${list.length}`} · ${yspan}</span>
          <span class="s-group-parties">${parties.map(partyBadge).join('')}</span>
          <span class="s-meta">${escapeHtml(metaTxt)}</span>
          <span class="s-group-arrow">인물 →</span>
        </a>
        ${fold ? `<details class="s-history"><summary>출마 기록 ${list.length}건</summary>${records}</details>` : records}
      </li>`;
    };
    listEl.innerHTML = electionMatches.map(electionCard).join('') + regionMatches.map(regionCard).join('')
      + partyMatches.map(partyCard).join('');
    let shown = 0;
    function appendPage(focus) {
      const next = groups.slice(shown, shown + PAGE_SIZE);
      const start = listEl.childElementCount;
      listEl.insertAdjacentHTML('beforeend', next.map(renderGroup).join(''));
      shown += next.length;
      more.hidden = shown >= groups.length;
      more.textContent = `인물 ${Math.min(PAGE_SIZE, groups.length - shown)}명 더 보기`;
      if (focus) listEl.children[start]?.querySelector('a')?.focus();
    }
    more.onclick = () => appendPage(true);
    appendPage(false);
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  function init() {
    const input = $('#q');
    let t = null;
    input.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(() => render(input.value), 250);   // 입력 멈춤 후 실행(디바운스)
    });
    // 엔터 → 디바운스 무시하고 즉시 검색
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        clearTimeout(t);
        render(input.value);
      }
    });
    document.querySelectorAll('[data-round]').forEach((b) => {
      b.addEventListener('click', () => {
        filterRound = b.dataset.round;
        document.querySelectorAll('[data-round]').forEach((x) => x.classList.toggle('is-active', x === b));
        render(input.value);
      });
    });
    // URL ?q=… 지원 — load 전 input.value 세팅, load 끝나면 render 호출됨
    const params = new URLSearchParams(location.search);
    const qp = params.get('q');
    if (qp) input.value = qp;
    const rp = params.get('round');
    const rb = rp && document.querySelector(`[data-round="${CSS.escape(rp)}"]`);
    if (rb) {
      filterRound = rp;
      document.querySelectorAll('[data-round]').forEach((x) => x.classList.toggle('is-active', x === rb));
    }
    load();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
