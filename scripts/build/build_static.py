"""정적 HTML prerender — SEO 위해 회차·직위별 페이지 생성.

polls.html(지선 도구) / history.html을 템플릿으로, manifest.json + elections.json 읽어
서브 디렉터리에 각각 고유 title·meta·OG·initial state 가 박힌 HTML 출력.
루트 index.html은 대시보드(별도 손작성, 프리렌더 안 함).

생성 경로:
  polls 페이지 (지선 9회 여론조사):
    /governor/index.html      (광역단체장)
    /mayor/index.html         (기초단체장)
    /superintendent/index.html(교육감)
    /party/index.html         (정당지지)

  history 페이지:
    /history/presidential/{n}/index.html
    /history/national-assembly/{n}/index.html
    /history/local/{n}/{office_slug}/index.html

polls.html / history.html 자체는 그대로 — 기본(광역/대선) 페이지로 동작.
"""
from __future__ import annotations
import json
import re
import sys
from datetime import date
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_sitemap as _sitemap   # noqa: E402  포괄 sitemap(+robots) 단일 출처
import result_tables as _rt        # noqa: E402  결과 표 — archive와 같은 것을 쓴다
import view_registry as _vr        # noqa: E402  뷰 라벨 — 네 번째 표를 만들지 않는다

ROOT = Path(__file__).resolve().parents[2]
INDEX_TEMPLATE = ROOT / 'polls.html'   # 지선 직위 페이지(/governor/ 등) 템플릿. 루트 index.html은 대시보드(별도, 프리렌더 안 함)
HISTORY_TEMPLATE = ROOT / 'history.html'
MANIFEST = ROOT / 'data/results/manifest.json'
ELECTIONS = ROOT / 'data/elections.json'

SITE = 'https://polis.ysw.kr'  # canonical base. robots/sitemap에 사용.

# polls office → URL slug + Korean label
OFFICE_SLUG = {
    '광역단체장': 'governor',
    '기초단체장': 'mayor',
    '교육감':     'superintendent',
    '정당지지':   'party',
}

# history 지선 office (5/6/7/8회) — 광역·기초·교육감만
LOCAL_OFFICE_SLUG = {
    '광역단체장': 'governor',
    '기초단체장': 'mayor',
    '교육감':     'superintendent',
}

TYPE_LABEL = {
    'presidential':      '대선',
    'national_assembly': '총선',
    'local':             '지선',
}
# 제목 앞머리용 — 사람이 검색창에 치는 이름. TYPE_LABEL은 화면 라벨용 내부 약어라
# 제목에 쓰면 아무도 찾지 않는 말이 제일 좋은 자리를 차지한다('지선 결과' 0회 검색).
TYPE_QUERY = {
    'presidential':      '대통령선거',
    'national_assembly': '총선',
    'local':             '지방선거',
}
# 회차 단위 — 대선·총선은 '대'(사람·기관 연속), 지선은 '회'(반복 행사).
TYPE_UNIT = {'presidential': '대', 'national_assembly': '대', 'local': '회'}
TYPE_SLUG = {
    'presidential':      'presidential',
    'national_assembly': 'national-assembly',
    'local':             'local',
}


def replace_meta(html: str, title: str, description: str, canonical: str, init_state: dict, og_image: str = None) -> str:
    """템플릿에서 title/desc/og/canonical/initial-state 부분을 새 값으로 치환.
    og_image 주면 선거별 결과지도 카드로 og:image·twitter:image 교체."""
    import re
    html = re.sub(r'<title>[^<]*</title>', f'<title>{title}</title>', html, count=1)
    if og_image:
        html = re.sub(r'<meta property="og:image" content="[^"]*">',
                      f'<meta property="og:image" content="{og_image}">', html, count=1)
        html = re.sub(r'<meta name="twitter:image" content="[^"]*">',
                      f'<meta name="twitter:image" content="{og_image}">', html, count=1)
    html = re.sub(
        r'<meta name="description" content="[^"]*">',
        f'<meta name="description" content="{description}">',
        html, count=1,
    )
    html = re.sub(
        r'<meta property="og:title" content="[^"]*">',
        f'<meta property="og:title" content="{title}">',
        html, count=1,
    )
    html = re.sub(
        r'<meta property="og:description" content="[^"]*">',
        f'<meta property="og:description" content="{description}">',
        html, count=1,
    )
    html = re.sub(
        r'<link rel="canonical" href="[^"]*">',
        f'<link rel="canonical" href="{canonical}">',
        html, count=1,
    )
    html = re.sub(
        r'<script id="initial-state">[^<]*</script>',
        f'<script id="initial-state">window.__INITIAL_STATE__ = {json.dumps(init_state, ensure_ascii=False)};</script>',
        html, count=1,
    )
    return html


def write_page(path: Path, html: str):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(html, encoding='utf-8')




def _ko_date(d: str) -> str:
    """'2025-01-18' → '2025년 1월 18일'. 모양이 다르면 그대로 둔다."""
    m = re.fullmatch(r'(\d{4})-(\d{2})-(\d{2})', str(d or ''))
    return f'{m[1]}년 {int(m[2])}월 {int(m[3])}일' if m else str(d or '')


def _eul(word: str) -> str:
    """받침 유무로 을/를. '광역단체장을(를)'처럼 두 개를 다 적으면 기계가 쓴 티가 난다."""
    if not word:
        return '를'
    c = ord(word[-1])
    if not (0xAC00 <= c <= 0xD7A3):     # 한글 음절이 아니면 판단하지 않는다
        return '를'
    return '을' if (c - 0xAC00) % 28 else '를'


# 시군구명 → /region/ slug. 모호하지 않은 것만 — '중구'는 여러 시도에 있어
# sido 없이는 어디인지 정할 수 없다(build_person_pages와 같은 규칙).
_REGION_SLUG: dict | None = None


def _region_slug(sido: str, sigungu: str) -> str:
    global _REGION_SLUG
    if _REGION_SLUG is None:
        _REGION_SLUG = {d.name for d in sorted((ROOT / 'region').iterdir())
                        if d.is_dir()} if (ROOT / 'region').exists() else set()
    cand = f'{sido}-{sigungu}'
    return cand if cand in _REGION_SLUG else ''


# 직위 페이지가 쓸 지도 host. 여론조사 페이지와 **같은 그림을 가리킨다** — 같은 회차의
# 같은 지도이므로 두 번 찍을 이유가 없다. 교육감은 정당을 표방하지 않아 '조사 1위 vs
# 실제 1위'를 비교할 것이 없다(그림도 없는 게 맞다). 정당지지는 지도가 아니다.
OFFICE_MAP_HOST = {'광역단체장': 'pollgov', '기초단체장': 'pollmayor'}


def office_siblings(office_ko: str) -> str:
    """직위 네 쪽이 서로를 건다.

    막는 사고: /superintendent/(교육감)와 /party/(정당지지)가 **어느 정적 페이지에서도
    링크되지 않았다**(2026-08-28 관측: sitemap 687쪽 중 인바운드 0인 것이 이 둘뿐).
    홈 대시보드가 광역단체장·기초단체장만 패널로 걸어서, 나머지 둘은 sitemap에만
    있었다 — 2026-07 미색인 사고의 '고아' 조합 그대로다.

    형제끼리 잇는 게 가장 자연스럽다. 같은 선거의 다른 직위이고, 읽는 사람도 직위를
    바꿔 가며 본다.
    """
    others = [(ko, slug) for ko, slug in OFFICE_SLUG.items() if ko != office_ko]
    if not others:
        return ''
    li = ' · '.join(f'<a href="/{slug}/">{_esc(ko)}</a>' for ko, slug in others)
    return (f'<p class="pe-static-links">다른 조사: {li}</p>')


