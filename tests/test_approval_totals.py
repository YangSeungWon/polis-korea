"""원문 전체 행, 파서의 합계 선택, 공개 JSON을 함께 검사한다."""
import csv
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts/parse'))
from approval_totals import approval_totals


class ApprovalTests(unittest.TestCase):
    def test_original_tables(self):
        for agency, count in [('nbs', 169), ('realmeter', 542)]:
            data = json.loads((ROOT / f'data/polls/approval_{agency}.json').read_text())
            records = {r['ntt_id']: r for r in data['records']}
            self.assertEqual(len(records), len(data['records']))
            with (ROOT / f'tests/golden/approval_{agency}.csv').open() as f:
                rows = list(csv.DictReader(f))
            self.assertEqual(len({r['ntt_id'] for r in rows}), count)
            for r in rows:
                with self.subTest(agency=agency, ntt_id=r['ntt_id'], page=r['page']):
                    raw = [float(s) for s in r['raw_percentages'].split()]
                    expected = {key: float(r[key]) for key in ('positive', 'negative')}
                    self.assertEqual(approval_totals(raw, agency=agency), expected)
                    saved = records[r['ntt_id']]
                    self.assertEqual({key: saved[key] for key in expected}, expected)

    def test_published_subtotals(self):
        self.assertEqual(approval_totals([19, 24, 19, 28, 9, 43, 48, 100], agency='nbs'),
                         {'positive': 43, 'negative': 48})
        for tail in ([33.2, 64.3, 2.5], [2.5, 33.2, 64.3], [33.2, 64.3]):
            self.assertEqual(approval_totals([21.6, 11.6, 10.1, 54.3, *tail], agency='realmeter'),
                             {'positive': 33.2, 'negative': 64.3})

    def test_missing_or_invalid_totals(self):
        self.assertIsNone(approval_totals([19, 24, 19, 28, 9, 60, 31, 100], agency='nbs'))
        self.assertIsNone(approval_totals([19, 24, 19, 28, 9, 43], agency='nbs'))
        self.assertIsNone(approval_totals([19, 24, 19, 28, 43, 48, 9], agency='realmeter'))
        self.assertEqual(approval_totals([20, 22, 19, 28, 11], agency='nbs'),
                         {'positive': 42, 'negative': 47})


if __name__ == '__main__':
    unittest.main()
