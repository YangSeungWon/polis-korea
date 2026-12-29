"""data/elections/{id}.json 레지스트리 → archive/{id}/index.html 자동 생성.

archive HTML 4개 (8th-local·9th-local·21st-pres·22nd-general)는 head/footer가
거의 같고 모드별 (hero stats · 섹션 list · source links)만 다름. 단일 출처로
관리하기 위해 메타 + 종류별 템플릿으로 derive.

새 archive 페이지 추가 = data/elections/{id}.json archive 블록 채우고
이 스크립트 1회 실행. 손으로 수정 X.

사용:
  python3 scripts/build/sync_archive_html.py
  python3 scripts/build/sync_archive_html.py --id 21st-pres-2025  # 한 회차만
"""
from __future__ import annotations
from collections import Counter
from html import escape
import argparse
import json
import re
import sys
from datetime import date
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from view_registry import THUMB_PRIORITY, PRIMARY_ORDER  # noqa: E402
import result_tables as _rt  # noqa: E402  history와 같은 표 유틸
ELECTIONS_DIR = ROOT / "data" / "elections"
ARCHIVE_DIR = ROOT / "archive"
RESULTS_DIR = ROOT / "data" / "results"
INDEX_HTML = ROOT / "index.html"
AR_LIST_START = "<!-- AR_LIST_START"
AR_LIST_END = "<!-- AR_LIST_END -->"
AR_RECENT_START = "<!-- AR_RECENT_START"
BX_LIST_START = "<!-- BX_LIST_START"
BX_LIST_END = "<!-- BX_LIST_END -->"
AR_RECENT_END = "<!-- AR_RECENT_END -->"
AR_RECENT_N = 3   # 홈은 최근 몇 개만 — 전체는 /elections.html 허브가 링크한다.

# nav 정본은 sync_nav_html.py — 사본을 들고 있으면 메뉴 변경 때마다 어긋난다.
import sys as _sys
_sys.path.insert(0, str(Path(__file__).resolve().parent))
from sync_nav_html import render_nav, menu_for_path  # noqa: E402


DOW = ["월", "화", "수", "목", "금", "토", "일"]

# kind → 짧은 라벨·history.html type slug·n 단위
# query: 사람이 실제로 검색창에 치는 이름. short('지선')는 우리 내부 약어라 검색어가
# 아니다 — 상위 검색어는 '지방 선거 결과'지 '지선 결과'가 아니다. 제목 앞머리에는
# query를, 본문 라벨에는 short를 쓴다.
KIND_META = {
    "local":              {"short": "지선",  "query": "지방선거",   "history_type": "local",              "n_unit": "회"},
    "presidential":       {"short": "대선",  "query": "대통령선거", "history_type": "presidential",       "n_unit": "대"},
    "general_election":   {"short": "총선",  "query": "총선",       "history_type": "national_assembly",  "n_unit": "대"},
    "byelection":         {"short": "재보궐", "query": "재보궐선거", "history_type": "byelection",         "n_unit": "년"},
}