def office_figures(office_ko: str) -> str:
    """직위 페이지의 지도 그림.

    네 페이지가 polls.html 한 틀에서 나와 렌더 전 본문이 완전히 같았던 자리다.
    글은 office_static_block이 갈랐고, 그림도 직위마다 다른 것을 건다.
    """
    host = OFFICE_MAP_HOST.get(office_ko)
    if not host:
        return ''
    idx = ROOT / 'data' / 'polls' / 'election_index.json'
    try:
        cur = next(e['slug'] for e in json.loads(idx.read_text(encoding='utf-8'))
                   if 'local' in e['slug'])
    except Exception:                                            # noqa: BLE001
        return ''
    caps = _poll_captures().get(cur) or {}
    figs = []
    for key, m in sorted(caps.items(), key=lambda kv: _vr.page_rank(
            kv[1].get('host') or '', kv[1].get('mode'))):
        if m.get('host') != host or not m.get('page'):
            continue
        f = ROOT / 'og' / 'polls' / cur / f'{key}.png'
        wh = _rt.png_size(f) if f.is_file() else None
        if wh:
            figs.append(_rt.fig(cur, key, m, wh[0], wh[1],
                                f'2026 지방선거 {office_ko}', base='/og/polls'))
    return ('<div class="map-fig-grid pe-figs">' + ''.join(figs) + '</div>') if figs else ''


def office_static_block(office_ko: str) -> str:
    """직위 페이지(/governor/ 등)의 그 직위만의 정적 내용.

    네 페이지가 polls.html 한 틀에서 나오면서 렌더 전 본문이 1,228자로 **완전히
    같았다**(감사: top 중복 4). 화면에서는 JS가 직위별로 다른 것을 그리지만,
    크롤러가 보는 문서는 넷 다 같은 문서다 — 그중 셋은 sitemap priority 0.9다.
    /polls/{slug}/에서 쓴 방법(PE_STATIC)을 그대로 직위에도 적용한다.

    없는 것은 적지 않는다 — 조사가 0건이면 빈 문자열을 돌려주고 마커만 지워진다.
    """
    path = ROOT / 'data' / 'polls' / 'aggregated.json'
    if not path.exists():
        return ''
    try:
        polls = json.loads(path.read_text(encoding='utf-8')).get('polls') or []
    except Exception:                                            # noqa: BLE001
        return ''
    sel = [p for p in polls
           if p.get('office_level') == office_ko and not p.get('is_self_poll')]
    if not sel:
        return ''
    ends = sorted(p['period_end'] for p in sel if p.get('period_end'))
    agencies = sorted({p.get('agency', '') for p in sel if p.get('agency')})
    span = (f'{_esc(_ko_date(ends[0]))}부터 {_esc(_ko_date(ends[-1]))}까지 '
            if ends else '')

    # 지역 분포 — 조사가 많이 몰린 곳부터. 지역 페이지로 나가는 길이기도 하다.
    counts: dict = {}
    for p in sel:
        sido, sigungu = p.get('sido') or '', p.get('sigungu') or ''
        # 9회 지선은 광주+전남이 전남광주특별시 하나로 광역 선거를 치렀다. 통합 전 조사는
        # 옛 이름으로 등록돼 있어, 그대로 세면 한 지역이 셋('18곳')이 된다.
        # 기초는 종전 시군구로 뽑으므로 옛 시도 쪽(지역 페이지가 있는 쪽)으로 붙인다.
        if office_ko == '기초단체장':
            if sido == '전남광주특별시':
                sido = next((o for o in ('전라남도', '광주광역시')
                             if _region_slug(o, sigungu)), sido)
        elif sido in ('광주광역시', '전라남도'):
            sido = '전남광주특별시'
        key = (sido, sigungu) if office_ko == '기초단체장' else (sido, '')
        if key[0]:
            counts[key] = counts.get(key, 0) + 1
    top = sorted(counts.items(), key=lambda x: (-x[1], x[0]))[:12]
    items = []
    for (sido, sigungu), c in top:
        label = f'{sido} {sigungu}'.strip()
        slug = _region_slug(sido, sigungu) if sigungu else ''
        inner = (f'<a href="/region/{quote(slug)}/">{_esc(label)}</a>'
                 if slug else _esc(label))
        items.append(f'<li>{inner} <span class="pe-n">{c}건</span></li>')
    region_html = (f'<details class="pe-static-more"><summary>조사가 많은 지역'
                   f'</summary>'
                   f'<ul class="pe-agency-list">{"".join(items)}</ul></details>'
                   ) if items else ''

    li = ''.join(f'<li>{_esc(a)}</li>' for a in agencies[:8])
    more = f'<li>외 {len(agencies) - 8}곳</li>' if len(agencies) > 8 else ''
    return (
        f'<section class="pe-static"><h1 class="pe-static-title">'
        f'2026 지방선거 {_esc(office_ko)} 여론조사</h1>'
        f'<p class="pe-static-lede">2026년 6월 3일 제9회 전국동시지방선거 '
        f'{_esc(office_ko)}{_eul(office_ko)} 두고 {span}'
        f'{len(agencies)}개 기관이 중앙선거여론조사심의위원회에 등록·공표한 조사 '
        f'<b>{len(sel):,}건</b>입니다.</p>'
        f'<p class="pe-static-lede">기관마다 표본과 방법이 달라 같은 지역에서도 '
        f'숫자가 갈립니다.</p>'
        f'{region_html}'
        f'<details class="pe-static-more"><summary>조사기관 목록</summary>'
        f'<ul class="pe-agency-list">{li}{more}</ul></details>'
        + office_figures(office_ko)
        + office_siblings(office_ko)
        + f'<p class="pe-static-links"><a href="/archive/9th-local-2026/">'
        f'제9회 지방선거 결과 보기</a></p></section>'
    )


def build_polls(urls: list):
    template = _strip_hub(INDEX_TEMPLATE.read_text(encoding='utf-8'))
    n_made = 0
    # 루트 / 도 sitemap에 포함 (가장 높은 priority)
    urls.append(('/', '1.0', 'daily'))
    for office_ko, slug in OFFICE_SLUG.items():
        # 정당지지는 후보를 묻는 조사가 아니다 — 꼬리말을 직위에 맞춘다.
        tail = '정당 지지율' if office_ko == '정당지지' else '후보 지지율'
        title = f'2026 지방선거 {office_ko} 여론조사 — 제9회 지선 {tail} | polis'
        desc = (f'2026 제9회 전국동시지방선거 {office_ko} 여론조사를 시도·시군구별로 봅니다. '
                f'중앙선거여론조사심의위원회에 등록된 조사만 인용합니다.')
        canon = f'/{slug}/'
        html = replace_meta(template, title, desc, canon, {'office': office_ko})
        blk = office_static_block(office_ko)
        if not blk:
            raise SystemExit(f'office_static_block 비었음: {office_ko} — '
                             '네 직위 페이지가 다시 같은 문서가 된다')
        html = html.replace('<!-- PE_STATIC --><!-- /PE_STATIC -->', blk, 1)
        write_page(ROOT / slug / 'index.html', html)
        urls.append((canon, '0.9', 'daily'))
        n_made += 1
    print(f'polls: {n_made}')


ELECTIONS_DIR = ROOT / 'data' / 'elections'


# 폴 viz 지원 종류 — 지선(시도/시군구)·대선(시도 비례+후보추이)·총선(정당추이; 지역구 hex는 후속).
POLL_VIZ_KINDS = ('local', 'presidential', 'general_election')


_ACC_CACHE: dict | None = None


def _accuracy_summary(slug: str) -> dict | None:
    """회차 → {직위: {unit, match, total, miss}}. miss는 빗나간 지역만."""
    global _ACC_CACHE
    if _ACC_CACHE is None:
        f = ROOT / 'data' / 'polls' / 'accuracy.json'
        try:
            _ACC_CACHE = json.loads(f.read_text(encoding='utf-8'))['elections']
        except Exception:
            _ACC_CACHE = {}
    e = _ACC_CACHE.get(slug)
    if not e:
        return None
    out = {}
    for off, o in (e.get('offices') or {}).items():
        out[off] = {
            'unit': o.get('unit'),
            'match': o.get('match'),
            'total': o.get('total'),
            # judged — **비교한 지역 전부**. 값이 있으면 빗나감(그 값이 여론조사
            # 1위 정당 = 점선 테두리색), null이면 적중. 키에 없으면 비교 못 함.
            # 빗나간 것만 주면 '적중'과 '조사 없음'을 화면이 구분 못 해서,
            # 상세 패널이 제 나름대로 다시 세게 된다(그게 어긋남의 씨앗이다).
            'judged': {r['region']: (r.get('poll') or {}).get('party') if r['hit'] is False else None
                       for r in (o.get('rows') or []) if r.get('hit') is not None},
        }
    return out or None


