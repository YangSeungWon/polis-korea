# 상시 tracker 파이프라인 (국정평가·정당지지·차기주자)

선거와 무관하게 **연속**으로 차오르는 여론 추이 — 대통령 국정평가, 정당지지도,
차기주자 선호 — 의 수집·추출·갱신 구조. 선거 사이클 빌드(`docs/cycle-workflow.md`)와
별개로 도는 **주간 파이프라인**이다.

## 1. 데이터 소스 — NESDC VT012 "기타"

NESDC(여심위 선거여론조사심의위)는 폴을 `pollGubuncd`로 분류한다. 선거별 코드
(VT025=22대총선, VT027=21대대선 …) 외에 **VT012 = "기타"** 가 선거에 묶이지 않는
**전국 정기조사**(갤럽·리얼미터·NBS·한국리서치 등의 주/월 단위 정례조사)를 담는다.

- 약 2,600건(2015~현재), 매주 수십 건씩 누적 → tracker의 **상시 소스**.
- 메타 CSV: `data/raw/nesdc_etc_polls.csv` (gitignore, 2,600여 행).
- 스크랩: `scripts/fetch/scrape_nesdc.py --gubun VT012 --csv data/raw/nesdc_etc_polls.csv`
  (증분 — `load_existing_ids`로 CSV에 없는 nttId만 신규 다운로드).

> 코드 맵은 메모리 `nesdc_gubun_codes` / `scrape_nesdc --gubun` 참고.

### 1-1. 리얼미터 국정평가 보완 — realmeter.net 자체발표

**리얼미터는 국정수행평가를 NESDC에 등록하지 않는다.** NESDC엔 같은 조사의
**정당지지도만** 올리고(선거 관련), 국정수행평가는 자체 사이트·언론으로만 발표한다
(국정평가는 선거여론조사가 아니라 NESDC 등록 의무 없음). 그래서 NESDC-only 경로엔
리얼미터 국정평가가 **2023년 이후 안 들어온다** — `extract_approval_realmeter.py`(NESDC)는
정상이지만 PDF에 국정수행 표 자체가 없다.

→ **유일한 non-NESDC 소스.** `realmeter.net/category/pdf/`의 '보도용' 주간통계표 PDF에는
국정수행 표가 들어있어, 이걸 별도로 긁어 보완한다.

- `scripts/fetch/fetch_realmeter_self.py` — 목록(`/category/pdf/page/N`)에서 주간통계표
  PDF·주차·조사기간을 긁어 `data/raw/realmeter_self/`(+`index.json`)에 다운(http+self-signed,
  증분). 글 title 속성에서 기간 파싱. '등록본'(정당지지 전용)은 국정수행 페이지 없어 자동 skip.
- `extract_approval_realmeter.py --source self` — 그 PDF에서 국정수행 추출 → 같은
  `approval_realmeter.json`에 **주(period_end) 단위 self 우선**으로 병합(`src:"self"` 태그,
  idempotent). NESDC분(할당제·보궐에 끼인 비정기)은 충돌 없으면 보존.
- 출처 표기: "리얼미터/에너지경제신문(자체발표)". freshness audit(아래 §)가 끊김 감시.
- **⚠️ realmeter.net이 GitHub Actions 러너 IP를 차단**(NESDC IP차단과 동일 — 메모리 `cicd_polls_gotchas`).
  CI의 `fetch_realmeter_self`는 항상 **"총 0건"** → 리얼미터 국정평가는 **CI로 안 차오름**. 그래서
  `approval_realmeter.json`이 조용히 동결됨(2026-04→06 발견 사례: 11주 stale). **로컬에서 주기적**으로
  `fetch_realmeter_self.py --max-pages 5` + `extract_approval_realmeter.py --source self` + commit 해야
  최신 유지. CI 단계는 차단 풀리면 자동 재개되도록 남겨둠. (다른 추출기는 IP차단 무관 — NESDC가
  아니라 커밋된 CSV/PDF 기반이라 정상.)

## 2. 추출기 6종

PDF를 **직접** 읽어(fitz/pdfplumber) 표를 파싱한다. `parse_pdf.py`(라우틴 파서)의
출력이 아니라 원본 PDF에서 바로 뽑는다. 모두 `extract_approval.load_meta()`(per-gubun
CSV)에 의존.