def _esc(x) -> str:
    return (str(x if x is not None else "").replace("&", "&amp;")
            .replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;"))


def kday(date_str: str) -> str:
    y, m, d = map(int, date_str.split("-"))
    return f"{date_str} ({DOW[date.fromordinal(date(y, m, d).toordinal()).weekday()]})"


_SUM_CACHE: dict = {}


def result_summary(meta: dict) -> str:
    """결과 파일에서 히어로 한 줄 요약을 뽑는다. 종류마다 '무엇이 결과인가'가 다르다.

        대선   1·2위 후보 득표율
        총선   정당별 의석
        지선   직위별 정당 곳수 (광역단체장·기초단체장)

    없으면 빈 문자열 — 없는 숫자를 만들지 않는다.
    """
    eid = meta.get("id") or ""
    if eid in _SUM_CACHE:
        return _SUM_CACHE[eid]
    rp = (meta.get("archive") or {}).get("results_path") or f"data/results/{eid}.json"
    f = ROOT / rp
    out = ""
    try:
        races = json.loads(f.read_text(encoding="utf-8")).get("races") or []
    except Exception:                                            # noqa: BLE001
        races = []
    kind = meta.get("kind")
    if kind == "presidential":
        nat = next((r for r in races if r.get("scope") == "nation"
                    and r.get("sg_typecode") == "1"), None)
        cs = sorted((nat or {}).get("candidates") or [],
                    key=lambda c: -(c.get("pct") or 0))[:2]
        if cs and cs[0].get("pct") is not None:
            out = " / ".join(f'{c.get("name")}({c.get("party")}) {c["pct"]:.2f}%'
                             for c in cs if c.get("pct") is not None)
    elif kind == "general_election":
        seats: dict = {}
        for r in races:
            if r.get("scope") not in ("district", None):
                continue
            for c in r.get("candidates") or []:
                if c.get("won") and c.get("party"):
                    seats[c["party"]] = seats.get(c["party"], 0) + 1
        for r in races:                       # 비례 의석 합산
            for c in r.get("candidates") or []:
                if (c.get("proportional_seats") or 0) and c.get("party"):
                    seats[c["party"]] = seats.get(c["party"], 0) + c["proportional_seats"]
        top = sorted(seats.items(), key=lambda kv: -kv[1])[:4]
        if top:
            out = " · ".join(f"{p} {n}석" for p, n in top)
    elif kind == "local":
        # 직위별로 1위 정당이 몇 곳인가. 지선은 '한 줄 결과'가 없어 두 직위를 함께 쓴다.
        parts = []
        for tc, label, scope in (("11", "광역단체장", "sido"), ("4", "기초단체장", "sigungu")):
            won: dict = {}
            for r in races:
                if r.get("sg_typecode") != tc or r.get("scope") != scope:
                    continue
                cs = sorted(r.get("candidates") or [],
                            key=lambda c: -(c.get("votes") or 0))
                if cs and cs[0].get("party"):
                    won[cs[0]["party"]] = won.get(cs[0]["party"], 0) + 1
            top = sorted(won.items(), key=lambda kv: -kv[1])[:2]
            if top:
                parts.append(f"{label} " + " · ".join(f"{p} {n}곳" for p, n in top))
        out = " / ".join(parts)
    _SUM_CACHE[eid] = out
    return out


def derive(meta: dict) -> dict:
    """meta + archive 블록 → 템플릿에 박을 변수."""
    kind = meta["kind"]
    km = KIND_META[kind]
    ar = meta["archive"]
    sg_id = meta.get("nec", {}).get("sg_id", "")
    gubun = meta.get("nesdc", {}).get("gubun", "")
    # 히어로의 결과 요약. **손으로 적은 context_note가 우선**이고(편집 맥락이 들어 있다 —
    # "윤석열 탄핵 인용 후 조기 대선" 같은 건 데이터에서 못 나온다), 없으면 결과에서 뽑는다.
    #
    # 이 자리가 비면 검색엔진이 보는 페이지에 **숫자가 하나도 없다**. scorecard는 JS가
    # 채우고 기본값이 hidden이라, 크롤러에는 '—'만 남는다. 9회 지선처럼 최신·최다 검색
    # 회차가 그랬다 — 손으로 적는 필드라 새 회차부터 비어 있었다(16회차).
    context = ar.get("context_note", "") or result_summary(meta)
    date_label = kday(meta["date"])
    if context:
        # 편집 설명(간선·개헌 등)은 항상 남기고, 결과표가 반복하는 숫자만 구분한다.
        for part in context.split(" — "):
            tally = (not ar.get("context_note")
                     or (" / " in part and "%" in part)
                     or (kind in ("general_election", "local") and " · " in part
                         and all(re.search(r"\d+석?$", item) for item in part.split(" · "))))
            label = f" · {part}"
            date_label += f'<span class="ar-tally">{label}</span>' if tally else label
    # 재보궐은 **연도로 부른다**('2025년 재보궐'). n이 연도인 회차가 대부분인데,
    # 지선과 같은 날 치른 2026 재보궐만 n=9(지선 회차)라 '9년 재보궐'이 됐다.
    # n의 다른 용도(nec sg_id·roster 공유)를 건드리지 않으려고 날짜에서 뽑는다.
    bye_label = (str(meta.get("date") or "")[:4] or str(meta["n"])) if kind == "byelection" \
        else f'{meta["n"]}{km["n_unit"]}'
    if kind == "byelection":
        bye_label += "년"
    breadcrumb = '<a href="/elections.html">← 모든 선거</a>'
    if kind == "byelection":
        breadcrumb += ' · <a href="/byelection/">재보궐</a>'
    else:
        breadcrumb += ' · <a href="/timeline.html">판세 변화</a>'
    # 선거별 결과지도 og 카드(build_og_maps.py 생성). 없으면(지도 없는 옛 회차) 일반 카드.
    _og = ROOT / "og" / f'{meta["id"]}.png'
    og_image = (f'https://polis.ysw.kr/og/{meta["id"]}.png' if _og.exists()
                else "https://polis.ysw.kr/og.png")
    # 화면 breadcrumb과 같은 경로를 기계가 읽을 수 있게 — 검색 결과에 URL 대신 경로가 뜬다.
    trail = [("모든 선거", "/elections.html")]
    if kind == "byelection":
        trail.append(("재보궐", "/byelection/"))
    trail.append((meta["name"], None))
    SITE = "https://polis.ysw.kr"
    ld = {"@context": "https://schema.org", "@type": "BreadcrumbList",
          "itemListElement": [
              {"@type": "ListItem", "position": i + 1, "name": nm,
               **({"item": SITE + u} if u else {})}
              for i, (nm, u) in enumerate(trail)]}
    # 회차별 여론조사 페이지(/polls/{id}/)가 있으면 링크. 이 9개는 sitemap에만 있고
    # 사이트 어디서도 링크하지 않아 검색엔진으로만 도달 가능한 고아였다(page-map gap-2).
    polls_page = ROOT / "polls" / meta["id"] / "index.html"
    links = []
    # 회차 상세(history)로 나가는 문. 총선·지선은 직위별 표 안에서 이미 걸리지만
    # 대선은 그 표가 없다 — 3쪽이 history로 못 나갔다.
    hist = HIST_PATH.get(kind)
    if hist and meta.get("n") is not None and (ROOT / hist.format(n=meta["n"]).strip("/") /
                                               "index.html").exists():
        variant = "?variant=315" if meta["id"] == "4th-pres-1960" else ""
        links.append(f'<a href="{hist.format(n=meta["n"])}{variant}">'
                     f'{meta["n"]}{km["n_unit"]} {km["short"]} 지역별 전체 표 →</a>')
    if polls_page.exists():
        links.append(f'<a href="/polls/{meta["id"]}/">'
                     f'여론조사는 얼마나 맞았나 →</a>')
    polls_link = "".join(f'<p class="ar-source-line">{a}</p>' for a in links)
    return {
        "polls_link": polls_link,
        "breadcrumb_ld": ('<script type="application/ld+json">'
                          + json.dumps(ld, ensure_ascii=False) + '</script>'),
        "breadcrumb": breadcrumb,
        "id": meta["id"],
        "og_image": og_image,
        "name": meta["name"],
        "date": meta["date"],
        "date_label": date_label,
        "n": meta["n"],
        "n_unit": km["n_unit"],
        "kind": kind,
        "kind_short": km["short"],
        "kind_query": km["query"],
        # 제목이 '2025 대통령선거 결과 — 제21대 대통령선거'처럼 같은 말을 두 번 하지
        # 않도록, 정식명이 검색어로 끝나면 그 꼬리만 내부 약어로 줄인다.
        # ('제21대 대통령선거' → '제21대 대선'). 총선·재보궐은 정식명이 검색어로
        # 끝나지 않아 그대로 남는다.
        "name_short": _name_short(meta["name"], km),
        "history_type": km["history_type"],
        "is_active": meta.get("status") == "active",
        "election_id_full": f"002{sg_id}" if sg_id else "",
        "nesdc_gubun_query": f"&pollGubuncd={gubun}" if gubun else "",
        # 설명에는 이 회차에 실제로 있는 것만 적는다 — 1952년 페이지가 '여론조사·출구조사
        # 비교까지'를 약속하면 거짓이다.
        **_extras_desc(meta["id"], bool(gubun or polls_page.exists())),
        # 여론조사심의위원회(2014~)는 여론조사가 있는 회차에만 건다. 1952년 페이지에
        # '중앙선거여론조사심의위원회 (2대 대선)'은 있지도 않은 기관·자료를 가리킨다.
        "nesdc_link": ((f'<a href="https://www.nesdc.go.kr/portal/bbs/B0000005/list.do?menuNo=200467'
                        f'{"&pollGubuncd=" + gubun if gubun else ""}" target="_blank" rel="noopener">'
                        f'중앙선거여론조사심의위원회 ({meta["n"]}{km["n_unit"]} {km["short"]})</a>')
                       if (gubun or polls_page.exists()) else ""),
        "wiki_url": ar.get("wiki_url", ""),
        "year": meta["date"][:4],
    }



def _extras_desc(eid: str, has_polls: bool) -> dict:
    parts = (["여론조사"] if has_polls else []) + (
        ["출구조사"] if (ROOT / "data" / "exit_polls" / f"{eid}.json").exists() else [])
    if not parts:
        return {"extras_desc": "", "extras_og": ""}
    j = "·".join(parts)
    return {"extras_desc": f", {j} 비교까지 한 화면에서", "extras_og": f", {j} 비교"}


def _name_short(name: str, km: dict) -> str:
    """제목에서 같은 말을 두 번 하지 않도록 정식명을 줄인다.

    '2025 대통령선거 결과 — 제21대 대통령선거'처럼 앞머리 검색어와 정식명이 겹치면
    정식명을 '제21대 대선'으로 줄인다. 꼬리만 잘라내면 '제9회 전국동시지방선거'가
    '제9회 전국동시지선'이 되므로, 회차 표기(제N회·제N대)만 남기고 약어를 붙인다.
    회차 표기가 없거나 겹치지 않는 이름(재보궐의 '2025년 4·2 재·보궐선거',
    총선의 '제22대 국회의원선거')은 그대로 둔다.
    """
    if not name.endswith(km["query"]):
        return name
    m = re.match(r"^(제\d+[회대])", name)
    return f'{m.group(1)} {km["short"]}' if m else name


# --- 공통 chrome ---

HEAD = """<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<script>try{{var _m=localStorage.getItem('vote-ysw-theme');if(_m==='dark')document.documentElement.setAttribute('data-theme','dark');else if(_m==='light')document.documentElement.setAttribute('data-theme','light');}}catch(_e){{}}</script>
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="#5b54d6">
<base href="/">
<title>{year} {kind_query} 결과 — {name_short} 개표·득표율 | polis</title>
<meta name="description" content="{year}년 {kind_query}({date}) 결과. {name} 시도·시군구별 개표와 득표율{extras_desc}.">
<meta property="og:title" content="{year} {kind_query} 결과 — {name_short}">
<meta property="og:description" content="{n}{n_unit} {kind_short} 시도·시군구별 개표와 득표율{extras_og}.">
<meta property="og:type" content="website">
<meta property="og:image" content="{og_image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="{og_image}">
<link rel="canonical" href="/archive/{id}/">
{breadcrumb_ld}
<link rel="preconnect" href="https://cdn.jsdelivr.net">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard-dynamic-subset.min.css">
<link rel="stylesheet" href="assets/common.css">
<link rel="stylesheet" href="assets/components.css">
<link rel="stylesheet" href="assets/archive.css">
<script id="archive-meta">window.__ARCHIVE__ = {{ id: '{id}' }};</script>
</head>
<body>
<header class="site-hdr">
  <div class="brand">
    <a href="/" class="logo-link"><span class="logo">polis</span><span class="domain">ysw.kr</span></a>
  </div>
  <nav class="hdr-nav">
{nav}
  </nav>
  <div class="hdr-meta">
    <button id="theme-toggle" class="theme-toggle" type="button" aria-label="테마 토글"></button>
  </div>
</header>

<main class="page">
  <nav class="ar-breadcrumb" aria-label="경로">
    {breadcrumb}
  </nav>
"""

# --- hero 블록 (kind별) ---

HERO_LOCAL = """
  <section class="ar-hero">
    <div class="ar-hero-top"><div id="lens-switcher-host"></div></div>
    <h1 class="ar-hero-title" id="ar-title">{name}</h1>
    <div class="ar-hero-date" id="ar-date">{date_label}</div>
    <div class="ar-hero-scorecard" id="ar-scorecard" hidden>
      <div class="ar-sc-row ar-sc-head">
        <div class="ar-sc-party ar-sc-p1" id="ar-sc-p1"></div>
        <div class="ar-sc-label"></div>
        <div class="ar-sc-party ar-sc-p2" id="ar-sc-p2"></div>
      </div>
      <div class="ar-sc-row" data-level="3">
        <div class="ar-sc-num ar-sc-num-l" id="ar-sc-3-l">—</div>
        <div class="ar-sc-label">광역단체장</div>
        <div class="ar-sc-num ar-sc-num-r" id="ar-sc-3-r">—</div>
      </div>
      <div class="ar-sc-other" id="ar-sc-3-other" hidden></div>
      <div class="ar-sc-row" data-level="4">
        <div class="ar-sc-num ar-sc-num-l" id="ar-sc-4-l">—</div>
        <div class="ar-sc-label">기초단체장</div>
        <div class="ar-sc-num ar-sc-num-r" id="ar-sc-4-r">—</div>
      </div>
      <div class="ar-sc-other" id="ar-sc-4-other" hidden></div>
      <div class="ar-sc-row" data-level="5">
        <div class="ar-sc-num ar-sc-num-l" id="ar-sc-5-l">—</div>
        <div class="ar-sc-label">광역의원</div>
        <div class="ar-sc-num ar-sc-num-r" id="ar-sc-5-r">—</div>
      </div>
      <div class="ar-sc-other" id="ar-sc-5-other" hidden></div>
      <div class="ar-sc-row" data-level="6">
        <div class="ar-sc-num ar-sc-num-l" id="ar-sc-6-l">—</div>
        <div class="ar-sc-label">기초의원</div>
        <div class="ar-sc-num ar-sc-num-r" id="ar-sc-6-r">—</div>
      </div>
      <div class="ar-sc-other" id="ar-sc-6-other" hidden></div>
    </div>
    <div class="ar-hero-meta" id="ar-hero-meta">
      <span class="ar-hm-item"><span class="ar-hm-label">투표율</span> <span class="ar-hm-value" id="ar-turnout">—</span></span>
      <span class="ar-hm-item" id="ar-hm-close" hidden><span class="ar-hm-label">5%p 미만 박빙</span> <span class="ar-hm-value" id="ar-close-count">—</span></span>
      <span class="ar-hm-item" id="ar-hm-exit" hidden><span class="ar-hm-label">출구조사 적중</span> <span class="ar-hm-value" id="ar-exit-hit">—</span></span>
      <span class="ar-hm-item" id="ar-hm-polls" hidden><span class="ar-hm-label">여론조사</span> <span class="ar-hm-value" id="ar-polls-count">—</span></span>
      <span class="ar-hm-item" id="ar-hm-by" hidden><span class="ar-hm-label">동시 재·보궐</span> <span class="ar-hm-value" id="ar-byelection-count">—</span></span>
    </div>
    <p class="ar-hero-status" id="ar-status">{hero_status}</p>
  </section>
"""

HERO_PRES = """
  <section class="ar-hero">
    <div class="ar-hero-top"><div id="lens-switcher-host"></div></div>
    <h1 class="ar-hero-title" id="ar-title">{name}</h1>
    <div class="ar-hero-date" id="ar-date">{date_label}</div>
    <!-- 대선 히어로: 당선자 강조 + 전체 후보 구도 막대. pres.js renderHero가 채움. -->
    <div class="ar-hero-scorecard ar-pres-sc" id="ar-scorecard" hidden></div>
    <div class="ar-hero-meta" id="ar-hero-meta">
      <span class="ar-hm-item" id="ar-hm-exit" hidden><span class="ar-hm-label">출구조사 적중</span> <span class="ar-hm-value" id="ar-exit-hit">—</span></span>
      <span class="ar-hm-item" id="ar-hm-polls" hidden><span class="ar-hm-label">여론조사</span> <span class="ar-hm-value" id="ar-polls-count">—</span></span>
    </div>
    <p class="ar-hero-status" id="ar-status">{hero_status}</p>
  </section>
"""

HERO_BYELECTION = """
  <section class="ar-hero">
    <div class="ar-hero-top"><div id="lens-switcher-host"></div></div>
    <h1 class="ar-hero-title" id="ar-title">{name}</h1>
    <div class="ar-hero-date" id="ar-date">{date_label}</div>
    <div class="ar-hero-scorecard" id="ar-scorecard" hidden>
      <div class="ar-sc-row ar-sc-head">
        <div class="ar-sc-party ar-sc-p1" id="ar-sc-p1"></div>
        <div class="ar-sc-label"></div>
        <div class="ar-sc-party ar-sc-p2" id="ar-sc-p2"></div>
      </div>
      <div class="ar-sc-row" data-level="2">
        <div class="ar-sc-num ar-sc-num-l" id="ar-sc-2-l">—</div>
        <div class="ar-sc-label">국회의원</div>
        <div class="ar-sc-num ar-sc-num-r" id="ar-sc-2-r">—</div>
      </div>
      <div class="ar-sc-other" id="ar-sc-2-other" hidden></div>
      <div class="ar-sc-row" data-level="3">
        <div class="ar-sc-num ar-sc-num-l" id="ar-sc-3-l">—</div>
        <div class="ar-sc-label">광역단체장</div>
        <div class="ar-sc-num ar-sc-num-r" id="ar-sc-3-r">—</div>
      </div>
      <div class="ar-sc-other" id="ar-sc-3-other" hidden></div>
      <div class="ar-sc-row" data-level="4">
        <div class="ar-sc-num ar-sc-num-l" id="ar-sc-4-l">—</div>
        <div class="ar-sc-label">기초단체장</div>
        <div class="ar-sc-num ar-sc-num-r" id="ar-sc-4-r">—</div>
      </div>
      <div class="ar-sc-other" id="ar-sc-4-other" hidden></div>
      <div class="ar-sc-row" data-level="5">
        <div class="ar-sc-num ar-sc-num-l" id="ar-sc-5-l">—</div>
        <div class="ar-sc-label">광역의원</div>
        <div class="ar-sc-num ar-sc-num-r" id="ar-sc-5-r">—</div>
      </div>
      <div class="ar-sc-other" id="ar-sc-5-other" hidden></div>
      <div class="ar-sc-row" data-level="6">
        <div class="ar-sc-num ar-sc-num-l" id="ar-sc-6-l">—</div>
        <div class="ar-sc-label">기초의원</div>
        <div class="ar-sc-num ar-sc-num-r" id="ar-sc-6-r">—</div>
      </div>
      <div class="ar-sc-other" id="ar-sc-6-other" hidden></div>
    </div>
    <div class="ar-hero-meta" id="ar-hero-meta">
      <span class="ar-hm-item"><span class="ar-hm-label">실시 사유</span> <span class="ar-hm-value" id="ar-by-reasons-count">—</span></span>
      <span class="ar-hm-item" id="ar-hm-close" hidden><span class="ar-hm-label">5%p 미만 박빙</span> <span class="ar-hm-value" id="ar-close-count">—</span></span>
    </div>
    <p class="ar-hero-status" id="ar-status">{hero_status}</p>
  </section>
"""

HERO_GENERAL = """
  <section class="ar-hero">
    <div class="ar-hero-top"><div id="lens-switcher-host"></div></div>
    <h1 class="ar-hero-title" id="ar-title">{name}</h1>
    <div class="ar-hero-date" id="ar-date">{date_label}</div>
    <!-- 총선 히어로: 의석 반원(전 정당) 헤드라인. general.js renderHero가 채움. 정당별 상세는 '의회 구성' 섹션. -->
    <div class="ar-hero-scorecard ar-parl-sc" id="ar-scorecard" hidden></div>
    <div class="ar-hero-meta" id="ar-hero-meta">
      <span class="ar-hm-item"><span class="ar-hm-label">투표율</span> <span class="ar-hm-value" id="ar-turnout">—</span></span>
      <span class="ar-hm-item" id="ar-hm-close" hidden><span class="ar-hm-label">5%p 미만 박빙</span> <span class="ar-hm-value" id="ar-close-count">—</span></span>
      <span class="ar-hm-item" id="ar-hm-exit" hidden><span class="ar-hm-label">출구조사 적중</span> <span class="ar-hm-value" id="ar-exit-hit">—</span></span>
      <span class="ar-hm-item" id="ar-hm-polls" hidden><span class="ar-hm-label">여론조사</span> <span class="ar-hm-value" id="ar-polls-count">—</span></span>
    </div>
    <p class="ar-hero-status" id="ar-status">{hero_status}</p>
  </section>
"""

# --- 섹션 (kind별) — NEC 소스 URL은 derive ---

NEC_RESULTS_URL = "https://info.nec.go.kr/main/showDocument.xhtml?electionId={election_id_full}&topMenuId=VC&secondMenuId=VCCP09"

# 시도/시군구 시각화 진입은 하단 nav 센터 '더 자세히' 셀로 통합 (render_bottom_nav · DETAIL_CELL)

SECTIONS_LOCAL = """
  <div class="ar-group">
    <h2 class="ar-group-title">결과</h2>

  <section class="ar-section" id="ar-offices" hidden>
    <h2 class="ar-section-title">선출직 정당 분포</h2>
    <p class="ar-source-line">교육감은 정당이 없어 뺐습니다.</p>
    <div class="ar-offices-grid" id="ar-offices-grid"></div>
  </section>

  <section class="ar-section" id="ar-governor-hex-section" hidden>
    <h2 class="ar-section-title">광역단체장 결과</h2>
    <p class="ar-source-line">균등·지도는 시·도마다 1위 후보의 정당색입니다. 격자·원형은 후보별 득표를 비율대로 나눠 그렸습니다.</p>
    <div class="ar-governor-hex" id="ar-governor-hex"></div>
  </section>

  <section class="ar-section" id="ar-metro-hex-section" hidden>
    <h2 class="ar-section-title">시·도의회 의석 분포</h2>
    <p class="ar-source-line">지역구와 비례를 합친 의석입니다. 한 칸이 1석입니다.</p>
    <div class="ar-metro-hex" id="ar-metro-hex"></div>
    <div class="ar-metro-hex-meta"><span id="ar-metro-hex-total"></span><span id="ar-metro-hex-legend"></span></div>
  </section>

  <section class="ar-section" id="ar-council-hex-section" hidden>
    <h2 class="ar-section-title">시군구의회 의석 분포</h2>
    <p class="ar-source-line">지역구와 비례를 합친 의석입니다. 한 칸이 1석입니다.</p>
    <div class="ar-council-hex" id="ar-council-hex"></div>
    <div class="ar-council-hex-meta"><span id="ar-council-hex-total"></span><span id="ar-council-hex-legend"></span></div>
  </section>
  </div>


  <div class="ar-group">
    <h2 class="ar-group-title">지난 선거와 비교</h2>

  <section class="ar-section" id="ar-compare-section" hidden>
    <div id="ar-compare-host"></div>
  </section>
  </div>


  <div class="ar-group">
    <h2 class="ar-group-title">누가 경쟁했나</h2>

  <section class="ar-section" id="ar-winners-section" hidden>
    <h2 class="ar-section-title">시·도의원·시·군·구의원 당선인</h2>
    <p class="ar-source-line">무투표 당선과 한 선거구에서 여러 명이 당선된 경우까지 모두 넣은 확정 명단입니다.</p>
    <div id="ar-winners-body"></div>
  </section>
  </div>


  <div class="ar-group">
    <h2 class="ar-group-title">예측과 실제</h2>

  <section class="ar-section" id="ar-exitpoll" hidden>
    <h2 class="ar-section-title">출구조사 vs 실제</h2>
    <p class="ar-source-line">조사마다 출처를 따로 적었습니다. 시·도별 1위 일치율과 평균 오차는 polis가 계산했습니다.</p>
    <div class="ar-exitpoll-grid" id="ar-exitpoll-grid"></div>
  </section>

  <section class="ar-section" id="ar-polls-link" hidden>
    <h2 class="ar-section-title">여론조사</h2>
    {polls_link}
    <div class="ar-polls-link-host" id="ar-polls-link-host"></div>
  </section>
  </div>


  <div class="ar-group">
    <h2 class="ar-group-title">공약</h2>

  <section class="ar-section" id="ar-pledge-realm-section" hidden>
    <h2 class="ar-section-title">공약 분야 분포</h2>
    <div id="ar-pledge-realm-host"></div>
  </section>
  </div>


  <div class="ar-group">
    <h2 class="ar-group-title">같은 날 치른 재·보궐</h2>

  <section class="ar-section" id="ar-byelection" hidden>
    <h2 class="ar-section-title">재·보궐</h2>
    <div class="ar-byelection-host" id="ar-byelection-host"></div>
  </section>
  </div>

"""

SECTIONS_PRES = """
  <section class="ar-section" id="ar-pres-sido-hex-section" hidden>
    <h2 class="ar-section-title">시도별 결과</h2>
    <p class="ar-source-line">격자·원형은 시·도마다 후보별 득표를 비율대로 나눠 그렸습니다. 균등·지도는 1위 후보의 정당색이고, 1·2위 차이가 작을수록 옅습니다.</p>
    <div class="ar-governor-hex" id="ar-pres-sido-hex"></div>
  </section>

  <section class="ar-section" id="ar-nation" hidden>
    <h2 class="ar-section-title">전국 결과</h2>
    <p class="ar-source-line">데이터 원본: <a href="{nec_url}" target="_blank" rel="noopener">중앙선거관리위원회 선거통계시스템 ↗</a></p>
    <div class="ar-nation-host" id="ar-nation-host"></div>
  </section>

  <section class="ar-section" id="ar-exitpoll" hidden>
    <h2 class="ar-section-title">출구조사 vs 실제</h2>
    <p class="ar-source-line">조사마다 출처를 따로 적었습니다. 시·도별 1위 일치율과 평균 오차는 polis가 계산했습니다.</p>
    <div class="ar-exitpoll-grid" id="ar-exitpoll-grid"></div>
  </section>

  <section class="ar-section" id="ar-polls-link" hidden>
    <h2 class="ar-section-title">여론조사</h2>
    {polls_link}
    <div class="ar-polls-link-host" id="ar-polls-link-host"></div>
  </section>

  <section class="ar-section" id="ar-pledge-realm-section" hidden>
    <h2 class="ar-section-title">공약 분야 분포</h2>
    <div id="ar-pledge-realm-host"></div>
  </section>

  <section class="ar-section" id="ar-compare-section" hidden>
    <div id="ar-compare-host"></div>
  </section>
"""

SECTIONS_BYELECTION = """
  <section class="ar-section" id="ar-by-sido-section" hidden>
    <h2 class="ar-section-title">광역단체장 결과</h2>
    <p class="ar-source-line">데이터 원본: <a href="{nec_url}" target="_blank" rel="noopener">중앙선거관리위원회 ↗</a></p>
    <div class="ar-by-sido-host" id="ar-by-sido-host"></div>
  </section>

  <section class="ar-section" id="ar-by-supt-section" hidden>
    <h2 class="ar-section-title">교육감 결과</h2>
    <p class="ar-source-line">교육감은 정당의 추천·표방이 금지된 직이라 정당 표시가 없습니다.</p>
    <div class="ar-by-sido-host" id="ar-by-supt-host"></div>
  </section>

  <section class="ar-section" id="ar-by-district-section" hidden>
    <h2 class="ar-section-title">국회의원 재·보궐 결과</h2>
    <div class="ar-by-district-host" id="ar-by-district-host"></div>
  </section>

  <section class="ar-section" id="ar-by-sigungu-section" hidden>
    <h2 class="ar-section-title">기초단체장 결과</h2>
    <div class="ar-by-sigungu-host" id="ar-by-sigungu-host"></div>
  </section>

  <section class="ar-section" id="ar-by-sido-mem-section" hidden>
    <h2 class="ar-section-title">광역의원 결과</h2>
        <div class="ar-by-sido-mem-host" id="ar-by-sido-mem-host"></div>
  </section>

  <section class="ar-section" id="ar-by-sigungu-mem-section" hidden>
    <h2 class="ar-section-title">기초의원 결과</h2>
        <div class="ar-by-sigungu-mem-host" id="ar-by-sigungu-mem-host"></div>
  </section>

  <section class="ar-section" id="ar-by-reasons-section" hidden>
    <h2 class="ar-section-title">실시 사유</h2>
    <p class="ar-source-line">다시 뽑게 된 까닭입니다. 전임자와 그 소속 정당, 사유를 적었습니다.</p>
    <div class="ar-by-reasons-host" id="ar-by-reasons-host"></div>
  </section>

  <section class="ar-section" id="ar-pledge-realm-section" hidden>
    <h2 class="ar-section-title">공약 분야 분포</h2>
    <div id="ar-pledge-realm-host"></div>
  </section>
"""

SECTIONS_GENERAL = """
  <section class="ar-section" id="ar-parliament" hidden>
    <h2 class="ar-section-title">의회 구성</h2>
    <p class="ar-source-line">데이터 원본: <a href="{nec_url}" target="_blank" rel="noopener">중앙선거관리위원회 ↗</a></p>
    <div class="ar-parliament-table" id="ar-parliament-table"></div>
  </section>

  <section class="ar-section" id="ar-proportional" hidden>
    <h2 class="ar-section-title">비례대표 정당 득표</h2>
    <div class="ar-nation-host" id="ar-proportional-host"></div>
  </section>

  <section class="ar-section" id="ar-exitpoll" hidden>
    <h2 class="ar-section-title">출구조사 vs 실제</h2>
    <p class="ar-source-line">조사마다 출처를 따로 적었습니다. 3사 공동조사는 표본을 함께 쓰지만 의석 예측은 각 사가 따로 냈습니다. 예측 범위 안 적중은 polis가 계산했습니다.</p>
    <div class="ar-exitpoll-grid" id="ar-exitpoll-grid"></div>
  </section>

  <section class="ar-section" id="ar-polls-link" hidden>
    <h2 class="ar-section-title">여론조사</h2>
    {polls_link}
    <div class="ar-polls-link-host" id="ar-polls-link-host"></div>
  </section>
"""

FOOT_CHROME = """
  <footer class="foot">
    <div class="foot-row">
      <span class="ar-foot-src"><a href="https://info.nec.go.kr" target="_blank" rel="noopener">중앙선거관리위원회 선거통계시스템</a>{nec_source_suffix}</span>
      {nesdc_link}{wiki_link}
    </div>
  </footer>
</main>

"""

# ⚠️ 스크립트 목록은 **여기 한 곳**이다. 하네스(render_only)가 같은 상수를 쓴다 —
# 두 벌이 되면 하네스와 공개 페이지가 다른 걸 렌더하고, 그러면 캡처한 사진은
# 재현이 아니라 근사가 된다.
FOOT_SCRIPTS = """<script src="assets/regions.js"></script>
<script src="assets/parties.js"></script>
<script src="assets/utils.js"></script>
<script src="assets/lens-switcher.js"></script>
{extra_scripts}<script src="assets/elections.js"></script>
<script src="assets/view-keys.js"></script><!-- 뷰 키(host×mode) — 생성물 -->
<script src="assets/view-state.js"></script><!-- 화면 상태 ↔ URL -->
<script src="assets/region-paths.js"></script><!-- 지도에서 고른 곳 → /region/ -->
<script src="assets/brush.js"></script><!-- 지도 칸 ↔ 표 행 연동 하이라이트 -->
<script src="assets/map-filter.js"></script><!-- 지도 위 동적 질의(기초단체장 접전) -->
<script src="assets/figure-tools.js"></script><!-- 그림·CSV -->
<script src="assets/svg-viewport.js"></script><!-- SVG 팬·줌 (방식 뷰 공용) -->
<script src="assets/encoding-toggle.js"></script><!-- 인코딩 토글(아이콘+가족) -->
<script src="assets/archive/shared.js"></script>
<script src="assets/archive/local.js"></script>
<script src="assets/archive/render-governor-hex.js"></script>
<script src="assets/archive/render-sido-map.js"></script>
<script src="assets/archive/render-sigungu-map.js"></script><!-- 시군구 지리 코로플레스(대선 시군구 명도 geo) -->
<script src="assets/archive/render-sido-prop.js"></script>
<script src="assets/archive/render-sido-view.js"></script>
<script src="assets/archive/render-metro-hex.js"></script>
<script src="assets/cartogram-util.js"></script>
<script src="assets/hexgrid.js"></script><!-- hexCenter·hexPoints(선거구 hex 의존) -->
<script src="assets/render-sigungu-cartogram.js"></script><!-- 시군구 표비례 카토그램(격자/dorling) -->
<script src="assets/render-district-hex.js"></script><!-- 선거구 hex(공용) -->
<script src="assets/archive/render-district-map.js"></script><!-- 선거구 지리 코로플레스 -->
<script src="assets/trust.js"></script><!-- 신뢰 상태 (docs/trust-states.md) -->
<script src="assets/archive/person-link.js"></script><!-- 후보 → 인물 페이지 -->
<script src="assets/archive/render-comparison.js"></script><!-- 이전 회차 대비 변화 -->
<script src="assets/archive/render-pledge-realms.js"></script><!-- 공약 분야 분포 -->
<script src="assets/archive/render-council-hex.js"></script>
<script src="assets/archive/render-winners.js"></script>
<script src="assets/archive/render-demographics.js"></script><!-- 성연령 득표기여(대선) -->
<script src="assets/archive/pres.js"></script>
<script src="assets/archive/general.js"></script>
<script src="assets/archive/byelection.js"></script>
<script src="assets/archive/core.js"></script>
<script src="assets/theme.js"></script>
<script src="assets/nav.js"></script>
</body>
</html>
"""

FOOT = FOOT_CHROME + FOOT_SCRIPTS


KIND_TO_HERO = {"local": HERO_LOCAL, "presidential": HERO_PRES, "general_election": HERO_GENERAL, "byelection": HERO_BYELECTION}

# 제목 아래 깔린 .ar-source-line(TMI 설명)을 제목 옆 정보 ⓘ 팝오버로 이관.

# --- 결과 요약 (빌드 시점 정적 렌더) -----------------------------------------
# archive 77개는 섹션 제목만 HTML에 있고 수치는 전부 JS가 채웠다. 본문이 744자뿐이라
# 검색엔진이 '크롤링됨 - 색인 생성되지 않음'으로 보류하기 좋은 상태였다. 결과 JSON에서
# 회차 핵심을 뽑아 HTML로도 찍는다 — 화면 섹션은 그대로 JS가 채우므로 중복 표시는 없다.

def _fmt_pct(v):
    return f"{float(v):.1f}%" if v is not None else "—"


_PARTY_PAGES = None
_PERSON_LINKS = {}


def party_href(name: str) -> str | None:
    """정당 페이지가 있는 이름만. 무소속·미등록 군소정당은 링크하지 않는다."""
    global _PARTY_PAGES
    if _PARTY_PAGES is None:
        try:
            _PARTY_PAGES = set(json.loads(
                (ROOT / "data/parties/registry.json").read_text(encoding="utf-8"))["parties"])
        except Exception:
            _PARTY_PAGES = set()
    if name in _PARTY_PAGES:
        return f"/party/{quote(name)}/"
    return None


def person_href(eid: str, tc: str, place: str, name: str) -> str | None:
    """build_person_links가 만든 (직|지역|이름) → slug 색인. 동명이인으로 갈리는 키는
    색인에 아예 없으므로 여기서 억지로 잇지 않는다 — 죽은 링크보다 글자가 낫다."""
    if eid not in _PERSON_LINKS:
        fp = ROOT / "data/person-links" / f"{eid}.json"
        try:
            _PERSON_LINKS[eid] = json.loads(fp.read_text(encoding="utf-8")).get("links") or {}
        except Exception:
            _PERSON_LINKS[eid] = {}
    slug = _PERSON_LINKS[eid].get(f"{tc}|{place}|{name}")
    return f"/person/{quote(slug)}/" if slug else None


def comparison_line(eid: str) -> str:
    """'지난 회차 대비' 한 줄 — 첫 화면에서 답해야 할 네 질문 중 마지막.
    (무슨 선거 / 누가 이겼나 / 투표율은 / **지난번과 뭐가 달라졌나**)

    비교 데이터는 21쌍 다 있는데 스크롤을 한참 내려야 나왔다. 요약은 이 선거의
    입구이므로 여기서 한 줄로 답한다 — 자세한 건 아래 비교 섹션이 이어받는다.

    정적 HTML이라 크롤러도 본다. 첫 화면 JS 렌더(hero)는 크롤러가 못 볼 수 있다.
    """
    em = ROOT / "data/elections" / f"{eid}.json"
    if not em.exists():
        return ""
    try:
        prev = (json.loads(em.read_text(encoding="utf-8")).get("archive") or {}
                ).get("compare_previous")
    except Exception:
        return ""
    if not prev:
        return ""
    fp = ROOT / "data/comparisons" / f"{eid}__{prev}.json"
    if not fp.exists():
        return ""
    try:
        d = json.loads(fp.read_text(encoding="utf-8"))
    except Exception:
        return ""

    bits = []
    t = d.get("turnout") or {}
    if t.get("delta") is not None:
        arrow = "▲" if t["delta"] > 0 else "▼" if t["delta"] < 0 else "="
        bits.append(f'투표율 {t["previous"]}% → <b>{t["current"]}%</b> '
                    f'<span class="ar-cmp-d">{arrow}{abs(t["delta"]):.1f}%p</span>')

    # 대선은 전국 득표율 이동이 본론, 그 외는 자리 증감이 본론이다.
    def top_delta(delta: dict, unit: str, n: int = 3):
        if not delta:
            return None
        items = sorted(delta.items(), key=lambda x: -abs(x[1]))[:n]
        return " · ".join(
            f'{_esc(k)} <span class="ar-cmp-d">{v:+g}{unit}</span>' for k, v in items)

    nat = top_delta((d.get("nation") or {}).get("delta") or {}, "%p")
    if nat:
        bits.append(nat)
    else:
        for tc in ("3", "4", "2"):
            o = (d.get("offices") or {}).get(tc)
            if not o:
                continue
            # 같은 당 사슬로 묶은 증감이 있으면 그것 — 이름별로 쓰면 '새누리당 +8 ·
            # 민주당 -7'처럼 개명·합당이 득실로 보인다.
            seats = top_delta(o.get("delta_by_lineage", o.get("delta_compared_only")) or {}, "")
            if seats:
                bits.append(f'{_esc(o.get("label") or "")} {seats}')
                break
    if not bits:
        return ""
    name = _esc((d.get("_meta") or {}).get("previous_name") or prev)
    return (f'<p class="ar-summary-cmp"><span class="ar-cmp-k">{name} 대비</span> '
            + " · ".join(bits) + '</p>')


def results_summary(eid: str, kind: str) -> str:
    rp = RESULTS_DIR / f"{eid}.json"
    if not rp.exists():
        return ""
    try:
        doc = json.loads(rp.read_text(encoding="utf-8"))
    except Exception:
        return ""
    races = doc.get("races", [])

    def top_of(scope, tc=None, n=3):
        rs = [r for r in races if r.get("scope") == scope and (tc is None or r.get("sg_typecode") == tc)]
        if not rs:
            return []
        cs = sorted((rs[0].get("candidates") or []), key=lambda c: -(c.get("votes") or 0))
        return cs[:n]

    # 요약은 이 선거의 **입구**다. 이름만 적어 두면 여기서 더 갈 데가 없다 —
    # archive에서 인물·정당으로 나가는 링크가 하나도 없었다(측정: person 0·party 0).
    # 당선인 목록은 3,967명이라 필터 UI라서 상호작용 전엔 크롤러도 못 본다.
    def party_cell(name: str) -> str:
        h = party_href(name)
        return f'<a href="{h}">{_esc(name)}</a>' if h else _esc(name)

    rows = []
    if kind == "presidential":
        for c in top_of("nation", "1"):
            nm, pty = c.get("name"), c.get("party")
            ph = person_href(eid, "1", "전국", nm)
            nm_html = f'<a href="{ph}">{_esc(nm)}</a>' if ph else _esc(nm)
            rows.append((f'{nm_html} ({party_cell(pty)})', _fmt_pct(c.get("pct"))))
    elif kind == "general_election":
        seats = {}
        for r in races:
            if r.get("scope") != "district" or r.get("sg_typecode") != "2":
                continue
            for c in (r.get("candidates") or []):
                if c.get("won"):
                    seats[c.get("party") or "무소속"] = seats.get(c.get("party") or "무소속", 0) + 1
        for pty, n in sorted(seats.items(), key=lambda x: -x[1])[:5]:
            rows.append((party_cell(pty), f"지역구 {n}석"))
    else:   # local · byelection — 광역단체장(3) 우선, 없으면 기초단체장(4)·국회의원(2)
        # 재보궐은 그 회차에 치러진 직만 있다 — 광역장이 없으면 기초장·국회의원·지방의원
        # 순으로 내려가며 첫 번째로 데이터가 있는 직을 요약한다(2014-10-29는 기초의원뿐).
        for tc, scope, label in (("3", "sido", "광역단체장"), ("4", "sigungu", "기초단체장"),
                                 ("2", "district", "국회의원"), ("5", "district", "광역의원"),
                                 ("6", "district", "기초의원")):
            won = {}
            for r in races:
                if r.get("sg_typecode") != tc or r.get("scope") != scope:
                    continue
                for c in (r.get("candidates") or []):
                    if c.get("won"):
                        won[c.get("party") or "무소속"] = won.get(c.get("party") or "무소속", 0) + 1
            if won:
                for pty, n in sorted(won.items(), key=lambda x: -x[1])[:5]:
                    rows.append((party_cell(pty), f"{label} {n}곳"))
                break
    if not rows:
        return ""

    # 투표율 — 전국 합계가 있으면 그것, 없으면 시도 가중평균.
    # voters가 아예 없는 회차(1~4회 지선)는 계산하지 않고 문구를 뺀다. None을 0으로
    # 더하면 '투표율 0.0%'라는 없던 사실이 만들어진다 — 결손은 0이 아니다.
    top = [r for r in races if r.get("scope") in ("sido", "nation")]
    el = sum(r.get("electors") or 0 for r in top)
    have_vo = [r for r in top if r.get("voters") is not None]
    vo = sum(r["voters"] for r in have_vo)
    # 일부만 있으면 그 합은 전국 투표율이 아니다 — 전부 있을 때만 쓴다.
    # 재보궐은 선거구마다 따로 치른 선거들의 묶음이다 — 시도 단위 한 곳(교육감 등)의
    # 투표율을 그날 전체 투표율처럼 쓰지 않는다.
    # 지선·총선은 히어로가 이미 투표율을 보여 준다 — 같은 숫자를 여기서 또 쓰지 않는다.
    # 대선 히어로엔 투표율 칸이 없어 여기 한 번 쓴다.
    turnout = (f"투표율은 {vo / el * 100:.1f}%입니다. "
               if (kind == "presidential" and el and have_vo and len(have_vo) == len(top)) else "")

    items = "".join(f"<li><b>{a}</b> <span>{b}</span></li>" for a, b in rows)
    return (f'<section class="ar-summary"><h2>결과 요약</h2>'
            f'<ul class="ar-summary-list">{items}</ul>'
            + comparison_line(eid)
            + (f'<p class="ar-summary-note">{turnout}'
            # archive에서 지역 entity로 나가는 길. 시군구 265곳을 다 나열하지 않고
            # 허브 1-hop으로 둔다(역방향은 이미 강하다 — 지역 페이지가 archive 25개를 링크).
            f'시·군·구별 역대 기록은 <a href="/region/">지역 페이지</a>에서 볼 수 있습니다.</p>')
            + '</section>')


# 화면엔 제목만 — 누르면(ⓘ) 설명이 읽기 좋은 크기로 뜬다. (assets/components.css .info-i/.info-pop)
_SRC_RE = re.compile(r'<h2 class="ar-section-title">([^<]*)</h2>\s*<p class="ar-source-line">(.*?)</p>')


def _sourceline_to_info(html: str) -> str:
    def repl(m: "re.Match[str]") -> str:
        title, body = m.group(1), m.group(2)
        return (f'<h2 class="ar-section-title">{title}'
                f'<span class="info-i" tabindex="0" role="button" aria-label="설명">i'
                f'<span class="info-pop">{body}</span></span></h2>')
    return _SRC_RE.sub(repl, html)



# --- 서사 그룹 -----------------------------------------------------------------
# 섹션이 전부 같은 위계로 늘어서면 '무엇에 답하는 묶음인지'가 없어 길게만 느껴진다.
# 섹션을 지우거나 접지 않고 그룹을 얹어 계층을 만든다. 그룹은 trust provenance의
# 상속 단위이기도 하다(같은 데이터 family = 같은 부모).
#
# 회차 종류마다 있는 섹션이 다르므로, 없는 섹션은 조용히 건너뛰고 빈 그룹은 만들지 않는다.

def group_sections(body: str, groups: list) -> str:
    """섹션 블록을 서사 그룹으로 재배열. groups = [(제목, [section_id...])]"""
    blocks = {}
    for m in re.finditer(r'\n  <section class="ar-section" id="(ar-[a-z0-9-]+)"[\s\S]*?\n  </section>\n',
                         body):
        blocks[m.group(1)] = m.group(0)
    if not blocks:
        return body
    out, seen = [], set()
    for title, ids in groups:
        have = [i for i in ids if i in blocks]
        if not have:
            continue                       # 이 회차에 없는 그룹은 만들지 않는다
        out.append(f'\n  <div class="ar-group">\n    <h2 class="ar-group-title">{title}</h2>')
        for i in have:
            out.append(blocks[i].rstrip('\n'))
            seen.add(i)
        out.append('  </div>\n')
    for k, v in blocks.items():            # 그룹 미지정 섹션도 잃지 않는다
        if k not in seen:
            out.append(v.rstrip('\n'))
    return '\n'.join(out) + '\n'


# 그룹 제목만 둔다. 예전엔 질문형 부제('결과 / 이 선거에서 무슨 일이 있었나')가
# 모든 그룹에 붙어 제목을 한 번 더 말했다. 섹션 이름은 짧고 건조하게 — nav의
# "선거 / 인물·정당 / 역사"와 같은 명명법. 모집단(당선인만/등록 후보 전체)은
# 회차마다 달라 고정 문구로는 정확할 수 없다 — 차트 위 note가 말한다.
# 지선 템플릿(SECTIONS_LOCAL)은 그룹을 직접 적으므로 거기 제목도 같이 바꾼다.
G_RESULT = "결과"
G_CHANGE = "지난 선거와 비교"
G_WHO = "누가 경쟁했나"
G_BEFORE = "예측과 실제"
G_PLEDGE = "공약"
G_TOGETHER = "같은 날 치른 재·보궐"

GROUPS_BY_KIND = {
    "presidential": [
        (G_RESULT, ["ar-nation", "ar-pres-sido-hex-section"]),
        (G_CHANGE, ["ar-compare-section"]),
        (G_BEFORE, ["ar-exitpoll", "ar-polls-link"]),
        (G_PLEDGE, ["ar-pledge-realm-section"]),
    ],
    "general_election": [
        (G_RESULT, ["ar-parliament", "ar-proportional"]),
        (G_CHANGE, ["ar-compare-section"]),
        (G_BEFORE, ["ar-exitpoll", "ar-polls-link"]),
    ],
    "byelection": [
        (G_RESULT, ["ar-by-sido-section", "ar-by-supt-section", "ar-by-district-section",
                     "ar-by-sigungu-section", "ar-by-sido-mem-section",
                     "ar-by-sigungu-mem-section"]),
        (G_WHO, ["ar-by-reasons-section"]),
        (G_PLEDGE, ["ar-pledge-realm-section"]),
    ],
}


KIND_TO_SECTIONS = {
    k: _sourceline_to_info(group_sections(v, GROUPS_BY_KIND[k]) if k in GROUPS_BY_KIND else v)
    for k, v in {
        "local": SECTIONS_LOCAL, "presidential": SECTIONS_PRES,
        "general_election": SECTIONS_GENERAL, "byelection": SECTIONS_BYELECTION,
    }.items()}



def region_table(eid: str, kind: str, n=None) -> str:
    """지역별 결과를 **정적 표**로 — 크롤러가 렌더 없이 읽는 유일한 본문.

    2026-08 측정: archive 페이지의 정적 텍스트가 1,120자였다. 결과 섹션이 전부
    `<section hidden>` 빈 껍데기고 JS가 채우기 때문이다(제목까지 숨어 있었다).
    같은 시점 region 페이지는 1,953자였는데 — 지도가 없는 대신 표를 정적으로 낸다.
    그게 이 저장소가 이미 갖고 있던 정답이라, archive를 region처럼 만든다.

    지도를 이미지로 바꾸는 것으로는 이걸 못 고친다. `<polygon><title>부산 · 이재명
    48.1%</title>`는 적어도 글자인데 `<img alt="">`는 아무것도 아니다.

    **여기는 요약까지다.** 지역별 상세(당선인 227~254행)는 /history/{종류}/{n}/{직위}/가
    갖는다. 한때 여기도 그 표를 냈다가 두 페이지의 본문이 100% 같아졌다 — 같은 질의를
    두고 우리 페이지끼리 경쟁하는 상태다(docs/page-map.md gap-3이 지적한 그것이,
    본문이 둘 다 비어 있던 동안에는 잠복해 있었다).

    축을 이렇게 나눈다:
        archive/{선거}                 그 선거 전체 — 전국·시도 요약, 직위별, 다른 렌즈로 가는 길
        history/{종류}/{n}/{직위}       그 직위의 지역별 상세
        polls/{선거}                   여론조사 대조

    계열마다 자연스러운 단위가 다르다(scope 인벤토리로 확인):
        대선   tc=1 scope=sido        시도별 1위
        지선   tc=3 scope=sido        광역단체장
        총선   tc=2 scope=district    선거구를 시도로 집계(시도 단위 race가 없다)
        재보궐 그 회차에 치러진 race 그대로 (직·지역이 회차마다 다르다)
    """
    rp = RESULTS_DIR / f"{eid}.json"
    if not rp.is_file():
        return ""
    try:
        races = (json.loads(rp.read_text(encoding="utf-8")) or {}).get("races") or []
    except Exception:
        return ""

    def pick(tc, scope):
        return [r for r in races if r.get("sg_typecode") == tc and r.get("scope") == scope]

    def turnout(r):
        el, vo = r.get("electors"), r.get("voters")
        return _fmt_pct(round(vo / el * 100, 1)) if el and vo else "—"

    def name_cell(r, tc, place, c):
        nm = c.get("name") or ""
        h = person_href(eid, tc, place, nm)
        return f'<a href="{h}">{_esc(nm)}</a>' if h else _esc(nm)

    def party_cell(name):
        h = party_href(name or "")
        return f'<a href="{h}">{_esc(name)}</a>' if h else _esc(name or "무소속")

    head, rows, cap, detail_link = [], [], "", ""

    if kind in ("presidential", "local"):
        tc = "1" if kind == "presidential" else "3"
        rs = pick(tc, "sido")
        if not rs:
            return ""
        cap = "시도별 1위" if kind == "presidential" else "시도별 광역단체장"
        # 광역단체장·교육감은 office_by_sido가 표를 안 낸다(접는 단위 == 뽑는 단위라
        # 전부 `1곳`이 된다). history로 가는 문은 「직위별 결과」 표가 이미 들고
        # 있으므로 닫히지 않는다 — 이건 그 데이터를 **보고 있는 자리**에서 상세로
        # 가는 두 번째 문이다.
        if kind == "local" and n:
            detail_link = (f'    <p class="ar-source-line">'
                           f'<a href="/history/local/{n}/governor/">지역별 전체 표 →</a></p>\n')
        head = ["시도", "1위 후보", "정당", "득표율", "투표율"]
        for r in rs:
            cs = sorted(r.get("candidates") or [], key=lambda c: -(c.get("votes") or 0))
            if not cs:
                continue
            c = cs[0]
            rows.append([_esc(r.get("sido") or ""), name_cell(r, tc, r.get("sido") or "", c),
                         party_cell(c.get("party")), _fmt_pct(c.get("pct")), turnout(r)])

    elif kind == "general_election":
        # **총선은 여기서 표를 내지 않는다.** office_by_sido의 「지역구 — 시도별」이
        # 같은 17행을 더 많은 정보로 낸다 — 이 표가 `서울 | 48 | 더불어민주당 | 37석`
        # (1당만)인데 그쪽은 `서울 | 48석 | 더불어민주당 37 · 국민의힘 11`(전체 분포)
        # 이고 history로 가는 링크까지 든다. 이 표의 정보가 그쪽의 부분집합이라,
        # 한 페이지에 시도별 표를 둘 걸고 있었다(2026-09-03).
        return ""

    else:   # byelection — 회차마다 치러진 직·지역이 다르다. 있는 그대로 적는다.
        cap = "치러진 선거"
        head = ["지역", "직", "당선", "정당", "득표율"]
        for r in races:
            if (r.get("scope") or "").endswith(("_sigungu", "_part")):
                continue        # 같은 race의 시군구 분해 — 중복이다
            cs = [c for c in (r.get("candidates") or []) if c.get("won")]
            if not cs:
                continue
            c = cs[0]
            tc = r.get("sg_typecode") or ""
            place = r.get("sigungu") or r.get("sido") or ""
            rows.append([_esc(place), _esc(TC_LABEL.get(tc, tc)),
                         name_cell(r, tc, place, c), party_cell(c.get("party")),
                         _fmt_pct(c.get("pct"))])

    if not rows:
        return ""
    th = "".join(f"<th>{h}</th>" for h in head)
    tr = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in row) + "</tr>" for row in rows)
    return (f'\n  <section class="ar-section" id="ar-region-table">\n'
            f'    <h2 class="ar-section-title">{cap}</h2>\n'
            # 상세로 가는 문은 제목에 붙이지 않고 제목 아래 따로 — 제목과 링크가 한 줄로
            # 엉겨 '시도별 광역단체장 지역별 상세 →'로 읽혔다.
            f'{detail_link}'
            f'    <div class="pp-scroll">'
            f'<table class="pp-static"><caption>{cap} — {len(rows)}곳</caption>'
            f'<thead><tr>{th}</tr></thead><tbody>{tr}</tbody></table></div>\n'
            f'  </section>\n')