def _poll_election_meta(el: dict) -> dict | None:
    """elections/{id}.json → per-election 폴 페이지 __INITIAL_STATE__.election.
    aggregated 폴 데이터가 실재하고 viz 지원 종류인 회차만."""
    kind = el.get('kind')
    if kind not in POLL_VIZ_KINDS:
        return None
    ar = el.get('archive') or {}
    polls_path = ar.get('polls_path')
    if not polls_path or not (ROOT / polls_path).exists():
        return None
    bo = el.get('blackout') or {}
    date_s = el.get('date', '')
    # 블랙아웃 없으면(옛 회차) 선거일 기준 기본값 — 과거라 어차피 비활성.
    bstart = bo.get('start') or (date_s + 'T00:00:00+09:00')
    bend = bo.get('end') or (date_s + 'T18:00:00+09:00')
    roster = f'data/raw/nec_roster_{el.get("n")}th.json' if kind == 'local' else None
    results_path = ar.get('results_path') or ''
    # 기초단체장 등 시군구 단위 결과가 별도 파일(.sigungu.json)에 있는 회차(7·8회) — 있으면 함께 주입해 병합 로드.
    sigungu_results = results_path[:-5] + '.sigungu.json' if results_path.endswith('.json') else ''
    return {
        'slug': el['id'],
        'name': el['name'],
        'date': date_s,
        # 여론조사 1위 vs 실제 1위 — **계산은 빌드가 한다**(build_poll_accuracy.py).
        # 런타임은 읽기만 한다. 예전엔 JS가 직접 셌고, 그래서 페이지 제목이 '적중률'인데
        # 본문엔 그 숫자가 없었다(색인이 못 본다). 옮기며 JS 결함 둘이 드러났다 —
        # 대선이 candidates[0]을 정렬 없이 1위로 쓰던 것, 9회 지선이 전남광주 통합
        # 선거를 통째로 빠뜨리던 것. accuracy.json의 _runtime_diff에 적혀 있다.
        #
        # 전체 파일은 784KB라 통째로 보내지 않는다. 화면이 실제로 쓰는 것만 —
        # 직위별 match/total/unit과 **빗나간 지역의 조사 1위 정당**(점선 테두리색).
        # 회차당 최대 2.3KB라 새 fetch 없이 __INITIAL_STATE__에 인라인된다.
        'accuracy': _accuracy_summary(el['id']),
        'n': el.get('n'),
        'blackout_start': bstart,
        'blackout_end': bend,
        'polls_path': polls_path,
        'results_path': results_path,
        'results_sigungu_path': sigungu_results if (sigungu_results and (ROOT / sigungu_results).exists()) else None,
        'roster_path': roster if (roster and (ROOT / roster).exists()) else None,
        'kind': kind,
    }


_ACC_FULL: dict | None = None


def _acc_full() -> dict:
    global _ACC_FULL
    if _ACC_FULL is None:
        f = ROOT / 'data' / 'polls' / 'accuracy.json'
        try:
            _ACC_FULL = json.loads(f.read_text(encoding='utf-8'))['elections']
        except Exception:                                        # noqa: BLE001
            _ACC_FULL = {}
    return _ACC_FULL


_PARTIES = None


def _canon_party(name: str | None, date_s: str) -> str:
    """표시용 정당명 — 약칭을 정식명으로. 같은 열에 '민주당'과 '더불어민주당'이
    섞이면 읽는 사람에겐 데이터 오류로 보인다. 정본은 data/parties/registry.json이고,
    '민주당'처럼 시점별로 다른 당인 이름은 선거일 맥락으로 가른다."""
    global _PARTIES
    if not name:
        return ''
    if _PARTIES is None:
        sys.path.insert(0, str(ROOT / 'scripts' / 'build'))
        import poll_accuracy as _pa
        _PARTIES = _pa.Parties()
    return _PARTIES.canon(name, date_s) or name


def _cand(c: dict | None, date_s: str = '') -> str:
    """후보 한 명 — '이재명 46.0% (더불어민주당)'. 정당지지 조사는 이름이 없다."""
    if not c:
        return '—'
    party = _canon_party(c.get('party'), date_s)
    who = c.get('name') or party or '—'
    pct = f" {c['pct']:.1f}%" if c.get('pct') is not None else ''
    tail = f" ({_esc(party)})" if party and c.get('name') else ''
    return f'{_esc(who)}{pct}{tail}'


def _cite_li(c: dict) -> str:
    """인용 한 줄. **여섯 항목이 다 들어간다** — 공직선거법·NESDC 표시 의무다.
    빠뜨리면 tests/test_poll_accuracy.py가 데이터 단계에서 이미 잡는다."""
    bits = [f'<b>{_esc(c.get("agency") or "—")}</b>']
    if c.get('requester'):
        bits.append(f'의뢰 {_esc(c["requester"])}')
    if c.get('method'):
        bits.append(_esc(c['method']))
    if c.get('period_start') or c.get('period_end'):
        bits.append(f'{_esc(c.get("period_start") or "")}~{_esc(c.get("period_end") or "")}')
    if c.get('sample_size'):
        bits.append(f'{int(c["sample_size"]):,}명')
    if c.get('response_rate') is not None:
        bits.append(f'응답률 {c["response_rate"]}%')
    if c.get('sample_error'):
        bits.append(_esc(str(c['sample_error'])))
    li = ' · '.join(bits)
    if c.get('source_url'):
        li += f' <a href="{_esc(c["source_url"])}" rel="nofollow">NESDC</a>'
    return f'<li>{li}</li>'


def _region_label(r: str) -> str:
    return _esc(r.replace('|', ' '))


_POLL_CAP: dict | None = None


def _poll_captures() -> dict:
    global _POLL_CAP
    if _POLL_CAP is None:
        f = ROOT / 'data' / 'poll_map_captures.json'
        try:
            _POLL_CAP = json.loads(f.read_text(encoding='utf-8'))['slugs']
        except Exception:                                        # noqa: BLE001
            _POLL_CAP = {}
    return _POLL_CAP


def poll_map_figures(slug: str, title: str) -> str:
    """여론조사 지도 그림 — og/polls/{slug}/{키}.png.

    archive와 **디렉터리를 나눈다**(og/maps/ vs og/polls/). 한 곳에 섞으면 archive
    캡처가 자기가 안 찍은 키를 '옛 이름'으로 보고 지운다. 라벨은 여기서도 캡처가
    적어 둔 것을 쓴다 — 누른 버튼의 글씨가 곧 캡션이다.
    """
    caps = _poll_captures().get(slug) or {}
    figs = []
    for key, m in sorted(caps.items(), key=lambda kv: _vr.page_rank(
            kv[1].get('host') or '', kv[1].get('mode'))):
        if not m.get('page'):
            continue
        f = ROOT / 'og' / 'polls' / slug / f'{key}.png'
        if not f.is_file():
            continue
        wh = _rt.png_size(f)
        if not wh:
            continue
        figs.append(_rt.fig(slug, key, m, wh[0], wh[1], title, base='/og/polls'))
    if not figs:
        return ''
    return ('<div class="map-fig-grid pe-figs">' + ''.join(figs) + '</div>')