| 스크립트 | 출력 | 대상 | 비고 |
|---|---|---|---|
| `extract_approval_gallup.py` | `approval_gallup.json` | 갤럽 국정평가 | 월별 통합표 달 매칭 |
| `extract_approval_realmeter.py` | `approval_realmeter.json` | 리얼미터 | ASCII 괘선표 '전체' 행 |
| `extract_approval_nbs.py` | `approval_nbs.json` | NBS(전국지표) | 윤석열기 커버 핵심 |
| `extract_approval_hrc.py` | `approval_hrc.json` | 한국리서치 | |
| `extract_approval_general.py` | `approval_general.json` | 나머지 전 기관 | consensus 컷(4기관 월평균 ±20%p 초과 drop) |
| `extract_party_support.py` | `aggregated_etc.json` | 정당지지(VT012) | `{polls:[...]}` 구조 |

- **subject(어느 대통령 평가인가)** = 조사일 기준 현직(`extract_approval.president_on`,
  `PRESIDENT_TERMS`). 직무정지(탄핵소추~파면/기각) 기간 제외. 현재 테이블은
  **이재명 2025-06-04 ~ 2030-12-31** 까지 커버.
- 출력 구조: approval은 `{"_meta":{...}, "records":[...]}`, 정당지지는 `{"polls":[...]}`.
- 차기주자: `aggregated_etc.json` + tracker.js의 다자대결 필터(≥4명, 합 70~106,
  max<55, 양자/적합도 제외)로 프런트에서 산출.

#### 국정평가 합계 검증

NBS와 리얼미터는 세부 응답을 반올림한 뒤 더하면 공표 합계와 달라질 수 있다.
`scripts/parse/approval_totals.py`는 전체 행에서 긍정·부정 합계를 읽고 세부 응답과
한 표시 단위 이내에서 일치하는지 확인한다. 리얼미터는 모름이 합계 앞뒤에 모두 올 수 있다.
집계 열이 없는 표에만 세부 응답 합을 사용한다.

2026-12-24에 NBS 169건 중 73건과 리얼미터 542건 중 216건을 원표 합계로 정정했다.
`tests/golden/approval_*.csv`에는 등록 번호 또는 자체발표 ID, PDF 쪽수(첫 쪽은 1),
공표 합계와 전체 행 비율을 실었다. 원문 링크는 해당 ID의 공개 JSON에 있다.
`python tests/test_approval_totals.py`가 이 표를 파서와 공개 JSON 양쪽에 대조한다.
증분 수집은 기존 ID를 건너뛰므로 과거 수치를 고칠 때는 정정 대상만 따로 대조한다.

9회 지선 미처리 92건의 [첨부파일 검토 목록](pending-2026-12-24.csv)은 2026-12-24 기준이다.
86건은 파일명 필터에 걸렸으며 이 중 17건은 기후 인식조사다. 나머지 6건은 결과 PDF를
보유하고 있다. 첨부파일 이름만으로 후보 지지 문항 유무를 확정할 수 없어 원자료 검토 전까지
이 목록의 조사 수치는 집계에서 제외한다.

### 2-1. 정당지지 성·연령별 (별도 — 로컬 빌드)

트래커 ②-b 섹션 '정당 지지도 — 성·연령별'은 위 주간 CI와 **별개**다. 정당지지 cross-tab을
응답자 성별·연령으로 나눈 연속 추이(이대남·이대녀 등).

- 추출 `scripts/parse/extract_party_demographics.py` — 위치기반(x좌표) PDF 파서. 정당명이
  길어 헤더가 여러 줄로 쌓이는 걸 컬럼 x중심으로 복원. 안전가드(pct수 정합·합계≈100)로
  오데이터 0. 전 정당지지 폴 스캔 → `data/raw/parsed/party_demographics.json`(gitignore).
- 빌드 `scripts/build/build_party_demographics_trend.py` — 전 aggregated union으로 날짜·기관
  조인(**전국만**) + registry 검증 → `data/polls/party_demographics_trend.json`(served).
- **⚠️ 트래커 연속 viz는 제거됨**(②-b/c/d·③-b, 커밋 cfc49b778). demographic 크로스탭은
  선거 직전에만 몰려 공표·하위표본 작음(±7%p)·house-effect 큰 단일 기관이 희박 구간 좌우 →
  *연속 추이*가 이상치·공백에 휘둘려 오해. 추출은 정확하나 트래커엔 부적합. **재시도 금지**.
- 차기주자 버전: `extract_cand_demographics.py`(큐레이트 후보명단)+`build_cand_demographics_trend.py`.
  위치기반 파서를 party_of·known으로 일반화해 정당/후보 공유. _iter는 다자(≥4) 사전필터.