# archive가 "그 선거 전체"를 말하려면 직위 하나로는 부족하다. 지선은 4직위가 한날
# 치러지고, 대선은 후보가 여럿이고, 총선은 지역구와 비례가 따로다. 지역별 상세는
# history가 갖되(중복 금지), **무엇이 어떻게 끝났는지**는 여기가 전부 적는다.
# 회차 상세 경로 — 대선만 여기서 링크한다(총선·지선은 직위별 표가 이미 건다).
HIST_PATH = {"presidential": "/history/presidential/{n}/"}

# (sg_typecode, scope, 라벨, history 경로, 세는 법)
#
# ⚠️ **세는 법이 직위마다 다르다.** 지역구·단체장은 선거구마다 1명이 이기므로 won을
# 센다. 비례대표는 **전국 정당 득표율로 배분**하므로 won을 세면 안 된다 — 그런데
# 2026-09까지 ("7","sido")로 두고 won을 세서, 17개 시도의 1위 정당을 한 석씩 세어
# **비례 46석이 '17석'으로 나왔다**(21·20대도 17석). 진짜 배분은 전국 행의
# proportional_seats에 있다(46·47·47).
#
# ⚠️ **세는 말도 직위마다 다르다.** 단체장·교육감은 한 곳에서 1명이라 '곳'이 곧
# 당선인 수지만, 광역·기초의원은 중선거구제라 다르다 — 9회 강원 기초의원은 선거구
# 56곳에서 154명이 나온다. 2026-09까지 '곳'에 선거구 수를 넣고 옆 칸엔 당선인을
# 세어서, `강원 | 56곳 | 국민의힘 80 · 더불어민주당 71`처럼 두 칸의 단위가 서로
# 달랐다(15개 시도 전부). 광역의원은 대개 1:1이라 우연히 맞아서 안 보였다.
# 이제 두 칸 다 **당선인**을 센다 — 한 행 안에서 합이 맞는다.
OFFICE_SPECS = {
    "local": [("3", "sido", "광역단체장", "/history/local/{n}/governor/", "won", "곳"),
              ("4", "sigungu", "기초단체장", "/history/local/{n}/mayor/", "won", "곳"),
              # ⚠️ 교육감은 **시도 단위로** 뽑는다. 2026-09까지 scope="sigungu"라
              # 시군구 256행을 당선인으로 세어 「직위별 결과」가 **"교육감 256곳"**,
              # 시도별 집계가 "강원 18곳 무소속 18"이라 적었다 — 강원 교육감은 1명이다.
              # 같은 착오를 history 표에서도 고쳤다(4f2129ece).
              ("11", "sido", "교육감", "/history/local/{n}/superintendent/", "won", "곳"),
              ("5", "district", "광역의원", None, "won", "석"),
              ("6", "district", "기초의원", None, "won", "석")],
    "general_election": [("2", "district", "지역구",
                          "/history/national-assembly/{n}/", "won", "석"),
                         ("7", "nation", "비례대표", None, "prop", "석")],
    # ⚠️ 대선은 여기 없다. 전국 1행이라 '직위별 집계' 표로는 '대통령 1곳'이 되어
    # 표가 아무 말도 안 한다. 대선 archive → history 링크는 아래 polls_link 자리에서
    # 함께 낸다(2026-08-28에 대선 3쪽만 history로 나가는 문이 없던 것을 그렇게 고쳤다).
    "byelection": [],
}