def poll_accuracy_block(slug: str) -> str:
    """여론조사 1위 vs 실제 1위 — **글과 표로**.

    페이지 제목이 '조사 적중률'인데 본문에 그 숫자가 없었다. 화면에는 JS가 그렸지만
    검색엔진도 공유 카드도 못 보는 자리였다(2026-08 관측: 본문 300단어, 표 0개).

    숫자는 빌드가 센 것을 그대로 쓴다(data/polls/accuracy.json). 화면도 같은 파일을
    읽으므로 글과 그림이 어긋날 자리가 없다 — tests/ui/test_poll_accuracy_runtime.mjs가
    그 계약을 고정한다.
    """
    e = _acc_full().get(slug)
    if not e:
        return ''
    parts, lede = [], []
    for off, o in e['offices'].items():
        if off == '_national' or not o.get('total'):
            continue
        pct = round(o['match'] / o['total'] * 100)
        lede.append(
            f'<div class="pe-rate"><span>{_esc(off)}<small>{_esc(o["unit"])}</small></span>'
            f'<span>{o["total"]}곳 중 <b>{o["match"]}곳</b></span><strong>{pct}%</strong></div>')
    if not lede:
        return ''
    parts.append('<section class="pe-acc"><h2>조사 1위와 개표 1위가 같은 지역</h2>'
                 + ''.join(lede) + '</section>')

    nat = e['offices'].get('_national')
    if nat and nat.get('rows'):
        rows = [[
            _esc(r['name'] or ''), _esc(_canon_party(r.get('party'), e['date'])),
            (f"{r['poll_pct']:.1f}%" if r.get('poll_pct') is not None else '—'),
            (f"{r['actual_pct']:.1f}%" if r.get('actual_pct') is not None else '—'),
            (f"{r['err']:+.1f}%P" if r.get('err') is not None else '—'),
        ] for r in nat['rows']]
        parts.append(
            '<details class="pe-static-more"><summary>전국 후보별 조사 평균과 득표율</summary>'
            f'<p class="pe-static-lede">대선 조사는 대부분 전국 단위입니다. '
            f'선거일 이전 <b>{nat["window_days"]}일</b> 안의 전국 조사 '
            f'<b>{nat["n_polls"]}건</b>을 후보별로 가중치 없이 평균해 실제 득표와 견줍니다. '
            f'선거일 뒤에 끝난 조사는 '
            f'뺐습니다.</p>'
            + _rt.table_html('pe-acc-national', '전국 — 막판 조사 평균 vs 실제 득표',
                             ['후보', '정당', '막판 조사', '실제 득표', '차이'], rows, unit='명'))
        cited = nat.get('cited') or []
        if cited:
            parts.append(
                f'<details class="pe-cites"><summary>이 표가 인용한 조사 {len(cited)}건 — '
                f'의뢰자·기관·조사기간·표본수·응답률·표본오차</summary>'
                f'<ol class="pe-cite-list">{"".join(_cite_li(c) for c in cited)}</ol>'
                f'<p class="pe-cite-note">그 밖의 사항은 중앙선거여론조사심의위원회 '
                f'홈페이지를 참조하십시오.</p></details>')

        parts.append('</details>')

    for off, o in e['offices'].items():
        if off == '_national' or not o.get('total'):
            continue
        rows = []
        for r in o['rows']:
            if r['hit'] is None:
                continue                      # 조사가 없어 비교 못 한 지역은 빼둔다
            rows.append([
                _region_label(r['region']),
                _cand(r.get('poll'), e['date']),
                _cand(r.get('actual'), e['date']),
                '적중' if r['hit'] else '<b class="pe-miss">빗나감</b>',
                str((r.get('poll') or {}).get('n_polls') or ''),
            ])
        tbl = _rt.table_html(f'pe-acc-{_slugify(off)}',
                             f'{_esc(off)} — 여론조사 1위 vs 실제 1위',
                             ['지역', '여론조사 1위', '실제 1위', '판정', '조사'], rows)
        cited = o.get('cited') or []
        cite_html = ''
        if cited:
            cite_html = (
                f'<details class="pe-cites"><summary>이 표가 인용한 조사 {len(cited)}건 — '
                f'의뢰자·기관·조사기간·표본수·응답률·표본오차</summary>'
                f'<ol class="pe-cite-list">{"".join(_cite_li(c) for c in cited)}</ol>'
                f'<p class="pe-cite-note">그 밖의 사항은 중앙선거여론조사심의위원회 '
                f'홈페이지를 참조하십시오.</p></details>')
        body = tbl + cite_html
        miss = [r['region'] for r in o['rows'] if r['hit'] is False]
        if 0 < len(miss) <= 4:
            body = f'<p>1위가 달랐던 지역은 {", ".join(_region_label(m) for m in miss)}입니다.</p>' + body
        parts.append(f'<details class="pe-static-more"><summary>{_esc(off)} '
                     f'{len(rows)}곳 비교표와 조사 출처</summary>{body}</details>')

    figures = poll_map_figures(slug, e['name'])
    if figures:
        parts.append(f'<details class="pe-static-more"><summary>지도 모아 보기</summary>{figures}</details>')

    ag = e.get('agencies') or {}
    ag_rows = ag.get('rows') or []
    if ag_rows:
        rows = [[_esc(r['agency']), f'{r["n"]}건', f'{r["hit"]}/{r["n"]}',
                 (f'{r["err"]:.1f}%P' if r.get('err') is not None else '—')]
                for r in ag_rows]
        oth = ag.get('other') or {}
        parts.append(
            '<details class="pe-static-more"><summary>조사기관별 결과와 평균 오차</summary>'
            f'<p class="pe-static-lede">선거일 기준 '
            f'<b>{ag.get("window_days", 30)}일 안</b>의 조사만, {ag.get("min_polls", 3)}건 '
            f'이상인 기관만 싣습니다'
            + (f'(그 외 {oth.get("agencies", 0)}곳 {oth.get("polls", 0)}건은 뺐습니다)'
               if oth.get('agencies') else '')
            + '. <b>순위표가 아닙니다</b> — 기관마다 조사한 지역이 다르고, 박빙 지역을 '
            f'많이 조사한 기관은 1위를 더 자주 놓칩니다. 그래서 적중률이 아니라 '
            f'<b>조사 수 순</b>으로 싣습니다. 오차는 조사 1위 후보의 지지율과 그 정당의 '
            f'실제 득표율 차이입니다.</p>'
            + _rt.table_html('pe-acc-agency', '조사기관별',
                             ['조사기관', '조사', '1위 적중', '평균 오차'], rows) + '</details>')
    return ''.join(parts)


def _slugify(s: str) -> str:
    """한글 직위명 → 안전한 id. 한글이 id에 들어가면 앵커 링크가 퍼센트 인코딩된다."""
    return {'광역단체장': 'gov', '기초단체장': 'mayor', '교육감': 'edu',
            '대통령': 'pres', '국회의원': 'district'}.get(s, 'off')


def poll_election_block(meta: dict, el: dict) -> str:
    """그 회차 여론조사의 실측 요약 — 건수·기간·기관.

    **meta는 평탄화된 dict다**(polls_path가 최상위, archive 키 없음). 원본 el에서만
    polls_window를 얻을 수 있어 둘 다 받는다 — 여기서 meta['archive']를 찾다가
    빈 문자열을 돌려줬고, 그러면 마커만 지워져 아무 티도 나지 않았다.
    """
    ar = el.get('archive') or {}
    win = ar.get('polls_window') or []
    path = ROOT / (meta.get('polls_path') or '')
    if len(win) < 2 or not path.exists():
        return ''
    try:
        polls = json.loads(path.read_text(encoding='utf-8')).get('polls') or []
    except Exception:                                            # noqa: BLE001
        return ''
    sel = [p for p in polls if p.get('period_end')
           and win[0] <= p['period_end'] <= win[1] and not p.get('is_self_poll')]
    if not sel:
        return ''
    ends = sorted(p['period_end'] for p in sel)
    agencies = sorted({p.get('agency', '') for p in sel if p.get('agency')})
    name = _esc(meta['name'])
    li = ''.join(f'<li>{_esc(a)}</li>' for a in agencies)
    return (
        f'<section class="pe-static pe-round"><h1 class="pe-static-title">{name} 여론조사</h1>'
        f'<p class="pe-static-lede">{_esc(ends[0])} ~ {_esc(ends[-1])}<br>'
        f'{len(agencies)}개 기관 · 등록 조사 <b>{len(sel):,}건</b></p>'
        + poll_accuracy_block(meta['slug'])
        + f'<details class="pe-static-more"><summary>조사기관 목록과 유의점</summary>'
        f'<p>중앙선거여론조사심의위원회에 등록·공표한 조사입니다. '
        f'조사기관마다 방법과 표본이 달라 같은 지역에서도 결과가 다를 수 있습니다.</p>'
        f'<ul class="pe-agency-list">{li}</ul></details>'
        + f'<p class="pe-static-links"><a href="/archive/{_esc(meta["slug"])}/">'
        f'{name} 결과 아카이브 →</a></p></section>')


