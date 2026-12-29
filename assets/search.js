// 통합 검색 — 이름·지역·정당 fuzzy match. 인덱스: assets/search-index.json.

(function () {
  const $ = (s) => document.querySelector(s);
  let items = [];
  let partyList = [];   // registry.json parties — 정당명 검색 최상단 노출용
  let regionList = [];  // data/regions/index.json — 지역 페이지 카드
  let electionList = [];
  let loaded = false;
  const missing = [];
  let filterRound = '';
  const PAGE_SIZE = 10;

  async function load() {
    // 한 종류의 자료가 없어도 다른 검색 결과는 보여준다.
    async function read(url, label, extract) {
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error();
        const rows = extract(await response.json());
        if (!Array.isArray(rows)) throw new Error();
        return rows;
      } catch {
        missing.push(label);
        return [];
      }
    }
    [items, partyList, regionList, electionList] = await Promise.all([
      read('assets/search-index.json', '인물', j => {
        window.__searchMeta = j._meta || {};
        return j.items;
      }),
      read('data/parties/registry.json', '정당', j =>
        Object.entries(j.parties).map(([name, info]) => ({name, ...info}))),
      read('data/regions/index.json', '지역', j => j.regions),
      read('data/search_elections.json', '선거', j => j),
    ]);
    const pages = electionList.length ? electionList.map(e => e.slug) : window.__searchMeta?.archive_pages;
    archivePages = new Set(pages || []);
    loaded = true;
    render($('#q').value || '');
  }

  // 정당명·등록약칭 매칭 — 정확>접두>부분 순.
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
    return scored.map((s) => s.p);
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
    return scored.map((x) => x.r);
  }

  const KIND_SHORT = { presidential: '대선', national_assembly: '총선', local: '지선', byelection: '재보궐' };
  // 선거 — '20대 대선'·'2022 지선'·'제8회 전국동시지방선거' 어느 꼴로 쳐도.
  function matchElections(q) {
    if (!q && !filterRound) return [];
    // 1대 대선을 찾을 때 11대·21대가 섞이지 않게 회차를 숫자로 비교한다.
    const round = q.match(/^제?(\d{1,2})(대|회)/);
    const out = [];
    for (const e of electionList) {
      const short = KIND_SHORT[e.type] || '';
      if (filterRound && short !== filterRound) continue;
      if (round && (Number(e.n) !== Number(round[1]) || e.type === 'byelection')) continue;
      const unit = e.type === 'local' ? '회' : '대';
      const year = e.date.slice(0, 4);
      const names = [e.name, e.date, year + short, year + '년' + short];
      if (e.type !== 'byelection') {
        names.push(e.n + unit + short, '제' + e.n + unit + short);
        if (e.type === 'local') names.push(year + '지방선거', e.n + '회지방선거');
      }
      if (names.some(name => normalize(name).includes(q))) out.push(e);
    }
    out.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    return out;
  }

  function regionCard(r) {
    return `<li class="s-item s-party-card s-entity-card">
      <a class="s-link" href="/region/${encodeURIComponent(r.slug)}/">
        <span class="s-name">${escapeHtml(r.name === r.sido ? r.sido : r.short)}</span>
        <span class="s-group-arrow" aria-hidden="true">→</span>
      </a>
    </li>`;
  }

  function electionCard(e) {
    return `<li class="s-item s-party-card s-entity-card">
      <a class="s-link" href="${archiveHref(e.slug)}">
        <span class="s-name">${escapeHtml(e.name)}</span>
        <span class="s-pty-life">${escapeHtml(e.date || '')}</span>
        <span class="s-group-arrow">→</span>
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
        <span class="s-group-arrow">→</span>
      </a>
    </li>`;
  }

  function normalize(s) {
    return (s || '').toString().toLowerCase().replace(/[\s·]+/g, '');
  }

  function match(it, q) {
    if (!q) return true;
    const hay = normalize(it.n + ' ' + it.p + ' ' + it.d + ' ' + (it.y || ''));
    return hay.includes(q);
  }

  let archivePages = new Set();
  function archiveHref(eid) {
    return archivePages.has(eid) ? `/archive/${eid}/` : null;
  }

  function directSection(title, rows, card) {
    if (!rows.length) return '';
    const rest = rows.slice(3);
    const list = entries => `<ul class="search-list">${entries.map(card).join('')}</ul>`;
    return `<section class="result-section"><h2 class="result-title">${title} ${rows.length}</h2>
      ${list(rows.slice(0, 3))}
      ${rest.length ? `<details class="result-more"><summary><span>${title} ${rest.length}건 더 보기</span><span>${title} 접기</span></summary>${list(rest)}</details>` : ''}
    </section>`;
  }

  function partyBadge(party) {
    const col = (typeof partyColor === 'function') ? partyColor(party) : '#888';
    // 테두리는 마크(원색), 글씨는 대비 보정색 — 원색 글씨는 대비가 안 나온다.
    const tcol = (typeof partyTextColor === 'function') ? partyTextColor(party) : col;
    return `<span class="s-party" style="color:${tcol};border-color:${col}">${escapeHtml(party || '소속 미표기')}</span>`;
  }

  // 검색어·종류 ↔ URL(replace). 결과 화면을 그대로 링크로 보낼 수 있게 — 예전엔 ?q=를
  // 읽기만 하고 쓰지 않아서, 입력창에서 고친 검색은 주소창에 안 남았다.
  function syncURL(q) {
    if (typeof ViewState === 'undefined') return;
    ViewState.set({ q: String(q || '').trim() || null, round: filterRound || null });
  }

  function render(rawQ) {
    syncURL(rawQ);
    if (!loaded) return;
    const q = normalize(rawQ);
    const notice = missing.length ? missing.join('·') + ' 자료를 불러오지 못했습니다.' : '';
    const direct = $('#direct-results');
    const peopleTitle = $('#people-title');
    peopleTitle.hidden = true;
    direct.replaceChildren();
    const listEl = $('#list');
    const more = $('#search-more');
    $('#search-examples').hidden = Boolean(q || filterRound);
    more.hidden = true;
    more.onclick = null;
    if (!q && !filterRound) {
      listEl.replaceChildren();
      $('#meta').classList.remove('sr-status');
      $('#meta').textContent = notice || '검색어를 입력하거나 선거 종류를 선택하세요.';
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
    // 이름이 정확히 맞는 인물을 우선한다.
    groups.sort((a, b) => Number(normalize(b.name) === q) - Number(normalize(a.name) === q)
      || b.items.length - a.items.length
      || (Math.max(...b.items.map((x) => x.y || 0)) - Math.max(...a.items.map((x) => x.y || 0))));
    direct.innerHTML = directSection('선거', electionMatches, electionCard)
      + directSection('지역', regionMatches, regionCard) + directSection('정당', partyMatches, partyCard);
    const total = groups.length + electionMatches.length + regionMatches.length + partyMatches.length;
    $('#meta').classList.toggle('sr-status', total > 0 && !notice);
    $('#meta').textContent = notice || (total ? `검색 결과 ${total.toLocaleString()}건`
      : '검색 결과가 없습니다. 이름이나 지역을 짧게 입력해 보세요.');
    peopleTitle.hidden = groups.length === 0;
    peopleTitle.textContent = `인물 ${groups.length.toLocaleString()}명 · 출마 기록 ${filtered.length.toLocaleString()}건`;

    // 정적 페이지(/person/{name-dob}/)는 dob + 당선 이력(pg) 있을 때만. 없으면 동적 검색.
    const personHref = (g) =>
      (g.dob && g.page) ? `/person/${encodeURIComponent(g.name + '-' + g.dob)}/`
                        : `/person.html?name=${encodeURIComponent(g.name)}`;

    const renderGroup = (g) => {
      const list = g.items.slice().sort((a, b) => (a.y || 0) - (b.y || 0));  // 최근이 아래로(오름차순)
      const last = g.items[0];  // 원본은 선거일 내림차순
      const wins = list.filter((x) => x.w).length;
      const metaTxt = [g.dob && g.dob + '생', last.y && last.y + '년 ' + last.r, last.p, last.d].filter(Boolean).join(' · ');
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
      const fold = groups.length > 1;
      return `<li class="s-item s-group">
        <a class="s-link s-group-hdr" href="${personHref(g)}">
          <span class="s-name">${escapeHtml(g.name)}</span>
          <span class="s-group-count">출마 ${list.length}회 · 당선 ${wins}회</span>
          <span class="s-meta">${escapeHtml(metaTxt)}</span>
          <span class="s-group-arrow">인물 보기 →</span>
        </a>
        ${fold ? `<details class="s-history"><summary>출마 기록 ${list.length}건</summary>${records}</details>` : records}
      </li>`;
    };
    listEl.replaceChildren();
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
      if (e.key === 'Enter' && !e.isComposing) {
        clearTimeout(t);
        render(input.value);
      }
    });
    const buttons = [...document.querySelectorAll('[data-round]')];
    function choose(button) {
      filterRound = button.dataset.round;
      for (const b of buttons) {
        b.classList.toggle('is-active', b === button);
        b.setAttribute('aria-pressed', String(b === button));
      }
    }
    for (const b of buttons) b.addEventListener('click', () => {
      clearTimeout(t);
      choose(b);
      render(input.value);
    });
    const params = new URLSearchParams(location.search);
    input.value = params.get('q') || '';
    choose(buttons.find(b => b.dataset.round === params.get('round')) || buttons[0]);
    load();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