def office_summary(eid: str, kind: str, n) -> str:
    """직위별 정당 집계 — 지역 행이 아니라 '몇 석/몇 곳'만. history와 겹치지 않는다."""
    specs = OFFICE_SPECS.get(kind)
    if not specs:
        return ""
    races = _rt.load_races(eid)
    if not races:
        return ""
    rows = []
    for tc, scope, label, href, mode, unit in specs:
        won: dict = {}
        for r in races:
            if r.get("sg_typecode") != tc or r.get("scope") != scope:
                continue
            for c in (r.get("candidates") or []):
                if mode == "prop":
                    # 비례는 '이겼다'가 아니라 '몇 석 받았다'다. seats가 없는 옛
                    # 회차는 proportional_seats에 있다(21·20대).
                    s = c.get("proportional_seats")
                    if s is None:
                        s = c.get("seats")
                    if s:
                        k = c.get("party") or c.get("name") or "무소속"
                        won[k] = won.get(k, 0) + s
                elif c.get("won"):
                    won[c.get("party") or "무소속"] = won.get(c.get("party") or "무소속", 0) + 1
        if not won:
            continue
        total = sum(won.values())
        top = sorted(won.items(), key=lambda x: -x[1])
        detail = " · ".join(f"{_party_link(p)} {v}" for p, v in top[:6])
        cell = f'<a href="{href.format(n=n)}">{_esc(label)}</a>' if href and n else _esc(label)
        rows.append([cell, f"{total}{unit}", detail])
    if not rows:
        return ""
    return _rt.table_html("ar-office-summary", "직위별 결과",
                          ["직위", "총", "정당별"], rows, unit="개")