def build_poll_elections(urls: list):
    """선거별 여론조사 vs 실제 페이지 /polls/{id}/ + 디렉터리 index.json 생성."""
    template = _strip_hub(INDEX_TEMPLATE.read_text(encoding='utf-8'))
    made = []
    for fp in sorted(ELECTIONS_DIR.glob('*.json')):
        if fp.name in ('index.json',):
            continue
        try:
            el = json.loads(fp.read_text(encoding='utf-8'))
        except Exception:
            continue
        meta = _poll_election_meta(el)
        if not meta:
            continue
        slug = meta['slug']
        n, date_s = meta['n'], meta['date']
        unit = '회' if meta['kind'] == 'local' else '대'
        short = {'presidential': '대선', 'general_election': '총선'}.get(meta['kind'], '지선')
        query = {'presidential': '대통령선거', 'general_election': '총선'}.get(meta['kind'], '지방선거')
        title = (f'{date_s[:4]} {query} 여론조사 vs 실제 결과 — '
                 f'{n}{unit} {short} 조사 적중률 | polis')
        desc = (f'{meta["name"]} 여론조사와 실제 개표 결과를 비교합니다. 중앙선거여론조사'
                f'심의위원회에 등록된 조사가 지역별로 얼마나 맞았는지 봅니다.')
        canon = f'/polls/{slug}/'
        # 공유 카드. **여론조사 페이지는 제 카드를 쓴다**(og/polls-{slug}.png,
        # build_og_maps --pages polls). 2026-08까지 결과 지도 카드를 빌려 써서,
        # '여론조사 vs 실제'를 공유하면 결과 지도가 떴다 — 페이지가 무엇을 말하는지와
        # 카드가 보여주는 것이 달랐다. 없으면 결과 카드로, 그것도 없으면 템플릿 기본값.
        _pc = ROOT / 'og' / f'polls-{slug}.png'
        _og = ROOT / 'og' / f'{slug}.png'
        og_image = (f'{SITE}/og/polls-{slug}.png' if _pc.exists()
                    else (f'{SITE}/og/{slug}.png' if _og.exists() else None))
        # __INITIAL_STATE__.election 주입 — core.js POLL_ELECTION 기본값을 덮어씀.
        html = replace_meta(template, title, desc, canon, {'election': meta}, og_image=og_image)
        # **회차 고유 내용을 정적으로.** 없으면 9개 페이지의 정적 본문이 전부 같다
        # (허브 껍데기 1,228자). 각 회차는 다른 사실을 담는 문서인데 크롤러에겐 같은
        # 페이지로 보였다. 블록이 비면 마커만 지워지고 티가 안 나므로 아래에서 검사한다.
        html = html.replace('<!-- PE_STATIC --><!-- /PE_STATIC -->',
                            poll_election_block(meta, el), 1)
        write_page(ROOT / 'polls' / slug / 'index.html', html)
        urls.append((canon, '0.6', 'monthly'))
        made.append({'slug': slug, 'name': meta['name'], 'date': date_s, 'n': n})
    # 디렉터리 — 루트 /polls.html·각 페이지가 fetch (날짜 desc).
    made_sorted = sorted(made, key=lambda m: m['date'], reverse=True)
    idx_path = ROOT / 'data' / 'polls' / 'election_index.json'
    idx_path.write_text(json.dumps(made_sorted, ensure_ascii=False), encoding='utf-8')
    _write_poll_index_block(made_sorted)
    _write_poll_acc_hub(made_sorted)
    print(f'poll-elections: {len(made)} ({", ".join(m["slug"] for m in made_sorted)})')


# ⚠️ 여는 마커 뒤에 주석이 붙는다(<!-- POLL_ACC_HUB — build_static.py … -->).
# '-->'까지 딱 맞춰 쓰면 채워진 블록을 못 잡아 파생 페이지에 새어 나간다 — 실제로
# governor/index.html에 허브 표가 복사됐다.
HUB_RE = re.compile(r'<!-- POLL_ACC_HUB[\s\S]*?<!-- /POLL_ACC_HUB -->')


INTRO_RE = re.compile(r'[ \t]*<section class="intro">[\s\S]*?</section>\n?')


def _strip_intro(html: str) -> str:
    """파생 페이지에서 허브 머리말(h1 '여론조사'와 허브 소개)을 걷는다.

    직위·회차 페이지는 PE_STATIC의 h1이 제목이다. 허브 h1을 그대로 두면 제목 둘이
    연달아 나온다('2026 지방선거 광역단체장 여론조사' 다음에 '여론조사').
    """
    return INTRO_RE.sub('', html, count=1)


def _strip_hub(template: str) -> str:
    """파생 페이지에서 허브 전용 블록을 비운다.

    ⚠️ polls.html은 **허브이자 14쪽의 틀**이다. 허브 표를 그냥 넣으면 직위 페이지
    4쪽과 회차 페이지 9쪽에 같은 표가 복사된다 — 중복 본문은 이 저장소가 2026-07에
    이미 크게 물린 사고다(history 프리렌더 66쪽이 서로 완전히 같아 대거 보류됐다).
    """
    return _strip_intro(
        HUB_RE.sub('<!-- POLL_ACC_HUB --><!-- /POLL_ACC_HUB -->', template, count=1))


def _write_poll_acc_hub(made_sorted: list) -> None:
    """허브에 **회차 간** 적중률 표. 다른 데 없는 것이다 — 2016년 이후 아홉 번의
    선거에서 여론조사가 얼마나 맞았는지를 한 표로 본다.

    ⚠️ 계열마다 **세는 단위가 다르다**. 총선은 지역구, 대선은 시도 1위, 지선은
    광역단체장이다. 서로 다른 기준을 같은 척도로 비교하지 않도록 종류별로 나누고,
    각 선거의 비교 대상을 선거명 아래에 표시한다.
    """
    src = ROOT / 'polls.html'
    if not src.exists():
        return
    acc = _acc_full()
    GROUP = [('presidential', '대통령선거'), ('general_election', '국회의원선거'),
             ('local', '전국동시지방선거')]
    HEAD = {'presidential': '대통령', 'general_election': '국회의원',
            'local': '광역단체장'}
    sections = []
    for kind, ko in GROUP:
        rows = []
        for m in sorted(made_sorted, key=lambda x: x['date'], reverse=True):
            e = acc.get(m['slug'])
            if not e or e['kind'] != kind:
                continue
            o = (e.get('offices') or {}).get(HEAD[kind])
            if not o or not o.get('total'):
                continue
            pct = round(o['match'] / o['total'] * 100)
            rows.append([
                f'<a href="/polls/{m["slug"]}/">{_esc(m["name"])}</a>'
                f'<span class="poll-acc-meta">{_esc(m["date"])}</span>'
                f'<span class="poll-acc-meta">{_esc(HEAD[kind])} ({_esc(o["unit"])})</span>',
                f'{o["match"]}/{o["total"]}', f'{pct}%',
            ])
        sections.append(_rt.table_html(
            f'poll-acc-{kind}', ko,
            ['선거', '일치', '비율'], rows, unit='번'))
    body = ''.join(s for s in sections if s)
    if not body:
        return
    note = ('<p class="pe-static-lede">여론조사 1위와 개표 1위가 일치한 지역의 비율입니다.</p>'
            '<details class="pe-static-more"><summary>선거별 비교 기준</summary>'
            '<p>2016년 이후 중앙선거여론조사심의위원회에 등록된 조사를 비교합니다. '
            '대선은 시도, 총선은 지역구, 지방선거는 광역단체장 선거 단위로 셉니다. '
            '단위가 달라 선거 종류 간 비율은 직접 비교할 수 없습니다.</p></details>')
    block = ('<!-- POLL_ACC_HUB — build_static.py 자동 갱신. 손수정 X.\n'
             '         ⚠️ polls.html은 14쪽의 틀이기도 하다 — 파생 페이지는 _strip_hub가 비운다. -->\n'
             '    <section class="pe-static" id="poll-acc-hub">\n'
             '    <h2 class="pe-static-title">여론조사는 얼마나 맞았나</h2>\n'
             f'    {note}{body}\n'
             '    </section>\n'
             '    <!-- /POLL_ACC_HUB -->')
    html = src.read_text(encoding='utf-8')
    new = HUB_RE.sub(lambda _: block, html, count=1)
    if new != html:
        src.write_text(new, encoding='utf-8')


