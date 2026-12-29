"""홈의 '무엇을 볼 수 있나' 블록 생성 — index.html의 CAPS_START/END 사이를 갱신.

홈이 선거 결과 중심이라 여론·인물·정당·공약·근현대사가 nav에만 있었다. 스크롤을 내리면
사이트가 무엇을 줄 수 있는지 순서대로 드러나게 한다.

각 행은 '그 화면에서 무엇을 알 수 있는지' 한 문장이다. 행마다 붙이던 개수는 뺐다
(build() 참고). counts()로 공약 자료 유무를 확인한다.

사용: python3 scripts/build/build_home_capabilities.py
"""
from __future__ import annotations
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
INDEX = ROOT / "index.html"
START = "<!-- CAPS_START"
END = "<!-- CAPS_END -->"


def counts() -> dict:
    c: dict[str, int] = {}
    c["person"] = len(list((ROOT / "person").glob("*/index.html")))
    c["party"] = len(list((ROOT / "party").glob("*/index.html")))
    c["archive"] = len(list((ROOT / "archive").glob("*/index.html")))

    ids = set()
    for fp in (ROOT / "data/polls").glob("aggregated*.json"):
        if "scancache" in fp.name:
            continue
        try:
            d = json.loads(fp.read_text(encoding="utf-8"))
        except Exception:
            continue
        polls = d.get("polls") if isinstance(d, dict) else d
        if isinstance(polls, list):
            ids.update(str(p["ntt_id"]) for p in polls if p.get("ntt_id"))
    c["poll"] = len(ids)

    try:
        pl = json.loads((ROOT / "data/pledges/realm-summary.json").read_text(encoding="utf-8"))
        c["pledge"] = sum(v.get("n_pledges", 0) for v in pl.values())
        c["pledge_rounds"] = len(pl)
    except Exception:
        c["pledge"] = c["pledge_rounds"] = 0
    try:
        idx = json.loads((ROOT / "assets/pledges-index.json").read_text(encoding="utf-8"))
        c["pledge_people"] = len(idx)
    except Exception:
        c["pledge_people"] = 0
    try:
        h = json.loads((ROOT / "data/history_events.json").read_text(encoding="utf-8"))
        c["event"] = len(h.get("events") or [])
        # 시대 구분(임시정부·미군정·군정 포함 9개) 전부가 공화국은 아니다 — 이름이
        # '공화국'인 것만 센다(제1~6공화국).
        c["republic"] = sum(1 for r in (h.get("republics") or []) if "공화국" in (r.get("name") or ""))
    except Exception:
        c["event"] = c["republic"] = 0
    try:
        el = json.loads((ROOT / "data/elections.json").read_text(encoding="utf-8"))
        c["election"] = sum(len(el[k]["elections"])
                            for k in ("presidential", "national_assembly", "local"))
    except Exception:
        c["election"] = 0
    return c



def build(c: dict) -> str:
    """홈 검색과 최근 선거에 없는 주제별 목적지만 한 줄씩 보여준다."""
    topics = [
        ("/tracker.html", "지지율 추이", "국정 평가와 정당 지지도"),
        ("/polls.html", "여론조사", "조사와 개표 결과 비교"),
        ("/person/", "인물", "출마 이력과 선거공약" if c["pledge"] else "후보별 출마 이력"),
        ("/parties.html", "정당", "창당과 합당, 당명 변경"),
        ("/chronology.html", "역사 연표", "주요 사건과 역대 선거"),
    ]
    out = [START + " — scripts/build/build_home_capabilities.py 자동 갱신. 손수정 X. -->",
           '  <section class="dash-section cap-sec">',
           '    <h2 class="dash-section-title">주제별 찾기</h2>',
           '    <div class="cap-group">']
    for href, title, sub in topics:
        out.append(f'      <a class="cap-row" href="{href}">'
                   f'<span class="cap-name">{title}</span>'
                   f'<span class="cap-desc">{sub}</span></a>')
    out.extend(['    </div>', '  </section>'])
    # 데이터 제품에서 freshness는 장식이 아니다 — '지난 선거를 진행이라 하네'를 한 번
    # 겪으면 나머지 숫자도 의심받는다. 무엇이 언제 갱신됐는지 화면에 남긴다.
    fresh = data_freshness()
    if fresh:
        out.append(f'  <p class="cap-fresh">자료 갱신 <time datetime="{fresh}">'
                   f'{fresh}</time></p>')
    out.append("  " + END)
    return "\n".join(out)


def data_freshness() -> str:
    """화면이 실제로 쓰는 데이터의 최신 갱신일. **빌드 시각이 아니다** — 빌드는 매일
    돌아도 데이터가 안 바뀔 수 있고, 사용자가 알고 싶은 건 자료 쪽이다."""
    # 파일 **내용**의 타임스탬프만 쓴다. mtime이나 빌드 시각을 쓰면 같은 커밋에서
    # 두 번 돌릴 때 값이 달라져 생성기 멱등성 검사가 매번 깨진다.
    #
    # 결과 파일은 크다 — 통째로 파싱하지 않고 앞부분에서 `_meta`만 훑는다.
    newest = ""
    heads = [ROOT / "data/polls/aggregated.json", ROOT / "data/timeline.json"]
    heads += sorted((ROOT / "data/results").glob("*.json"))
    # 의원 명부(_meta.fetched)도 화면(홈 국회 카드)이 쓰는 자료다.
    heads.append(ROOT / "data/assembly/current.json")
    pat = re.compile(r'"(?:fetched_at|fetched|generated_at|updated|_updated)"\s*:\s*"(\d{4}-\d{2}-\d{2})')
    for f in heads:
        try:
            with f.open(encoding="utf-8") as fh:
                head = fh.read(4096)
        except OSError:
            continue
        for m in pat.finditer(head):
            newest = max(newest, m.group(1))
    # 지지율 추이는 _meta에 날짜가 없다 — 실린 조사의 마지막 날을 본다.
    for f in sorted((ROOT / "data/polls").glob("approval_*.json")):
        if "scancache" in f.name:
            continue
        try:
            recs = json.loads(f.read_text(encoding="utf-8")).get("records") or []
        except Exception:                                            # noqa: BLE001
            continue
        for r in recs:
            d = (r.get("period_end") or "")[:10]
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", d):
                newest = max(newest, d)
    return newest


def main():
    if not INDEX.exists():
        print("ERR: index.html 없음", file=sys.stderr)
        sys.exit(1)
    html = INDEX.read_text(encoding="utf-8")
    if START not in html:
        print("ERR: index.html에 CAPS_START 마커가 없다", file=sys.stderr)
        sys.exit(1)
    c = counts()
    block = build(c)
    new = re.sub(re.escape(START) + r"[\s\S]*?" + re.escape(END), block, html, count=1)
    if new != html:
        INDEX.write_text(new, encoding="utf-8")
        print("→ index.html 능력 블록 갱신", file=sys.stderr)
    else:
        print("→ 변경 없음", file=sys.stderr)
    print("   " + " · ".join(f"{k} {v:,}" for k, v in c.items()), file=sys.stderr)


if __name__ == "__main__":
    main()