def map_figures(eid: str, title: str) -> str:
    """결과 지도 그림 — 매니페스트가 가리키는 뷰를 <figure>로.

    2026-08까지 이 페이지들은 지도를 **렌더 후에만** 갖고 있었다. 정적 HTML에 <svg>가
    0개였고, 크롤러가 렌더하기 전에는 지도가 존재하지 않았다. 그림은 이미 414장
    만들어 두고 정작 페이지에 안 걸고 있었던 것이다(elections.html 썸네일로만 썼다).

    alt는 비우지 않는다. 이 저장소의 <img> 58개는 전부 alt=""인데, 그건 옆에 같은
    내용의 글자가 있는 장식 썸네일이라 옳았다. 본문 그림은 다르다 — 여기서 관례를
    의도적으로 깬다. 문구는 view_registry의 label·desc에서 온다(네 번째 표를 만들지
    않는다).

    ⚠️ width/height를 반드시 박는다. 뷰마다 종횡비가 440×202~820×930으로 제각각이라
    없으면 로드 때마다 레이아웃이 튄다.
    """
    mf = ROOT / "data" / "map_manifest.json"
    if not mf.is_file():
        return ""
    try:
        e = (json.loads(mf.read_text(encoding="utf-8")).get("elections") or {}).get(eid) or {}
    except Exception:
        return ""
    views = e.get("views") or []
    meta = e.get("meta") or {}
    if not views:
        return ""
    # archive는 **개요**만. 표를 시도 집계로 접었듯 그림도 접는다 — 전체 뷰는
    # /history/{종류}/{n}/{직위}/가 갖는다. 안 그러면 두 URL이 같은 10장을 나란히
    # 걸고, 표에서 막 끊어낸 중복이 그림에서 되살아난다.
    primary = e.get("primary") or views[0]
    overview = [v for v in ([primary] + PRIMARY_ORDER) if v in views]
    seen, order = set(), []
    for v in overview:
        if v not in seen:
            seen.add(v)
            order.append(v)

    figs = []
    for v in order:
        f = ROOT / "og" / "maps" / eid / f"{v}.png"
        if not f.is_file():
            continue
        m = meta.get(v)
        if not m:
            continue        # 무엇인지 모르는 그림은 걸지 않는다(매니페스트 unlabeled)
        wh = _rt.png_size(f)
        if not wh:
            continue
        w, h = wh
        figs.append(_rt.fig(eid, v, m, w, h, title))
    if not figs:
        return ""
    return ('\n  <section class="ar-section" id="ar-map-figures">\n'
            '    <h2 class="ar-section-title">결과 지도</h2>\n'
            f'    <div class="map-fig-grid">{"".join(figs)}</div>\n'
            '  </section>\n')

