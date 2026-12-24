// 선거별 여론조사 디렉터리 — 공용 ElectionTimeline로 3레인 타임라인 렌더(노드 → /polls/{slug}/).
//   허브(/polls.html)·각 per-election 페이지 모두에 노출(현재/최근 회차 강조). 폴 있는 회차만(election_index).
(function () {
  'use strict';
  const host = document.getElementById('poll-election-index');
  if (!host) return;
  const sec = host.closest('.poll-index-sec');
  const cur = (window.__INITIAL_STATE__ && window.__INITIAL_STATE__.election
    && window.__INITIAL_STATE__.election.slug) || null;
  // 허브에서는 표가 회차 링크를 겸한다. 정적 링크가 모두 있어야 디렉터리를 대체한다.
  const hub = document.getElementById('poll-acc-hub');
  const groups = hub ? [...hub.querySelectorAll('.ar-section')] : [];
  const links = [...host.querySelectorAll('a')];
  const groupFor = new Map();
  for (const group of groups) {
    for (const link of group.querySelectorAll('a')) groupFor.set(link.href, group);
  }
  const names = { 'poll-acc-presidential': '대선', 'poll-acc-general_election': '총선', 'poll-acc-local': '지방선거' };
  if (groups.length && groups.every(g => names[g.id]) && links.length &&
      links.every(a => groupFor.has(a.href))) {
    const filters = document.createElement('div');
    filters.className = 'seg pe-kinds';
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', '선거 종류');
    const choose = (group) => {
      groups.forEach((g, i) => {
        g.hidden = g !== group;
        const button = filters.children[i];
        button.classList.toggle('is-active', g === group);
        button.setAttribute('aria-pressed', String(g === group));
      });
    };
    for (const group of groups) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'seg-btn';
      b.textContent = names[group.id];
      b.setAttribute('aria-controls', group.id);
      b.addEventListener('click', () => {
        choose(group);
        const url = new URL(location.href);
        url.hash = group.id;
        history.replaceState(history.state, '', url);
      });
      filters.append(b);
    }
    host.hidden = true;
    sec.querySelector('.rp-title').hidden = true;
    hub.classList.add('pe-filtered');
    groups[0].before(filters);
    const latest = groupFor.get(links[0].href);
    const followHash = () => choose(groups.find(g => '#' + g.id === location.hash) || latest || groups[0]);
    followHash();
    addEventListener('hashchange', followHash);
    return;
  }
  getJson('data/polls/election_index.json', [])
    .then((list) => {
      if (!Array.isArray(list) || !list.length || !window.ElectionTimeline) return;
      window.ElectionTimeline.render(host, list, {
        hrefFn: (e) => `/polls/${e.slug}/`,
        current: cur,
        curSuffix: '(최근)',
        ariaFn: (e) => `${e.name} 여론조사와 실제 결과`,
        note: '이 사이트의 여론조사 자료는 2016년 선거부터입니다. 그 전 선거는 <a href="/history.html">역대 결과</a>에서 보세요.',
      });
    })
    .catch(() => { if (!links.length && !hub) sec?.remove(); });
})();
