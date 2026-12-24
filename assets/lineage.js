// 정당사 계보도 (세로형) — data/parties/registry.json.
// 가로축 = 정치 스펙트럼(진보 좌 → 보수 우, 계열 컬럼), 세로축 = 시간(위=현재, 아래로 과거).
// 막대=존속기간, 선=계승(merge/split/rename 색). 막대 클릭 → /party/{정식명}/. 색은 parties.js.

(function () {
  const NOW = 2026.5;
  const REL_COLOR = { merge: '#d08700', split: '#2c82c9', rename: '#8a8f98', new: '#8a8f98', dissolve: '#8a8f98' };
  // registry의 legacy `stream` 값으로 컬럼을 나눈다. **정량적 이념 위치가 아니다** —
  // 그 필드는 조직 계보와 이념 분류가 섞인 옛 분류라(민주당계 계보를 따라 중도진보를
  // 준 사례가 다수) 축으로 읽으면 데이터보다 강한 주장이 된다. 지금은 겹치지 않게
  // 늘어놓기 위한 배치 키일 뿐이고, 화면에도 축 라벨을 그리지 않는다.
  // 조직 계보는 data/parties/political_axes.json의 lineage_family,
  // 시점별 이념 위치는 contemporary_position(아직 비어 있음)을 쓴다.
  const COLS = ['진보', '중도진보', '중도', '중도보수', '보수'];  // 배치 순서 (기타는 그래프 밖)
  const PXY = 12;        // 1년당 px (세로) — 세로 라벨 공간 확보 위해 키움
  const COL_GAP = 10;
  const PAD_T = 50, PAD_L = 40, PAD_R = 14, PAD_B = 28;

  function pyear(s) {
    if (!s) return null;
    const m = String(s).match(/^(\d{4})(?:-(\d{2}))?/);
    return m ? +m[1] + (m[2] ? (+m[2] - 1) / 12 : 0) : null;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const color = (n) => (typeof partyColor === 'function' ? partyColor(n) : '#888');

  async function main() {
    const host = document.getElementById('lin-graph');
    let reg;
    try {
      reg = (await (await fetch('data/parties/registry.json')).json()).parties;
    } catch (e) {
      host.innerHTML = '<p class="lin-loading">계보 데이터를 불러오지 못했습니다.</p>';
      return;
    }
    const names = Object.keys(reg);
    const nameSet = new Set(names);

    const node = {};
    for (const name of names) {
      const info = reg[name];
      let f = pyear(info.founded);
      let d = info.dissolved ? pyear(info.dissolved) : NOW;
      if (f == null) f = d != null ? d : NOW;
      if (d == null) d = NOW;
      if (d < f) d = f;
      node[name] = { name, info, f, d, stream: info.stream || '기타' };
    }

    // 엣지(전신→후신)
    const edges = []; const seenE = new Set();
    const addEdge = (a, b) => {
      if (!nameSet.has(a) || !nameSet.has(b) || a === b) return;
      const k = a + '>' + b; if (seenE.has(k)) return; seenE.add(k);
      edges.push([a, b]);
    };
    for (const name of names) {
      (reg[name].successors || []).forEach((s) => addEdge(name, s));
      (reg[name].predecessors || []).forEach((p) => addEdge(p, name));
    }

    // 시간축(세로, 위=현재)
    const ys = names.flatMap((n) => [node[n].f, node[n].d]);
    const minY = Math.floor(Math.min(...ys) / 5) * 5;
    const maxY = NOW;
    const labelFS = 14;
    let plotBottom = PAD_T + (maxY - minY) * PXY;
    const yScale = (yr) => PAD_T + (maxY - yr) * PXY;   // 현재→위, 과거→아래

    // 계열 컬럼 + 서브레인(시간 겹침 회피) 패킹
    const colMembers = {};
    for (const name of names) (colMembers[node[name].stream] || (colMembers[node[name].stream] = [])).push(name);
    const cols = COLS.filter((s) => colMembers[s]);
    let totalLanes = 0;
    const colInfo = [];
    for (const s of cols) {
      // 같은 순서의 정당을 최신순으로 놓고, 막대보다 긴 이름까지 자리를 남긴다.
      // order 오름차순 처리 + 같은 order lane만 시간겹침 없을 때 재사용 → 서로 안 섞여
      // 좌우 단조 보장(낮은 order가 항상 왼쪽). 새 order는 뒤에 append되어 자연히 좌→우 정렬.
      const ord = (x) => (node[x].info.order != null ? node[x].info.order : 1e3);
      const sorted = colMembers[s].slice().sort((a, b) => (ord(a) - ord(b)) || (node[b].d - node[a].d));
      const laneEnd = [], laneOrd = [];
      for (const nm of sorted) {
        const n = node[nm], o = ord(nm);
        let lane = -1;
        for (let i = 0; i < laneEnd.length; i++) {
          if (laneOrd[i] === o && laneEnd[i] <= yScale(n.d) + 0.01) { lane = i; break; }
        }
        if (lane < 0) { lane = laneEnd.length; laneEnd.push(0); laneOrd.push(o); }
        const end = Math.max(yScale(n.f), yScale(n.d) + [...nm].length * labelFS + 6);
        plotBottom = Math.max(plotBottom, end);
        laneEnd[lane] = end;
        n.lane = lane;
      }
      const nLanes = laneEnd.length || 1;
      colInfo.push({ stream: s, nLanes, startLane: totalLanes });
      totalLanes += nLanes;
    }
    // 좁은 화면에서도 각 정당 이름이 옆 막대에 겹치지 않게 한다.
    const fixed = PAD_L + PAD_R + (cols.length - 1) * COL_GAP;
    const W = Math.max(host.clientWidth, fixed + totalLanes * 29);
    const laneW = (W - fixed) / totalLanes;
    const BAR_W = 10;
    colInfo.forEach((c, i) => {
      c.x = PAD_L + c.startLane * laneW + i * COL_GAP;
      for (const nm of colMembers[c.stream]) node[nm].x = c.x + node[nm].lane * laneW;
    });
    const H = Math.ceil(plotBottom) + PAD_B;

    const out = [`<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="lin-svg" data-map-host="lineage" xmlns="http://www.w3.org/2000/svg">`];

    // 연도 가로 그리드
    for (let yr = Math.ceil(minY / 10) * 10; yr <= maxY; yr += 10) {
      const y = yScale(yr);
      out.push(`<line x1="${PAD_L - 8}" y1="${y.toFixed(1)}" x2="${W}" y2="${y.toFixed(1)}" class="lin-grid"/>`);
      out.push(`<text x="12" y="${y.toFixed(1)}" transform="rotate(-90 12 ${y.toFixed(1)})" text-anchor="middle" class="lin-year">${yr}</text>`);
    }

    // 스펙트럼 양 끝(진보/보수)만 표시 — 중도 위치는 주관적이라 중간 라벨·구획 생략.
    const ay = PAD_T - 22;
    out.push(`<line x1="${(PAD_L + 48).toFixed(1)}" y1="${ay - 4}" x2="${(W - 60).toFixed(1)}" y2="${ay - 4}" class="lin-axis"/>`);
    out.push(`<text x="${PAD_L}" y="${ay}" class="lin-pole" text-anchor="start">◀ 진보</text>`);
    out.push(`<text x="${W - 8}" y="${ay}" class="lin-pole" text-anchor="end">보수 ▶</text>`);

    // 엣지 — pred 끝(위) → succ 시작(아래보다 위). 세로 베지어.
    for (const [a, c] of edges) {
      const na = node[a], nc = node[c];
      // '기타' 계열은 컬럼 밖이라 x가 없다(아래 텍스트 목록으로 나간다). 그런 노드에
      // 닿는 선을 그리려 하면 d="MNaN,…"이 되어 SVG가 통째로 콘솔 에러를 낸다.
      // 실제로 자유당(2020)→자유민주당(2021) edge가 생기자 그렇게 됐다.
      // 그릴 수 없는 선은 그리지 않는다 — 두 끝이 다 컬럼에 있을 때만 잇는다.
      if (na.x == null || nc.x == null) continue;
      // 분당(split): 모정당이 존속하므로 분당 시점(자식 창당년)에서 가지치기.
      // 합당·개명: 모정당이 끝나며 이어지므로 모정당 종료점에서.
      const isSplit = nc.info.relation === 'split';
      const x1 = na.x + BAR_W / 2, y1 = yScale(isSplit ? Math.min(nc.f, na.d) : na.d);
      const x2 = nc.x + BAR_W / 2, y2 = yScale(nc.f);
      const col = REL_COLOR[nc.info.relation] || '#8a8f98';
      const dy = Math.max(12, Math.abs(y1 - y2) * 0.4);
      out.push(`<path d="M${x1.toFixed(1)},${y1.toFixed(1)} C${x1.toFixed(1)},${(y1 - dy).toFixed(1)} ${x2.toFixed(1)},${(y2 + dy).toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}" class="lin-edge" stroke="${col}"/>`);
    }

    // 막대(세로) + 라벨(폭 여유 시) — 스펙트럼 컬럼만
    for (const name of names) {
      const n = node[name];
      if (n.stream === "기타") continue;
      const yT = yScale(n.d), h = Math.max(yScale(n.f) - yT, 4);
      const col = color(name);
      out.push(`<a href="/party/${encodeURIComponent(name)}/" class="lin-node" aria-label="${esc(name)}">`);
      out.push(`<rect x="${n.x.toFixed(1)}" y="${yT.toFixed(1)}" width="${BAR_W.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${col}" class="lin-bar"><title>${esc(name)}${n.info.abbr ? ' (' + esc(n.info.abbr) + ')' : ''} · ${esc(n.info.founded || '')}~${esc(n.info.dissolved || '현재')}</title></rect>`);
      const lx = (n.x + BAR_W + 1).toFixed(1);
      const tsp = [...name].map((ch, i) => `<tspan x="${lx}" dy="${i ? '1em' : '0'}">${esc(ch)}</tspan>`).join('');
      out.push(`<text x="${lx}" y="${(yT + labelFS).toFixed(1)}" class="lin-bar-label" style="font-size:${labelFS}px">${tsp}</text>`);
      out.push(`</a>`);
    }

    out.push('</svg>');
    // 기타 계열은 아래 정당 목록에 이미 있다.
    host.innerHTML = out.join('');
  }

  const chart = document.querySelector('.lin-chart');
  if (chart) chart.open = matchMedia('(min-width: 960px)').matches;
  const find = document.getElementById('lin-find');
  if (find) {
    const input = find.querySelector('input');
    const result = find.querySelector('ul');
    const status = find.querySelector('[role="status"]');
    const directory = document.querySelector('.ph-sec[aria-label="정당 목록"]');
    const items = [...directory.querySelectorAll('.pi-group li')];
    const norm = s => s.replace(/\s+/g, '').toLowerCase();
    const search = () => {
      const q = norm(input.value);
      const matches = q ? items.filter(li => norm(li.querySelector('a').textContent).includes(q)) : [];
      result.replaceChildren(...matches.map(li => li.cloneNode(true)));
      status.textContent = q ? (matches.length ? `검색 결과 ${matches.length}개` : '일치하는 정당이 없습니다.') : '';
      if (chart) chart.hidden = !!q;
      directory.hidden = !!q;
    };
    find.hidden = false;
    input.addEventListener('input', search);
    search();
  }
  document.addEventListener('DOMContentLoaded', main);
  let rt = null;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(main, 200); });
})();