def office_by_sido(eid: str, kind: str, n) -> str:
    """직위별 **시도 집계** — archive의 입도.

    history가 시군구/선거구 한 줄씩(227~254행)을 갖는다면, archive는 같은 데이터를
    시도로 접어서 본다(17행). 같은 사실을 다른 입도로 말하는 것이지 베끼는 게 아니다 —
    "부산에서 기초단체장 16곳 중 국민의힘 11"은 history의 어느 행에도 없다.

    이 구분이 무너지면(archive가 227행을 그대로 내면) 같은 질의를 두고 우리 페이지끼리
    경쟁한다. 2026-08 실제로 그렇게 만들었다가 되돌렸다.
    """
    specs = OFFICE_SPECS.get(kind) or []
    races = _rt.load_races(eid) if specs else []
    if not races:
        return ""
    out = []
    for tc, scope, label, href, mode, unit in specs:
        if mode == "prop":
            # **비례는 시도별 표를 내지 않는다.** 의석이 전국 단위로 배분되므로
            # '시도별 몇 석'이라는 것이 존재하지 않는다. won을 세던 시절엔 17개
            # 시도가 각 1석으로 찍혀, 이 저장소가 금기로 삼은 '비례를 승자독식으로
            # 그리기'를 표로 하고 있었다. 시도별로 의미 있는 건 정당 **득표율**이고
            # 그건 지도(prop-grid·prop-hex)가 보여준다.
            continue
        if scope == "sido":
            # **접는 단위가 뽑는 단위와 같으면 접어도 아무 말이 안 된다.** 광역단체장은
            # 시도마다 1명이라 16행이 전부 `1곳 · 정당 1`이었다 — 바로 위 「시도별
            # 광역단체장」 표에 이미 있는 사실을 아무것도 더하지 않고 되풀이했다.
            # 대선을 OFFICE_SPECS에서 뺀 것과 같은 이유다("대통령 1곳"). 다만
            # history로 나가는 문은 살려야 해서 region_table 캡션이 그 링크를 든다.
            continue
        by: dict = {}
        for r in races:
            if r.get("sg_typecode") != tc or r.get("scope") != scope:
                continue
            sido = r.get("sido") or ""
            if not sido:
                continue
            b = by.setdefault(sido, {"n": 0, "p": {}})
            for c in (r.get("candidates") or []):
                if c.get("won"):
                    pty = c.get("party") or "무소속"
                    b["p"][pty] = b["p"].get(pty, 0) + 1
                    b["n"] += 1        # 선거구가 아니라 **당선인**을 센다(중선거구)
        rows = []
        for sido, b in by.items():
            if not b["p"]:
                continue
            top = sorted(b["p"].items(), key=lambda x: -x[1])
            rows.append([_esc(sido), f'{b["n"]}{unit}',
                         " · ".join(f"{_party_link(pp)} {vv}" for pp, vv in top[:4])])
        if len(rows) < 2:
            continue        # 시도 하나뿐이면 접을 게 없다(재보궐 등)
        html = _rt.table_html(f"ar-by-sido-{tc}", f"{label} — 시도별",
                              ["시도", "당선인", "정당별"], rows)
        if href and n:
            # 상세로 가는 문은 제목 아래 따로 — 제목·캡션에 섞으면 '…시도별 지역별 상세 →'가 된다.
            html = html.replace('</h2>\n', f'</h2>\n    <p class="ar-source-line">'
                                f'<a href="{href.format(n=n)}">지역별 전체 표 →</a></p>\n', 1)
        out.append(html)
    return "".join(out)

def _party_link(name: str) -> str:
    h = party_href(name or "")
    return f'<a href="{h}">{_esc(name)}</a>' if h else _esc(name or "무소속")


def nation_table(eid: str, kind: str) -> str:
    """전국 후보별 득표 — 요약(상위 3)이 아니라 **전원**. 대선의 본문은 이것이다."""
    if kind != "presidential":
        return ""
    races = _rt.load_races(eid)
    nat = [r for r in races if r.get("scope") == "nation" and r.get("sg_typecode") == "1"]
    if not nat:
        return ""
    cs = sorted(nat[0].get("candidates") or [], key=lambda c: -(c.get("votes") or 0))
    rows = []
    for i, c in enumerate(cs, 1):
        nm = c.get("name") or ""
        ph = person_href(eid, "1", "전국", nm)
        rows.append([str(i), f'<a href="{ph}">{_esc(nm)}</a>' if ph else _esc(nm),
                     _party_link(c.get("party")),
                     f'{(c.get("votes") or 0):,}', _fmt_pct(c.get("pct"))])
    return _rt.table_html("ar-nation-table", "전국 후보별 득표",
                          ["순위", "후보", "정당", "득표", "득표율"], rows, unit="명")

TC_LABEL = {"1": "대통령", "2": "국회의원", "3": "광역단체장", "4": "기초단체장",
            "5": "광역의원", "6": "기초의원", "7": "비례대표", "11": "교육감"}

def nec_source_suffix(meta: dict) -> str:
    """data_source_note(예 '중앙선거관리위원회 OpenAPI')를 푸터 NEC 링크 옆 인라인 접미로.
    '중앙선거관리위원회'는 링크 텍스트에 이미 있으니 떼고 방식만(예 'OpenAPI') ' · '로 붙임."""
    note = (meta.get("archive") or {}).get("data_source_note", "")
    # 노트는 빌드용 메모라 API ID·서비스 코드(VCCP09·SPARQL·tc7)가 섞여 있다. 푸터엔
    # 독자가 알아볼 자료 이름만 낸다. 자세한 출처는 /about/data/가 말한다.
    if not note:
        return ""
    if "OpenAPI" in note:
        method = "공공데이터 API"
    elif "LOD" in note:
        method = "선거통계 LOD · 전국구는 위키백과"
    elif "간접선거" in note:
        method = "간접선거 기록"
    elif "당선인명부" in note and "개표현황" in note:
        method = "당선인명부 · 개표현황"
    elif "당선인명부" in note:
        method = "역대 당선인명부"
    elif "개표현황" in note:
        method = "역대 개표현황"
    else:
        method = note.replace("중앙선거관리위원회", "").strip().lstrip("·").strip()
    return f' · {method}' if method else ""


def hero_status(d: dict) -> str:
    return "개표 결과 수집 중." if d["is_active"] else "확정 결과."


def counting_title(d: dict) -> str:
    return "개표 진행 · 시도별" if d["is_active"] else "광역단체장 결과 · 시도별"