- **유효한 demographic은 다른 곳**: archive `render-demographics.js`(출구조사 대표본 — 성별격차
  덤벨·직전 swing), 폴페이지 `render-poll-demographics.js`(캠페인 내 조밀). 추출/빌드 스크립트는
  보존(재사용 가능). 메모리 `party_demographics_pipeline`.

### house effect (기관 lean)

각 기관 측정치 − 커널 평활 추세 의 평균 잔차(538/Economist 방식). 공유 모듈
`assets/poll-stats.js`(`PollStats.kernelSmooth/houseEffects`)에 있고 tracker 페이지에서
lean 표 + 보정 토글로 노출. **데이터 품질 탐지기**도 겸한다(큰 lean = 오독 의심).

## 3. `--incremental` — CI의 핵심 전제

**CI엔 과거 선거 PDF가 없다.** raw-bundle Release엔 9회 지선 + VT012 일부만 있고,
22대총선·21대대선 등 과거 코퍼스는 **로컬에만** 존재. 따라서 CI에서 full 재추출하면
과거 데이터가 **소실**된다.

`--incremental` 플래그가 이를 막는다:

```python
prev, done = [], set()
if args.incremental and OUT.exists():
    prev = json.loads(OUT.read_text()).get("records", [])   # 정당지지는 "polls"
    done = {r["ntt_id"] for r in prev}
# 루프: if nid in done: continue        ← 이미 추출된 건 skip
records = prev + records                  # 신규만 병합
records.sort(...)
```

→ **커밋된 JSON(전체 history)을 보존하고 새 VT012 폴만 추가.** 6종 모두 지원.
검증: `extract_approval_gallup.py --incremental --dry-run` → "266건 (신규 0)".

## 4. 워크플로 — `.github/workflows/tracker-refresh.yml`

```
일요일 KST 06:47 (또는 workflow_dispatch 수동) →
  scrape_nesdc --gubun VT012           # 커밋된 CSV 기준 증분 — 신규 폴만
  refresh_pending_pdfs                  # 늦게 첨부된 결과표 회수(아래 주의)
  extract_approval_{gallup,realmeter,nbs,hrc,general} --incremental
  extract_party_support --incremental
  → nesdc_etc_polls.csv + approval_*.json·aggregated_etc.json 변경 시 commit·push
```

- `concurrency: data-pipeline` — daily-refresh와 같은 그룹(raw 동시접근 방지·큐잉).
- `timeout-minutes: 60` — 증분이라 수 분이면 끝남(아래 cold-start 교훈 참고).
- 캐시 `data/raw/pdf`, key `tracker-pdf-<run_id>`, restore-keys `tracker-pdf-`(daily와
  분리 — 거대한 daily 캐시를 안 끌어옴). 신규 PDF 재다운로드만 회피하는 보조 역할.

### cold-start 교훈 — 왜 CSV를 커밋하는가

첫 설계는 cache miss 시 Release(`raw-bundle-v1`)에서 PDF를 복원했는데, Release엔
**9회 PDF만 있고 VT012가 없어** cold run이 VT012 2,600여 건을 0부터 재다운로드하다
**5h 타임아웃 초과로 실패**했다(2026-06 첫 시험). 근본 해법:

- **`data/raw/nesdc_etc_polls.csv`를 git에 커밋**(`.gitignore` 예외) → `scrape_nesdc`의
  `load_existing_ids`가 항상 동작 → cache miss여도 **신규 폴만** 스크랩.
- 추출기는 `--incremental` + 커밋 JSON의 `done` → **신규 PDF만** 파싱.
- 게다가 CI엔 etc CSV만 존재 → `load_meta()`가 etc ntts만 반환 → 추출 대상이 VT012로
  자연 한정(9회 base PDF 무시).

→ Release 복원/체크포인트 불필요. cold run도 "신규만" → 수 분.

추가로 `scrape_nesdc --stop-after-known-pages 3`: 목록은 최신순이라 신규는 앞쪽에
몰림 → 마지막 신규 이후 3p 연속 기존이면 **조기 종료**. 이게 없으면 신규 0건이어도
매주 전체 ~260p를 페이징(~20분). 적용 후 scrape는 ~40초. (daily는 기본 0=전체 순회.)
`refresh_pending_pdfs --csv …etc.csv --max-days 14`: 목록 먼저·PDF 나중 첨부 패턴 회수
(9회 전용이던 걸 `--csv` 인자화). 검증된 1회 run: 총 ~1분 42초(scrape 42s·pending 36s·
extract 2s).