def _write_poll_index_block(made_sorted: list):
    """polls.html의 정적 시드 목록 갱신 — 손으로 관리하면 회차가 늘 때마다 어긋난다."""
    src = ROOT / 'polls.html'
    if not src.exists():
        return
    html = src.read_text(encoding='utf-8')
    items = ''.join(
        f'<li><a href="/polls/{m["slug"]}/">{_esc(m["name"])} 여론조사 vs 실제</a> '
        f'<span>{m["date"]}</span></li>' for m in made_sorted)
    block = ('<!-- POLL_INDEX_START — build_static.py 자동 갱신. 손수정 X.\n'
             '           election-index.js가 로드되면 타임라인으로 교체한다. JS 없이도(그리고 크롤러가\n'
             '           렌더하기 전에도) 회차별 페이지로 가는 링크가 HTML에 남게 하는 것이 목적. -->\n'
             f'      <ul class="poll-tl-fallback">{items}</ul>\n'
             '      <!-- POLL_INDEX_END -->')
    new = re.sub(r'<!-- POLL_INDEX_START[\s\S]*?POLL_INDEX_END -->', block, html, count=1)
    if new != html:
        src.write_text(new, encoding='utf-8')



# --- 프리렌더 본문 주입 -------------------------------------------------------
# history 프리렌더 66개는 title/desc만 다르고 <body> 텍스트가 서로 완전히 같았다.
# 구글이 '크롤링됨 - 색인 생성되지 않음'으로 대거 보류한 직접 원인이다(중복 콘텐츠).
# 회차별 사실(당선인·투표율·날짜)을 intro에 찍어 페이지마다 다른 내용을 갖게 하고,
# 해당 회차 아카이브로 나가는 링크도 함께 넣는다(내부 링크 심도 개선).