# ── 캡처 전용 변종 (하네스) ──────────────────────────────────────────────────
# 지도 그림은 살아있는 archive 페이지를 헤드리스로 열어 찍는다. 공개 페이지에서
# 렌더를 걷어내면 그 원본이 사라지므로, 같은 것을 **빌드 시점에만** 만든다.
#
# ⚠️ 섹션을 골라 담지 않는다. assets/archive/*.js에 getElementById(...).hidden = false가
#    **가드 없이 24곳** 있다(local.js:175 등). 지도와 무관한 섹션 하나만 빠져도
#    mode.render()가 예외로 죽고 지도가 통째로 안 그려지는데, 캡처는 그걸 "지도 없음"으로
#    조용히 넘어간다 — 매니페스트가 재보궐과 구분 못 하는 absent를 적게 된다.
#    그래서 KIND_TO_SECTIONS를 공개 페이지와 **같은 상수에서 통째로** 쓴다.
#
# 버리는 것: nav·hero·breadcrumb·표·figure·footer·테마 토글 버튼. 화면에 안 보이는
# 것들이고 캡처에 영향이 없다.
HEAD_RENDER = """<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex">
<!-- 캡처 전용. .render/ 는 gitignore되고 캡처 후 지워진다. -->
<base href="/">
<script>try{{var _m=localStorage.getItem('vote-ysw-theme');if(_m==='dark')document.documentElement.setAttribute('data-theme','dark');else if(_m==='light')document.documentElement.setAttribute('data-theme','light');}}catch(_e){{}}</script>
<link rel="stylesheet" href="assets/common.css">
<link rel="stylesheet" href="assets/components.css">
<link rel="stylesheet" href="assets/archive.css">
<script id="archive-meta">window.__ARCHIVE__ = {{ id: '{id}' }};</script>
</head>
<body>
<main class="ar-main">
"""


def render_only(meta: dict) -> str:
    """캡처용 HTML. 공개 페이지와 같은 KIND_TO_SECTIONS·같은 FOOT_SCRIPTS를 쓴다."""
    d = derive(meta)
    d["hero_status"] = hero_status(d)
    d["counting_title"] = counting_title(d)
    d["nec_url"] = (NEC_RESULTS_URL.format(election_id_full=d["election_id_full"])
                    if d["election_id_full"] else "https://info.nec.go.kr")
    d["wiki_link"] = ""
    d["extra_scripts"] = ('<script src="assets/parliament.js"></script>\n'
                          if d["kind"] == "general_election" else "")
    d["nec_source_suffix"] = nec_source_suffix(meta)
    # 히어로·요약도 넣는다. 벗기는 게 목적이 아니라 **캡처가 재현되는 것**이 목적이고,
    # 앞 내용이 빠지면 레이아웃이 달라져 일부 뷰가 다르게(또는 아예 안) 그려진다.
    # 실제로 총선 parliament-chart가 하네스에서 안 그려졌다.
    hero = KIND_TO_HERO[d["kind"]].format(**d)
    return (HEAD_RENDER.format(**d)
            + render_tophead({}, hero)
            + results_summary(d["id"], d["kind"])
            + KIND_TO_SECTIONS[d["kind"]].format(**d)
            + FOOT_SCRIPTS.format(**d))


def write_render_only(metas: list, out: Path, only: set | None = None) -> int:
    """.render/{slug}/index.html 생성. 커밋되는 파일은 하나도 건드리지 않는다.

    ⚠️ **미완이다. 캡처 원본으로 쓰지 말 것** (build_og_maps 기본값이 --source archive인 이유).

    공개 페이지에서 지도 렌더를 걷어내려면 캡처 원본이 따로 있어야 해서 만들었다.
    2026-08-26 A/B 검증 결과:

        archive 1회 vs 2회    최대 평균차  0.01   ← 공개 페이지는 재현된다
        harness 1회 vs 2회    최대 평균차 13.56   ← 하네스는 실행마다 다르다
        archive vs harness    최대 평균차 13.86

    하네스는 뷰 크기까지 1px씩 오락가락한다(600×486 ↔ 600×487, 11개 중 7개).
    공개 페이지엔 그런 게 없다. 원인 추정: 하네스가 표·본문·이미지가 없어 가벼운 탓에
    렌더러들이 서로의 완료를 기다리는 순서가 실행마다 달라진다. _settle()이 'SVG 수·크기가
    멎었다'를 보지만, 멎은 뒤 재배치가 한 번 더 일어나면 못 잡는다.

    좁혀 가며 실제로 고친 것(같은 문제의 다른 층):
      · 메타를 type="application/json"으로 썼다 → 실제로는 window.__ARCHIVE__ 대입.
        core.js가 아무것도 안 했는데 오류도 안 났다.
      · 히어로·요약을 뺐더니 총선 parliament-chart가 통째로 안 그려졌다. 앞 내용이
        빠지면 레이아웃이 달라지고 일부 렌더러가 거기 의존한다.
      셋 다 고쳤는데도 비결정성은 남았다.

    다시 붙을 때: 원인을 추측으로 좁히지 말고, 먼저 '무엇이 실행마다 달라지는지'를
    (DOM 크기 타임라인 등으로) 관측할 것. 나는 세 번 잘못 짚었다.
    """
    n = 0
    for m in metas:
        if m.get("kind") not in KIND_TO_SECTIONS:
            continue
        if only and m["id"] not in only:
            continue
        d = out / m["id"]
        d.mkdir(parents=True, exist_ok=True)
        (d / "index.html").write_text(render_only(m), encoding="utf-8")
        n += 1
    return n

def render(meta: dict, neighbors: dict | None = None) -> str:
    d = derive(meta)
    d["hero_status"] = hero_status(d)
    d["counting_title"] = counting_title(d)
    d["nec_url"] = NEC_RESULTS_URL.format(election_id_full=d["election_id_full"]) if d["election_id_full"] else "https://info.nec.go.kr"
    d["wiki_link"] = (
        f'\n      <a href="{d["wiki_url"]}" target="_blank" rel="noopener">출구조사 · 위키백과</a>'
        if d["wiki_url"] else ""
    )
    d["extra_scripts"] = '<script src="assets/parliament.js"></script>\n' if d["kind"] == "general_election" else ""
    d["nec_source_suffix"] = nec_source_suffix(meta)   # 푸터 NEC 링크 옆 ' · OpenAPI' 인라인(선거통계시스템과 한 줄)
    hero_html = KIND_TO_HERO[d["kind"]].format(**d)
    nbrs = neighbors or {}

    eid, kind = d["id"], d["kind"]
    tables = (nation_table(eid, kind) + region_table(eid, kind, d.get("n"))
              + office_summary(eid, kind, d.get("n")) + office_by_sido(eid, kind, d.get("n")))
    figures = map_figures(eid, d.get("name") or eid)

    def disclosure(label, content):
        if not content:
            return ""
        return (f'<details class="ar-records"><summary>{label}</summary>\n'
                f'{content}</details>\n')

    return (
        HEAD.format(**d, nav=render_nav(menu_for_path(f'archive/{eid}/index.html')))
        + render_tophead(nbrs, hero_html)
        + results_summary(eid, kind)
        + disclosure("후보별·지역별 득표 보기" if kind == "presidential" else "선거 결과표", tables)
        + disclosure("결과 지도 모아보기", figures)
        + KIND_TO_SECTIONS[d["kind"]].format(**d)
        + render_bottom_nav(nbrs, d)                # 이전 · [더 자세히] · 다음
        + FOOT.format(**d)
    )


# kind → 하단 '더 자세히' 센터 셀 (history.html type, 제목, 보조설명). byelection은 없음 → 센터 비움.
DETAIL_CELL = {
    "general_election": ("national_assembly", "지역구 단위 hex·지도", "시도별 요약보다 세밀 · 역대 회차 비교"),
    "local": ("local", "광역·기초·교육감 지도", "시도별 요약보다 세밀 · 역대 회차 비교"),
    "presidential": ("presidential", "시군구·동 단위 득표 지도", "시도별 요약보다 세밀 · 역대 회차 비교"),
}


def nav_cell(m: dict | None, side: str) -> str:
    """이전·다음 회차 셀 (상·하단 공통)."""
    label = "이전 회차" if side == "prev" else "다음 회차"
    if not m:
        none_txt = "이전 없음" if side == "prev" else "다음 없음"
        return f'<span class="ar-nav-cell ar-nav-{side} ar-nav-empty">{none_txt}</span>'
    date = m.get("date", "")
    name = m.get("name", "")
    page = m.get("archive", {}).get("page", "#")
    arrow = "←" if side == "prev" else "→"
    lbl = f'{arrow} {label}' if side == "prev" else f'{label} {arrow}'
    return (f'<a class="ar-nav-cell ar-nav-{side}" href="{page}">'
            f'<span class="ar-nav-label">{lbl}</span>'
            f'<span class="ar-nav-name">{name}</span>'
            f'<span class="ar-nav-date">{date}</span></a>')


def render_tophead(neighbors: dict, hero_html: str) -> str:
    """상단: 히어로(현재 회차 제목) 좌우에 이전·다음. 양옆 모두 없으면 히어로만."""
    prev_meta = neighbors.get("prev")
    next_meta = neighbors.get("next")
    if not prev_meta and not next_meta:
        return hero_html
    return (f'  <div class="ar-tophead">'
            f'{nav_cell(prev_meta, "prev")}{hero_html}{nav_cell(next_meta, "next")}'
            f'</div>\n')


def render_bottom_nav(neighbors: dict, current: dict) -> str:
    """하단: 이전 · [더 자세히(history 진입)] · 다음. 더 자세히 없으면(재보궐) 센터 비움."""
    prev_meta = neighbors.get("prev")
    next_meta = neighbors.get("next")
    d = DETAIL_CELL.get(current.get("kind"))
    center = ""
    if d:
        htype, name, sub = d
        variant = "&variant=315" if current.get("id") == "4th-pres-1960" else ""
        center = (f'<a class="ar-nav-cell ar-nav-detail" href="/history.html?type={htype}&n={current.get("n")}{variant}">'
                  f'<span class="ar-nav-label">더 자세히 ↘</span>'
                  f'<span class="ar-nav-name">{name}</span>'
                  f'<span class="ar-nav-detail-sub">{sub}</span></a>')
    if not prev_meta and not next_meta and not center:
        return ""
    cls = "ar-nav ar-nav-tl ar-nav-bottom" + ("" if center else " ar-nav-nodetail")
    return f'<nav class="{cls}">{nav_cell(prev_meta, "prev")}{center}{nav_cell(next_meta, "next")}</nav>\n'


def home_result(r: dict) -> str:
    """선거 당시 결과만 표시한다. 현재 의석은 별도 현황에서 제공한다."""
    if r.get("kind") == "presidential":
        for c in r.get("presCandidates") or []:
            if c.get("name") == r.get("winner") and c.get("pct") is not None:
                return f'{c["name"]} 당선 · 득표율 {c["pct"]}%'
    if r.get("kind") == "national_assembly" and r.get("partySeats"):
        party, seats = max(r["partySeats"], key=lambda x: x[1])
        return f'{party} {seats}석 · 전체 {sum(n for _, n in r["partySeats"])}석'
    if r.get("kind") == "local" and r.get("sidoWinners"):
        winners = list(r["sidoWinners"].values())
        parties = Counter(w.get("party") if isinstance(w, dict) else w for w in winners)
        party, count = parties.most_common(1)[0]
        if party and None not in parties:
            return f'광역단체장 {len(winners)}곳 중 {party} {count}곳'
    return ""


def render_ar_list(metas: list[dict], *, home=False) -> str:
    """index.html 회차 아카이브 목록 — 날짜 desc 정렬. 재보궐은 회차가 아니고(날짜 기반)
    결과지도도 없어 빈 썸네일이 됨 → 제외(전용 허브 /byelection/ 가 따로 있음)."""
    results = {}
    if home:
        timeline = json.loads((ROOT / "data/timeline.json").read_text())
        results = {(r["date"], r["kind"]): home_result(r) for r in timeline["rounds"]
                   if not r.get("upcoming")}
    rows = []
    for m in sorted(metas, key=lambda x: x["date"], reverse=True):
        if m.get("kind") == "byelection":
            continue
        ar = m["archive"]
        label = ar.get("list_label") or ("진행" if m.get("status") == "active" else "확정")
        # 결과지도 미니 썸네일 — 타입별 대표 뷰 우선순위(라벨은 캡처서 숨김 → 모양만으로 식별).
        #   지선=광역장 hex · 대선=시군구 격차명도 hex(result) · 총선=의석 반원(seats). 없으면 dorling 폴백.
        # 우선순위는 data/view_registry.json이 정본 — 목록 썸네일·og 카드·본문 그림이
        # 같은 뷰를 고르게 하려고 한자리에 뒀다. 여기 사본을 두면 셋이 어긋난다.
        thumb = '<span class="ar-list-thumb is-empty" aria-hidden="true"></span>'
        for v in (THUMB_PRIORITY.get(m.get("kind")) or PRIMARY_ORDER):
            if (ROOT / "og" / "maps" / m["id"] / f"{v}.png").exists():
                thumb = (f'<img class="ar-list-thumb" src="/og/maps/{m["id"]}/{v}.png" '
                         f'alt="" loading="lazy" decoding="async">')
                break
        if home:
            kind = "national_assembly" if m["kind"] == "general_election" else m["kind"]
            result = results.get((m["date"], kind), "") if label == "확정" else ""
            rows.append(
                f'      <a class="ar-list-row" href="{ar["page"]}">{thumb}'
                f'<span class="home-record"><strong>{escape(m["name"])}</strong>'
                f'<span>{escape(result or label)}</span></span>'
                f'<span class="home-date">{m["date"]} · {escape(label)}</span></a>'
            )
            continue
        rows.append(
            f'      <a class="ar-list-row" href="{ar["page"]}">{thumb}'
            f'<span>{m["date"]}</span><span>{m["name"]}</span>'
            f'<span class="ar-list-tag">{label}</span></a>'
        )
    return "\n".join(rows)


