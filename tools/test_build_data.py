import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import build_data as bd  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "data", "raw", "올림픽수영장_강좌정보_20261123.csv")
SOURCE = {"fileName": "올림픽수영장 강좌정보_20261123.csv", "portalUpdated": "2026-11-24"}


def row(**kw):
    base = {
        "일련번호": "X1", "강좌번호": "1", "강좌서브번호": "1", "시작월": "2026-12-01",
        "강좌코드명": "수영", "강좌명": " 16시 어린이 중급1 ", "시작종료시간": "16:00~16:50",
        "정원": "30", "요일": "월,수,금,(토)", "강습반": "어린이", "강좌금액": "55000",
        "시작종료일자": "2026-12-01~9999-12-31", "링크주소": "https://www.ksponco.or.kr/spm",
    }
    base.update(kw)
    return base


class ParseTime(unittest.TestCase):
    def test_parses_start_and_end_minutes(self):
        self.assertEqual(bd.parse_time("16:00~16:50"), (960, 1010))

    def test_empty_is_none(self):
        self.assertIsNone(bd.parse_time(""))

    def test_single_time_is_none(self):
        self.assertIsNone(bd.parse_time("16:00"))

    def test_end_not_after_start_is_none(self):
        self.assertIsNone(bd.parse_time("16:00~16:00"))


class ParseDays(unittest.TestCase):
    def test_parenthesized_day_is_optional(self):
        self.assertEqual(bd.parse_days("월,수,금,(토)"), (["월", "수", "금"], ["토"]))

    def test_plain_saturday_is_regular(self):
        self.assertEqual(bd.parse_days("토"), (["토"], []))


class ParsePeriod(unittest.TestCase):
    def test_9999_end_is_open(self):
        self.assertEqual(bd.parse_period("2026-12-01~9999-12-31"), ("2026-12-01", None))

    def test_closed_period(self):
        self.assertEqual(bd.parse_period("2025-12-01~2025-12-31"), ("2025-12-01", "2025-12-31"))


class RoleOf(unittest.TestCase):
    def test_child_class(self):
        self.assertEqual(bd.role_of("어린이", "수영"), ("child", None))

    def test_youth_special_needs_check(self):
        self.assertEqual(bd.role_of("청소년", "방학특강"), ("child", "대상 확인 필요(방학특강)"))

    def test_women_only_needs_check(self):
        self.assertEqual(bd.role_of("성인여성", "필라테스"), ("parent", "수강 대상 조건 원문 확인"))

    def test_housewife_needs_check(self):
        self.assertEqual(bd.role_of("주부", "가요교실"), ("parent", "수강 대상 조건 원문 확인"))

    def test_adult_class(self):
        self.assertEqual(bd.role_of("성인남여", "수영"), ("parent", None))

    def test_adult_and_youth_is_parent(self):
        self.assertEqual(bd.role_of("성인남여및청소년", "수영"), ("parent", None))


class Build(unittest.TestCase):
    def setUp(self):
        self.rows = [
            row(일련번호="A", 강좌번호="10"),
            row(일련번호="B", 강좌번호="11", 시작월="2026-11-01", 시작종료일자="2026-11-01~2026-11-30"),
            row(일련번호="C", 강좌번호="12", 시작종료시간=""),
            row(일련번호="D", 강좌번호="13", 시작월="2026-01-01", 강습반="성인남여",
                시작종료일자="2026-01-01~9999-12-31", 요일="화,목"),
        ]
        self.out = bd.build(self.rows, "2026-12", SOURCE)

    def test_keeps_only_active_rows_with_valid_time(self):
        self.assertEqual([c["id"] for c in self.out["courses"]], ["A", "D"])

    def test_counts_excluded_bad_time(self):
        self.assertEqual(self.out["meta"]["counts"]["excludedBadTime"], 1)

    def test_course_shape(self):
        c = self.out["courses"][0]
        self.assertEqual(c["name"], "16시 어린이 중급1")
        self.assertEqual((c["start"], c["end"]), (960, 1010))
        self.assertEqual(c["days"], ["월", "수", "금"])
        self.assertEqual(c["optionalDays"], ["토"])
        self.assertEqual(c["price"], 55000)
        self.assertEqual(c["capacity"], 30)
        self.assertEqual(c["role"], "child")
        self.assertEqual(c["startMonth"], "2026-12")
        self.assertEqual(c["periodFrom"], "2026-12-01")
        self.assertIsNone(c["periodTo"])
        self.assertEqual(c["link"], "https://www.ksponco.or.kr/spm")

    def test_meta_carries_source_and_month(self):
        m = self.out["meta"]
        self.assertEqual(m["month"], "2026-12")
        self.assertEqual(m["portalUpdated"], "2026-11-24")
        self.assertEqual(m["fileName"], "올림픽수영장 강좌정보_20261123.csv")
        self.assertEqual(m["portalId"], "15101610")
        self.assertEqual(m["counts"]["raw"], 4)
        self.assertEqual(m["counts"]["active"], 2)
        self.assertEqual(m["counts"]["child"], 1)
        self.assertEqual(m["counts"]["parent"], 1)

    def test_silver_class_name_gets_target_note(self):
        rows = [row(일련번호="S", 강좌번호="20", 강습반="성인남여", 강좌명="15시 월자유수영(실버반)보조풀")]
        out = bd.build(rows, "2026-12", SOURCE)
        self.assertEqual(out["courses"][0]["targetNote"], "수강 대상 조건 원문 확인")

    def test_all_day_open_use_course_gets_note(self):
        rows = [row(일련번호="G", 강좌번호="30", 강습반="전체", 강좌코드명="헬스", 강좌명="헬스 (월~일)",
                    시작종료시간="06:00~21:50")]
        out = bd.build(rows, "2026-12", SOURCE)
        self.assertEqual(out["courses"][0]["targetNote"], "자유이용 강좌, 이용 시간 원문 확인")

    def test_duplicate_course_number_keeps_latest_start_month(self):
        rows = [
            row(일련번호="OLD", 강좌번호="10", 시작월="2026-06-01", 시작종료일자="2026-06-01~9999-12-31"),
            row(일련번호="NEW", 강좌번호="10", 시작월="2026-12-01"),
        ]
        out = bd.build(rows, "2026-12", SOURCE)
        self.assertEqual([c["id"] for c in out["courses"]], ["NEW"])


class RealCsv(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.out = bd.build(bd.read_csv(RAW), "2026-12", SOURCE)

    def test_counts_match_december_2026(self):
        counts = self.out["meta"]["counts"]
        self.assertEqual(counts["raw"], 8238)
        self.assertEqual(counts["active"], 281)
        self.assertEqual(counts["child"], 27)
        self.assertEqual(counts["parent"], 254)

    def test_names_are_trimmed_and_times_ordered(self):
        for c in self.out["courses"]:
            self.assertEqual(c["name"], c["name"].strip())
            self.assertLess(c["start"], c["end"])

    def test_ids_unique(self):
        ids = [c["id"] for c in self.out["courses"]]
        self.assertEqual(len(ids), len(set(ids)))


if __name__ == "__main__":
    unittest.main()