> **NESDC 늦은 PDF 첨부**: 폴 목록(메타)은 먼저 등록되고 결과표 PDF는 며칠 뒤
> 붙는 경우가 많다(주간집계 등). 그래서 `scrape` 직후엔 PDF가 없어 추출 0건일 수
> 있고, `refresh_pending_pdfs`(최근 30일 pending 재시도)가 다음 run에서 회수한다.
> → 한 번에 안 잡혀도 **다음 주 run이 자동 보충**. 데이터 손실 아님.

### 왜 daily가 아니라 주간·별도인가

VT012는 주간 cadence면 충분하고, 추출기가 무거워(full ~75분) daily 60분 타임아웃을
넘긴다. 그래서 분리.

## 5. 저장 계층 — 무엇이 쌓이고 무엇이 안 쌓이나

| 계층 | 누적? | 손실 위험 | 역할 |
|---|---|---|---|
| **커밋된 JSON** (`data/polls/approval_*·aggregated_etc`) | ✓ git | 없음 | **진짜 자산** — tracker source of truth |
| **커밋된 CSV** (`data/raw/nesdc_etc_polls.csv`) | ✓ git | 없음 | VT012 목록 — scrape 증분의 기준 |
| **Actions 캐시** (`tracker-pdf-`) | △ 임시 | evict돼도 신규만 재다운로드 | 신규 PDF 재다운 회피(보조) |
| **로컬 raw** (`data/raw/*`) | ✓ 전체 ~6.8GB | 없음(gitignore) | 과거 코퍼스·full 재추출용 |

로컬 ↔ CI 동기화는 **커밋된 CSV + JSON**. (Release `raw-bundle-v1`은 daily 전용 —
tracker는 안 씀.)

## 6. 1년 CI-only 정상상태 (로컬 미개입 가정)

### ✅ 건강
- 커밋 JSON이 매주 증분 누적 → 1년이면 수백~천 건↑. `done` skip이라 **손실·중복 0**.
- 커밋 CSV 덕에 cache miss여도 scrape는 항상 증분 → **cold run도 수 분**(매주 안정).
- 대통령 subject는 이재명 2030까지 하드코딩 → 1년 내 경계 문제 없음.

### ❌ CI가 못 하는 것 (진짜 한계)
- **CI는 ADD만, 과거 FIX 불가.** 파서 버그를 고쳐 과거를 다시 뽑으려면 전체 PDF
  코퍼스가 필요한데 그건 로컬에만 있음. 1년간 로컬 미개입이면 과거 데이터 품질은
  **"마지막 로컬 추출 시점"에 동결**.
- 새 인물/신당 등장 시 `scripts/poll_terms.py`(PARTY_NAMES)·`PRESIDENT_TERMS` 갱신은
  **수동**. 안 하면 라벨 누락.

> 한 줄: **데이터 양·신선도는 자동으로 잘 자라고 잃지 않는다(cold run도 증분이라 가벼움).
> 다만 품질 개선의 소급 적용은 로컬 없이는 불가능.**

## 7. 유지보수 권장

- **분기 1회 로컬 full 재추출** → 누적된 파서 개선을 과거에 소급, 품질 재동기화:
  ```bash
  python scripts/fetch/scrape_nesdc.py --gubun VT012 --csv data/raw/nesdc_etc_polls.csv
  for s in gallup realmeter nbs hrc general; do python scripts/parse/extract_approval_$s.py; done   # incremental 없이 전수
  python scripts/parse/extract_party_support.py
  ```
- **새 대통령 취임 시** `PRESIDENT_TERMS`에 임기 추가(현재 ~2030 커버).
- **신당 출현 시** `poll_terms.py` PARTY_NAMES 갱신.
- 첫 배포 후 Actions 탭 → tracker-refresh → **Run workflow**로 수동 1회 검증 권장.

## 관련 문서·메모리

- `docs/cycle-workflow.md` — 선거 사이클 빌드(별개 daily 파이프라인).
- `docs/raw-data.md` — `data/raw/` 카탈로그·재다운로드.
- 메모리: `polls_pipeline`, `nesdc_gubun_codes`, `parsed_cache_caveat`(재파싱은
  `parse_pdf.py` hybrid로, `parse_pdf_v2` 단독 금지).