def sync_recent_html(metas: list[dict], check: bool) -> bool:
    """홈의 '최근 선거' 몇 개만 갱신. 전체 목록은 /elections.html 허브가 갖는다.

    홈에서 53행을 걷어내되 정적으로 박아 두면 다음 선거 때 낡는다. 마커로 생성한다.
    """
    fp = ROOT / "index.html"
    html = fp.read_text(encoding="utf-8")
    si, ei = html.find(AR_RECENT_START), html.find(AR_RECENT_END)
    if si < 0 or ei < 0:
        return False
    start_end = html.find("\n", si) + 1
    # render_ar_list가 내부에서 정렬·재보궐 제외를 하므로, 자르기 전에 같은 기준을 적용해야
    # 최근 N개가 실제로 N개가 된다(정렬 전에 자르면 재보궐이 섞여 줄어든다).
    recent = [m for m in sorted(metas, key=lambda x: x["date"], reverse=True)
              if m.get("kind") != "byelection"][:AR_RECENT_N]
    new_html = html[:start_end] + render_ar_list(recent, home=True) + "\n      " + html[ei:]
    if new_html == html:
        return False
    if not check:
        fp.write_text(new_html, encoding="utf-8")
    return True


def sync_byelection_hub(metas: list[dict], check: bool) -> bool:
    """/byelection/ 허브가 재보궐 회차를 **정적으로** 열거하게 한다.

    막는 사고: 회차가 목록 어디에도 없는 것. 2026 재보궐(2026-06-03, 국회의원 14곳,
    결과 확정)이 그랬다 — elections.html은 재보궐을 일부러 빼고(전용 허브가 있으니),
    허브는 손관리 캘린더(data/byelection_calendar.json)를 JS로 그리는데 그 파일에
    2026이 없었다. 그래서 결과가 있는 선거가 사이트 어느 목록에도 없었다.

    정본은 archive 페이지가 실재하는 회차다 — 캘린더가 아니라. 캘린더는 1991년까지
    거슬러 가지만 결과가 없는 회차도 담고 있어 '목록'과 '있는 것'이 다르다.
    """
    src = ROOT / "byelection" / "index.html"
    if not src.exists():
        return False
    html = src.read_text(encoding="utf-8")
    si, ei = html.find(BX_LIST_START), html.find(BX_LIST_END)
    if si < 0 or ei < 0:
        print("  ! byelection/index.html에 BX_LIST 마커 없음 — 스킵", file=sys.stderr)
        return False
    rows = sorted((m for m in metas if m.get("kind") == "byelection"
                   and (m.get("archive") or {}).get("page")),
                  key=lambda m: m["date"], reverse=True)
    items = "".join(
        f'<li><a href="{(m["archive"] or {})["page"]}">{_esc(m["name"])}</a> '
        f'<span>{m["date"]}</span></li>' for m in rows)
    block = f'    <ul class="bx-list-fallback">{items}</ul>\n    '
    start_end = html.find("\n", html.find("-->", si)) + 1
    new_html = html[:start_end] + block + html[ei:]
    if new_html == html:
        return False
    if not check:
        src.write_text(new_html, encoding="utf-8")
    return True


def sync_index_html(metas: list[dict], check: bool, target: Path = None) -> bool:
    """AR_LIST 마커 사이 회차 목록 갱신. 변경 여부 반환.

    홈과 '모든 선거' 허브가 같은 목록을 쓴다. 홈에서 목록을 걷어내도 허브가 77개 archive를
    직접 링크하므로 크롤 경로(홈 → 허브 → archive)가 1-hop + 1-hop으로 유지된다.
    """
    INDEX_HTML = target or (ROOT / "index.html")
    html = INDEX_HTML.read_text(encoding="utf-8")
    si = html.find(AR_LIST_START)
    ei = html.find(AR_LIST_END)
    if si < 0 or ei < 0:
        print(f"  ! {INDEX_HTML.name}에 AR_LIST 마커 없음 — 스킵", file=sys.stderr)
        return False
    # marker 줄 끝까지 포함
    start_end = html.find("\n", si) + 1
    new_block = render_ar_list(metas) + "\n      "
    new_html = html[:start_end] + new_block + html[ei:]
    if new_html == html:
        return False
    if not check:
        INDEX_HTML.write_text(new_html, encoding="utf-8")
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--id", help="특정 회차 1건만 (index.html 은 갱신 안 됨)")
    ap.add_argument("--check", action="store_true", help="diff만 출력, 파일 안 씀")
    args = ap.parse_args()

    index = json.loads((ELECTIONS_DIR / "index.json").read_text(encoding="utf-8"))
    all_ids = list(index.get("active", [])) + list(index.get("archive", []))
    if args.id:
        if args.id not in all_ids:
            print(f"ERR: {args.id} index.json 에 없음", file=sys.stderr)
            sys.exit(1)
        all_ids = [args.id]

    # 모든 meta 먼저 로드 (kind별 neighbor 계산 위해)
    all_metas = []
    for eid in (list(index.get("active", [])) + list(index.get("archive", []))):
        mp = ELECTIONS_DIR / f"{eid}.json"
        if mp.exists():
            m = json.loads(mp.read_text(encoding="utf-8"))
            if m.get("archive") and m.get("kind") in KIND_TO_HERO:
                all_metas.append(m)
    # kind별 chronological list
    from collections import defaultdict
    by_kind: dict = defaultdict(list)
    for m in all_metas:
        by_kind[m["kind"]].append(m)
    for k in by_kind:
        by_kind[k].sort(key=lambda x: x.get("date", ""))
    neighbors_of = {}
    for kind, lst in by_kind.items():
        for i, m in enumerate(lst):
            neighbors_of[m["id"]] = {
                "prev": lst[i - 1] if i > 0 else None,
                "next": lst[i + 1] if i < len(lst) - 1 else None,
            }

    # 선거 고르기 디렉터리 인덱스 (대시보드 ElectionTimeline) — 아카이브 있는 대선/총선/지선 전 회차.
    # 단일 출처: 여기서 만든 슬러그(=아카이브 id)는 그대로 archive 링크라 404 없음. 재보궐 제외.
    # party = 역대 정당 지형 요약(노드 색): 대선=당선 정당, 총선=지역구 1당, 지선=광역단체장 다수당.
    if not args.id:
        from collections import Counter as _Counter
        HT = {"presidential": "presidential", "general_election": "national_assembly", "local": "local"}
        _agg = json.loads((ROOT / "data" / "elections.json").read_text(encoding="utf-8"))
        _pres_wp = {e.get("n"): e.get("winner_party") for e in _agg.get("presidential", {}).get("elections", [])}

        def _dominant_party(m):
            kind = m.get("kind")
            if kind == "presidential":
                # 아카이브가 보여주는 archive.results_path의 전국 1위 정당으로(n-keyed elections.json은
                # 4대처럼 같은 n에 2건(3·15 자유당·8월 간선 민주당)이면 충돌). 없으면 fallback.
                rp = (m.get("archive") or {}).get("results_path")
                if rp and (ROOT / rp).exists():
                    try:
                        races = json.loads((ROOT / rp).read_text(encoding="utf-8")).get("races", [])
                        nat = [r for r in races if r.get("scope") == "nation"]
                        cs = sorted((nat[0].get("candidates") if nat else []) or [],
                                    key=lambda x: -(x.get("votes") or 0))
                        if cs and cs[0].get("party"):
                            return cs[0]["party"]
                    except Exception:
                        pass
                return _pres_wp.get(m.get("n"))
            rp = (m.get("archive") or {}).get("results_path")
            if not rp or not (ROOT / rp).exists():
                return None
            try:
                races = json.loads((ROOT / rp).read_text(encoding="utf-8")).get("races", [])
            except Exception:
                return None
            c = _Counter()
            if kind == "general_election":      # 지역구(tc=2) 당선자 1당
                for r in races:
                    if str(r.get("sg_typecode")) == "2" and r.get("scope") == "district":
                        w = [x for x in (r.get("candidates") or []) if x.get("won")]
                        if w and w[0].get("party"):
                            c[w[0]["party"]] += 1
            elif kind == "local":               # 광역단체장(tc=3) 다수당
                for r in races:
                    if str(r.get("sg_typecode")) == "3" and r.get("scope") == "sido":
                        cs = sorted(r.get("candidates") or [], key=lambda x: -(x.get("votes") or 0))
                        if cs and cs[0].get("party"):
                            c[cs[0]["party"]] += 1
            return c.most_common(1)[0][0] if c else None

        dir_list = sorted(
            ({"slug": m["id"], "name": m["name"], "date": m["date"], "n": m["n"],
              "type": HT[m["kind"]], "party": _dominant_party(m)}
             for m in all_metas if m.get("kind") in HT and m.get("date") and m.get("n") is not None),
            key=lambda x: x["date"])
        (ROOT / "data" / "archive_index.json").write_text(
            json.dumps(dir_list, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    n_changed = 0
    n_unchanged = 0
    n_skipped = 0
    archive_metas = []  # index.html 목록용
    for eid in all_ids:
        meta_path = ELECTIONS_DIR / f"{eid}.json"
        if not meta_path.exists():
            continue
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        ar = meta.get("archive")
        if not ar or not ar.get("page"):
            n_skipped += 1
            continue
        if meta.get("kind") not in KIND_TO_HERO:
            print(f"  ! {eid}: kind={meta.get('kind')} — 템플릿 없음, 스킵", file=sys.stderr)
            n_skipped += 1
            continue
        archive_metas.append(meta)
        html = render(meta, neighbors_of.get(meta["id"]))
        out = ARCHIVE_DIR / eid / "index.html"
        out.parent.mkdir(parents=True, exist_ok=True)
        current = out.read_text(encoding="utf-8") if out.exists() else ""
        if current == html:
            n_unchanged += 1
            continue
        if args.check:
            print(f"~ {eid} 변경 예정")
            n_changed += 1
            continue
        out.write_text(html, encoding="utf-8")
        print(f"OK {eid}")
        n_changed += 1
    # index.html 회차 목록 — --id 옵션이 아닐 때만 (부분 메타로 list 잘리면 안 됨)
    if not args.id and archive_metas:
        # 검색에는 정기선거뿐 아니라 별도 결과 페이지가 있는 재보궐도 포함한다.
        if not args.check:
            catalog = [
                {"slug": m["id"], "name": m["name"], "date": m["date"], "n": m.get("n"),
                 "type": HT.get(m["kind"], m["kind"])}
                for m in archive_metas if (ARCHIVE_DIR / m["id"] / "index.html").is_file()
            ]
            (ROOT / "data" / "search_elections.json").write_text(
                json.dumps(catalog, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        # '모든 선거' 허브도 같은 목록을 쓴다 — 홈에서 목록을 줄여도 크롤 경로가 유지된다.
        sync_index_html(archive_metas, args.check, ROOT / 'elections.html')
        if sync_recent_html(archive_metas, args.check):
            print(("~" if args.check else "OK") + " index.html (최근 선거)")
        if sync_index_html(archive_metas, args.check):
            print(("~" if args.check else "OK") + " index.html (회차 아카이브 목록)")
        # 재보궐은 elections.html 목록에서 일부러 빼므로(전용 허브가 있다) 허브가
        # 열거하지 않으면 어느 목록에도 없게 된다 — 2026 재보궐이 그랬다.
        if sync_byelection_hub(all_metas, args.check):
            print(("~" if args.check else "OK") + " byelection/ (회차 목록)")

    print(f"\n변경 {n_changed} · 동일 {n_unchanged} · 스킵 {n_skipped}")


if __name__ == "__main__":
    main()