def _esc(x) -> str:
    return (str(x if x is not None else '').replace('&', '&amp;')
            .replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;'))


def archive_slug_map() -> dict:
    """(type, n) → archive slug. 없으면 링크를 걸지 않는다."""
    try:
        idx = json.loads((ROOT / 'data/archive_index.json').read_text(encoding='utf-8'))
    except Exception:
        return {}
    return {(a.get('type'), a.get('n')): a.get('slug') for a in idx if a.get('slug')}


def intro_block(h1: str, lede: str, extra: str = '') -> str:
    return (f'<section class="intro">\n    <h1>{h1}</h1>\n'
            f'    <p class="lede">{lede}</p>\n{extra}  </section>')



# history 회차 페이지는 archive와 **같은 선거를 다른 축으로** 보는 화면이다. 그래서
# 표도 같은 것을 쓴다(scripts/build/result_tables.py). 직위 축이 하나 더 있을 뿐이다.
#
# 이 페이지들은 원래 본문이 "데이터 불러오는 중…" 648자가 전부였다 — 66쪽이 서로
# 거의 같은 문서였고, 2026-07에 대거 '크롤링됨-미색인'으로 묶인 자리다.
# 표의 단위는 **그 화면이 보여주는 단위**와 맞춘다. 대선 회차 페이지는 시군구 hex를
# 그리므로 표도 시군구다(시도 17행만 적으면 화면과 글이 다른 걸 말한다).
#   (type, office) → (tc, scope, 지역 열 키, 지역 열 이름, 표 제목)

# history 회차 페이지의 그림은 **새로 만들지 않는다.** {type,n}은 archive slug 하나로
# 정확히 대응하므로(archive_slug_map) 같은 PNG를 가리키면 된다. 회차는 같은 선거를
# 다른 축으로 보는 화면이지 다른 선거가 아니다.
#
# 어느 그림을 걸지는 **레지스트리가 정한다**(data/view_registry.json):
#   hosts[].offices  직위별 페이지가 어느 지도를 걸지. 지선 기초단체장 쪽에
#                    광역단체장 지도를 걸면 화면과 그림이 다른 걸 말한다.
#   hosts[].page     그 host의 어느 모드를 본문에 낼지. 캡처는 모든 모드를 찍지만
#                    전부 걸면 총선 회차 페이지가 8장에서 13장이 된다.
# 옛 HIST_VIEW_PREFER(여기 손으로 적힌 11개 키)를 레지스트리로 옮긴 것 —
# 네 번째 표를 만들지 않으려고.


_POLL_SLUGS: set | None = None


def has_poll_page(slug: str) -> bool:
    """그 회차에 /polls/{slug}/ 가 있는가."""
    global _POLL_SLUGS
    if _POLL_SLUGS is None:
        f = ROOT / 'data' / 'polls' / 'election_index.json'
        try:
            _POLL_SLUGS = {e['slug'] for e in json.loads(f.read_text(encoding='utf-8'))}
        except Exception:                                        # noqa: BLE001
            _POLL_SLUGS = set()
    return slug in _POLL_SLUGS


def local_offices_for(n: int) -> list[tuple[str, str]]:
    """그 회차에 **실제로 만드는** 지선 직위. 생성 루프와 형제 내비가 같은 것을 본다.

    교육감 전국 직선 동시선거는 5회(2010)부터다. 이 규칙이 두 군데로 갈리면 형제
    내비가 없는 쪽을 걸어 404가 난다 — ROUTES 주석이 기록한 사고(지선은 직위
    세그먼트까지 있어야 하는데 그걸 모르고 링크를 조립해 404)와 같은 종류다.
    """
    return [(ko, slug) for ko, slug in LOCAL_OFFICE_SLUG.items()
            if not (slug == 'superintendent' and n < 5)]


def local_office_nav(n: int, cur_slug: str) -> str:
    """같은 회차의 다른 직위로 가는 길.

    막는 사고: 9회 교육감 쪽에서 기초단체장 쪽으로 갈 길이 **없었다.** 형제 링크가
    하나도 없어서 archive를 거쳐야 했고, 한 선거를 직위 바꿔 가며 훑는 흐름이
    거기서 끊겼다(2026-09-03 실측: /history/local/9/governor/가 거는 history 링크는
    자기 자신뿐. '어디부터 볼까요'는 선거별이 아니라 사이트 공용 푸터다).

    지금 쪽은 링크가 아니라 <strong>이다 — 자기 자신을 거는 링크는 어디로도 안 간다.
    """
    offs = local_offices_for(n)
    if len(offs) < 2:
        return ''
    parts = [(f'<strong aria-current="page">{_esc(ko)}</strong>' if slug == cur_slug
              else f'<a href="/history/local/{n}/{slug}/">{_esc(ko)}</a>')
             for ko, slug in offs]
    return ('    <nav class="lede hx-office-nav" aria-label="같은 회차 다른 직위">'
            f'직위: {" · ".join(parts)}</nav>\n')


def round_links(slug: str | None) -> str:
    """회차 페이지에서 나가는 길 — 아카이브와 여론조사.

    한 선거가 세 URL에 나뉘어 있는데(개요=archive · 전체 표=history · 조사=polls)
    2026-08-28 실측에서 **history → polls 링크가 0개**였다. 회차의 가장 자세한 표를
    보던 사람이 '이 선거 여론조사는 얼마나 맞았나'로 갈 문이 없었다.

    id를 붙여 둔다 — 사용자가 회차를 바꾸면 JS가 갱신한다.
    """
    if not slug:
        return ''
    out = ('    <p class="lede hx-archive-link" id="hx-archive-link">'
           f'<a href="/archive/{slug}/">이 선거 한 화면 요약</a></p>\n')
    if has_poll_page(slug):
        out += ('    <p class="lede hx-poll-link" id="hx-poll-link">'
                f'<a href="/polls/{slug}/">이 선거 여론조사는 얼마나 맞았나</a></p>\n')
    return out


def round_figures(slug: str, off_slug: str, title: str) -> str:
    if not slug:
        return ''
    mf = ROOT / 'data' / 'map_manifest.json'
    if not mf.is_file():
        return ''
    try:
        e = (json.loads(mf.read_text(encoding='utf-8')).get('elections') or {}).get(slug) or {}
    except Exception:
        return ''
    meta = e.get('meta') or {}
    if not meta:
        return ''
    want = _vr.hosts_for_office(off_slug)
    figs = []
    order = sorted((e.get('views') or []),
                   key=lambda v: _vr.page_rank((meta.get(v) or {}).get('host') or '',
                                               (meta.get(v) or {}).get('mode')))
    for v in order:
        m = meta.get(v)
        if not m or not m.get('page'):
            continue
        if want is not None and m.get('host') not in want:
            continue
        f = ROOT / 'og' / 'maps' / slug / f'{v}.png'
        if not f.is_file():
            continue
        wh = _rt.png_size(f)
        if not wh:
            continue
        figs.append(_rt.fig(slug, v, m, wh[0], wh[1], title))
    if not figs:
        return ''
    return ('\n  <section class="ar-section" id="hx-map-figures">\n'
            '    <h2 class="ar-section-title">결과 지도</h2>\n'
            f'    <div class="map-fig-grid">{"".join(figs)}</div>\n'
            '  </section>\n')

# 회차 × 직위 → 표. 값이 **목록**인 건 한 페이지가 표 둘을 갖는 경우가 있어서다.
#   (섹션 id, sg_typecode, scope, place_cols, 지역 열 이름, 인물 열 이름, 캡션, 세는 말)
#
# ⚠️ **인물 열 이름은 scope가 정한다.** winner_rows는 그 행 범위 안에서 1위를 고르므로,
# 뽑는 단위보다 잘게 편 표에선 그게 당선인이 아니다. 오래 전부를 '당선인'이라 적어
# 왔는데, 대선 시군구 표의 '당선인'은 그 시군구 1위(전국 당선인과 다를 수 있다)이고
# 교육감 시군구 표의 '당선인'도 그 시군구 1위다.
HIST_TC = {
    ('presidential', ''): [
        ('hx-round-table', '1', 'sigungu', ['sido', 'sigungu'], ['시도', '시군구'],
         '1위', '시군구별 1위', '곳')],
    ('national_assembly', ''): [
        ('hx-round-table', '2', 'district', ['sido', 'district'], ['시도', '선거구'],
         '당선인', '지역구 당선인', '곳')],
    # 광역단체장도 시도 단위로 뽑는다 — 그래서 이 쪽의 유일한 표 16행이 archive의
    # 「시도별 광역단체장」과 **100% 같은 행**이었다(2026-09-03 실측). 페이지 전체가
    # 1,182자였으니 사실상 복사본 한 쪽이었다. 교육감과 같은 꼴로 시군구별 득표를
    # 아래에 붙여 고유한 내용을 갖게 한다.
    ('local', 'governor'): [
        ('hx-round-table', '3', 'sido', ['sido'], ['시도'],
         '당선인', '광역단체장 당선인', '곳'),
        ('hx-round-table-detail', '3', 'sigungu', ['sido', 'sigungu'], ['시도', '시군구'],
         '1위', '시군구별 광역단체장 득표', '개 지역')],
    ('local', 'mayor'): [
        ('hx-round-table', '4', 'sigungu', ['sido', 'sigungu'], ['시도', '시군구'],
         '당선인', '기초단체장 당선인', '곳')],
    # 교육감은 **시도 단위로** 뽑는다. 시군구 256행은 당선인 256명이 아니라 같은
    # 당선인을 시군구별 득표로 편 것인데, 캡션이 '교육감 당선인 — 256곳'이라
    # 256명으로 읽혔다(2026-09-03). 당선인 표를 위에 두고 득표 상세를 아래에 둔다.
    ('local', 'superintendent'): [
        ('hx-round-table', '11', 'sido', ['sido'], ['시도'],
         '당선인', '교육감 당선인', '곳'),
        ('hx-round-table-detail', '11', 'sigungu', ['sido', 'sigungu'], ['시도', '시군구'],
         '1위', '시군구별 교육감 득표', '개 지역')],
}


def has_office_detail(slug: str, type_key: str, off_slug: str) -> bool:
    """그 쪽에 **자기만의 내용**이 있는가 — 요약 말고 상세 행이 있는가.

    광역단체장은 시도 단위로 뽑으므로 요약 표 16행이 archive의 「시도별 광역단체장」과
    같은 행이다. 상세(시군구별 득표)가 있으면 그건 요약일 뿐이지만, **없으면 그 쪽은
    통째로 archive의 복사본이다.** 1~4회(1995~2006)가 그렇다 — NEC가 그 회차
    광역단체장의 시군구별 득표를 주지 않는다(tc=3 scope=sigungu가 0건).
    docs/absence.md의 '못 받았다'이고, 내용을 더 실을 수 없으니 canonical로 넘긴다.
    """
    specs = HIST_TC.get((type_key, off_slug)) or []
    detail = [s for s in specs if s[0].endswith('-detail')]
    if not detail:
        return True          # 애초에 요약/상세로 안 나뉜 직위(기초단체장 등)
    races = _rt.load_races(slug) if slug else []
    for _sec, tc, scope, *_ in detail:
        if any(r.get('sg_typecode') == tc and r.get('scope') == scope for r in races):
            return True
    return False


def round_table(slug: str, type_key: str, off_slug: str = '') -> str:
    """회차 × 직위 → 정적 결과 표. archive slug가 없으면 표도 없다."""
    specs = HIST_TC.get((type_key, off_slug))
    if not slug or not specs:
        return ''
    races = _rt.load_races(slug)
    if not races:
        return ''
    out = []
    for sec_id, tc, scope, place_cols, head_pre, person_col, cap, unit in specs:
        # 링크는 걸지 않는다 — person-links 색인은 archive 쪽 규칙(동명이인 배제)을 따르는데
        # 여기서 같은 판단을 두 벌 두면 어긋난다. 이 페이지의 목적은 내용이 읽히는 것이고,
        # 인물·정당으로 나가는 길은 바로 위 '이 회차 아카이브' 링크가 잇는다.
        rows = _rt.winner_rows(races, tc, scope, place_cols=place_cols,
                               link=lambda kind, place, name: _rt._esc(name or ''))
        head = head_pre + [person_col, '정당', '득표율', '투표율']
        out.append(_rt.table_html(sec_id, cap, head, rows, unit=unit))
    return ''.join(out)

def breadcrumb_ld(trail: list) -> str:
    """BreadcrumbList — 검색 결과에 URL 대신 경로가 표시되게 한다."""
    items = [{'@type': 'ListItem', 'position': i + 1, 'name': name,
              **({'item': SITE + url} if url else {})}
             for i, (name, url) in enumerate(trail)]
    data = {'@context': 'https://schema.org', '@type': 'BreadcrumbList',
            'itemListElement': items}
    return ('<script type="application/ld+json">'
            + json.dumps(data, ensure_ascii=False) + '</script>')


def inject_body(html: str, intro: str, jsonld: str = '') -> str:
    html = re.sub(r'<section class="intro">[\s\S]*?</section>', intro, html, count=1)
    if jsonld:
        html = html.replace('</head>', jsonld + '\n</head>', 1)
    return html


# 실제로 생성한 history 경로. 클라이언트가 링크를 **추측하지 않게** 내보낸다.
#   {type: {n: [office_slug, ...]}}  — 빈 리스트면 /history/{type}/{n}/ 자체가 페이지
ROUTES: dict = {}
HISTORY_ROUTES = ROOT / 'data/results/history_routes.json'


def _round_card(slug: str | None) -> str | None:
    """회차 페이지의 공유 카드 — 그 회차의 결과 지도 카드를 쓴다.

    2026-08까지 history 66쪽이 전부 일반 og.png였다. 본문엔 그 회차의 지도가
    <figure>로 걸려 있는데 공유하면 사이트 기본 카드가 떴다 — 페이지가 말하는 것과
    카드가 보여주는 것이 달랐다. {type,n}은 archive slug 하나에 정확히 대응하므로
    (archive_slug_map) 같은 카드를 가리키면 된다.

    간선 회차(1·4·8~12대 대선)는 카드가 없다. 없는 것을 만들지 않는다 — 템플릿
    기본값이 그대로 남는다(docs/absence.md).
    """
    if not slug:
        return None
    f = ROOT / 'og' / f'{slug}.png'
    return f'{SITE}/og/{slug}.png' if f.is_file() else None


def build_history(manifest: dict, elections: dict, urls: list):
    template = HISTORY_TEMPLATE.read_text(encoding='utf-8')
    # 회차별 색인(HS_ROUNDS)은 **허브에만** 둔다. 템플릿이 history.html이라 그냥 두면
    # 66쪽 전부에 같은 66개 링크가 복사되는데, 이 프리렌더들은 원래 서로 <body>가
    # 완전히 같아서 대거 '크롤링됨-미색인'으로 보류됐던 자리다(eedd49da6). 회차별
    # 사실을 넣어 겨우 갈라놨는데 85줄짜리 동일 블록을 얹으면 그 비율이 다시 나빠진다.
    # 프리렌더끼리는 이미 서로 링크하므로 크롤 이득도 없다 — 필요한 건 바깥 입구였다.
    # build_history_static.py가 이 블록을 언제 넣든 여기서 걷어내므로 순서에 안 걸린다.
    # 앞의 빈 줄까지 함께 걷는다 — 안 그러면 프리렌더에 빈 줄 하나가 남아 66쪽이
    # 매번 diff에 뜬다(멱등성 검사가 그걸 '생성물 드리프트'로 읽는다).
    template = re.sub(r'\n?[ \t]*<!-- HS_ROUNDS_START[\s\S]*?HS_ROUNDS_END -->[ \t]*\n?',
                      '', template, count=1)
    slugs = archive_slug_map()
    n_made = 0
    urls.append(('/history.html', '0.7', 'monthly'))
    # manifest(지도 데이터 보유분) 대신 elections.json 전체 회차를 페이지로 — 간선 대선(1·4·8~12 등)
    # 도 직접 URL 접근 가능. variant(4대 3·15)·predicted(예측)는 별도 URL 없음.
    for type_key in ('presidential', 'national_assembly', 'local'):
        els = elections.get(type_key, {}).get('elections', [])
        type_short = TYPE_LABEL.get(type_key, type_key)
        type_slug = TYPE_SLUG.get(type_key, type_key)
        seen = set()
        for meta in els:
            n = meta.get('n')
            if n is None or n in seen or meta.get('variant') or meta.get('predicted'):
                continue
            seen.add(n)
            el_date = meta.get('date', '')
            if type_key == 'local':
                for office_ko, off_slug in local_offices_for(n):
                    title = (f'{el_date[:4]} 지방선거 {office_ko} 결과 지도 — '
                             f'제{n}회 시군구별 개표 | polis')
                    desc = (f'{el_date[:4]}년 제{n}회 전국동시지방선거 {office_ko} 결과. '
                            f'시군구별 1위 정당과 득표율을 지도로 봅니다.')
                    canon = f'/history/{type_slug}/{n}/{off_slug}/'
                    init_state = {'type': type_key, 'n': n, 'office': office_ko}
                    slug0 = slugs.get((type_key, n))
                    # 상세가 없으면 이 쪽은 archive의 복사본이다 — 그렇게 선언하고
                    # sitemap에서도 뺀다. 페이지 자체는 남긴다(형제 내비·탐색은 살아야 한다).
                    dup_of = (f'/archive/{slug0}/'
                              if slug0 and not has_office_detail(slug0, type_key, off_slug)
                              else None)
                    if dup_of:
                        canon = dup_of
                    turnout = meta.get('turnout')
                    lede = f'{_ko_date(el_date)} 실시' + (f', 투표율 {turnout}%.' if turnout else '.')
                    slug = slugs.get((type_key, n))
                    # 정적 링크를 남기되 id를 붙여, 사용자가 회차를 바꾸면 JS가 갱신한다.
                    extra = local_office_nav(n, off_slug) + round_links(slug)
                    intro = (intro_block(f'{n}회 {type_short} {office_ko}',
                                         _esc(lede), extra)
                             + round_figures(slug, off_slug, f'{n}회 {type_short} {office_ko}')
                             + round_table(slug, type_key, off_slug))
                    ld = breadcrumb_ld([('역대 결과', '/history.html'),
                                        (f'{n}회 {type_short}', None),
                                        (office_ko, None)])
                    html = inject_body(replace_meta(template, title, desc, canon, init_state,
                                                    og_image=_round_card(slug)),
                                       intro, ld)
                    write_page(ROOT / 'history' / type_slug / str(n) / off_slug / 'index.html', html)
                    if not dup_of:
                        urls.append((canon, '0.6', 'yearly'))
                    # 실제로 만든 경로를 남긴다 — 클라이언트(lens-switcher)가 링크를
                    # 조립할 때 추측하지 않게. 지선은 /history/local/{n}/ 자체가 없고
                    # 직위 세그먼트까지 있어야 하는데, 그걸 모르고 만들어 404가 났다.
                    ROUTES.setdefault(type_key, {}).setdefault(str(n), []).append(off_slug)
                    n_made += 1
            else:
                winner = meta.get('winner', '')
                winner_str = f' · {winner} 당선' if winner else ''
                unit = TYPE_UNIT.get(type_key, '대')
                type_query = TYPE_QUERY.get(type_key, type_short)
                title = (f'{el_date[:4]} {type_query} 결과 지도 — '
                         f'제{n}{unit} 지역별 1위 정당{winner_str} | polis')
                desc = (f'{el_date[:4]}년 제{n}{unit} {type_short} 결과. '
                        f'지역별 1위와 득표 격차를 지도로 봅니다.')
                canon = f'/history/{type_slug}/{n}/'
                ROUTES.setdefault(type_key, {}).setdefault(str(n), [])
                init_state = {'type': type_key, 'n': n}
                turnout = meta.get('turnout')
                bits = []
                if winner:
                    wp = meta.get('winner_party')
                    bits.append(f'{winner}({wp}) 당선' if wp else f'{winner} 당선')
                if meta.get('seats'):
                    bits.append(f"의석 {meta['seats']}")
                if turnout:
                    bits.append(f'투표율 {turnout}%')
                if meta.get('indirect'):
                    bits.append('간선')
                lede = f'{_ko_date(el_date)} 실시.'
                if bits:
                    lede += ' ' + ', '.join(bits) + '.'
                if meta.get('note'):
                    note = str(meta['note']).rstrip('.')
                    lede += f' {note}.'
                slug = slugs.get((type_key, n))
                extra = round_links(slug)
                intro = (intro_block(f'{n}{unit} {type_short}',
                                     _esc(lede), extra)
                         + round_figures(slug, '', f'{n}{unit} {type_short}')
                         + round_table(slug, type_key))
                ld = breadcrumb_ld([('역대 결과', '/history.html'),
                                    (f'{n}{unit} {type_short}', None)])
                html = inject_body(replace_meta(template, title, desc, canon, init_state,
                                                og_image=_round_card(slug)),
                                   intro, ld)
                write_page(ROOT / 'history' / type_slug / str(n) / 'index.html', html)
                urls.append((canon, '0.6', 'yearly'))
                n_made += 1
    print(f'history: {n_made}')


def main():
    manifest = json.loads(MANIFEST.read_text(encoding='utf-8'))
    elections = json.loads(ELECTIONS.read_text(encoding='utf-8'))
    urls = []
    # 순서 주의: build_poll_elections가 polls.html의 정적 회차 목록 블록을 갱신하므로
    # 그 뒤에 build_polls를 돌려야 /governor/ 등 파생 페이지에도 목록이 들어간다.
    build_poll_elections(urls)    # /polls/{id}/ 선거별 여론조사 vs 실제 + 디렉터리
    build_polls(urls)             # /, /governor/ 등 페이지 생성
    build_history(manifest, elections, urls)   # history/**/index.html 생성
    HISTORY_ROUTES.write_text(
        json.dumps(ROUTES, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n',
        encoding='utf-8')
    print(f'→ {HISTORY_ROUTES.relative_to(ROOT)}: '
          f'{sum(len(v) for v in ROUTES.values())} 회차', file=sys.stderr)
    # 홈 능력 블록 — 수치를 손으로 적으면 데이터가 늘 때마다 어긋난다(nav와 같은 이유).
    try:
        import build_home_capabilities as _caps
        _caps.main()
    except SystemExit:
        pass
    except Exception as e:
        print(f'  ! 홈 능력 블록 갱신 실패: {e}')
    # sitemap·robots는 포괄 생성기에 위임 — archive·person 포함 전수(56개로 덮어쓰던 버그 수정).
    # build_polls/build_history가 페이지를 먼저 써야 디렉터리 스캔이 잡힘.
    _sitemap.main()


if __name__ == '__main__':
    main()
