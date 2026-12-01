"""올림픽수영장 강좌정보 CSV를 웹 화면이 읽는 JSON으로 정규화한다.

사용법:
    python3 tools/build_data.py --csv data/raw/<파일>.csv --month 2026-12 \
        --out docs/data/courses.json --portal-updated 2026-11-24
"""
import argparse
import csv
import json
import os
import re

DATASET = "한국체육산업개발주식회사_올림픽수영장 강좌정보"
PORTAL_ID = "15101610"
OPEN_END = "9999-12-31"
TIME_RE = re.compile(r"^(\d{1,2}):(\d{2})~(\d{1,2}):(\d{2})$")
CHECK_TARGET = "수강 대상 조건 원문 확인"
OPEN_USE = "자유이용 강좌, 이용 시간 원문 확인"
OPEN_USE_MINUTES = 180  # 이보다 긴 '강좌'는 정해진 수업이 아니라 운영시간 표기로 본다


def parse_time(s):
    m = TIME_RE.match((s or "").strip())
    if not m:
        return None
    sh, sm, eh, em = (int(x) for x in m.groups())
    start, end = sh * 60 + sm, eh * 60 + em
    if end <= start:
        return None
    return start, end


def parse_days(s):
    days, optional = [], []
    for part in (s or "").split(","):
        part = part.strip()
        if not part:
            continue
        if part.startswith("(") and part.endswith(")"):
            optional.append(part[1:-1].strip())
        else:
            days.append(part)
    return days, optional


def parse_period(s):
    start, _, end = (s or "").strip().partition("~")
    end = end.strip()
    return start.strip(), (None if end == OPEN_END or not end else end)


def role_of(cls, code):
    if cls == "어린이":
        return "child", None
    if cls == "청소년":
        return "child", f"대상 확인 필요({code})"
    if cls in ("성인여성", "주부"):
        return "parent", CHECK_TARGET
    return "parent", None


def read_csv(path):
    for encoding in ("cp949", "utf-8-sig"):
        try:
            with open(path, encoding=encoding, newline="") as f:
                return list(csv.DictReader(f))
        except UnicodeDecodeError:
            continue
    raise ValueError(f"CSV 인코딩을 읽을 수 없습니다: {path}")


def _to_int(s):
    digits = re.sub(r"[^\d]", "", s or "")
    return int(digits) if digits else None


def build(rows, month, source):
    anchor = f"{month}-01"
    latest = {}
    excluded_bad_time = 0
    for r in rows:
        period_from, period_to = parse_period(r["시작종료일자"])
        if not (period_from <= anchor <= (period_to or OPEN_END)):
            continue
        time = parse_time(r["시작종료시간"])
        if time is None:
            excluded_bad_time += 1
            continue
        days, optional = parse_days(r["요일"])
        role, note = role_of(r["강습반"].strip(), r["강좌코드명"].strip())
        if note is None and "실버" in r["강좌명"]:
            note = CHECK_TARGET  # 강습반은 '성인남여'지만 강좌명이 대상을 좁히는 경우
        if note is None and time[1] - time[0] >= OPEN_USE_MINUTES:
            note = OPEN_USE
        course = {
            "id": r["일련번호"].strip(),
            "courseNo": r["강좌번호"].strip(),
            "subNo": r["강좌서브번호"].strip(),
            "startMonth": r["시작월"].strip()[:7],
            "category": r["강좌코드명"].strip(),
            "name": " ".join(r["강좌명"].split()),
            "start": time[0],
            "end": time[1],
            "days": days,
            "optionalDays": optional,
            "capacity": _to_int(r["정원"]),
            "cls": r["강습반"].strip(),
            "role": role,
            "targetNote": note,
            "price": _to_int(r["강좌금액"]) or 0,
            "periodFrom": period_from,
            "periodTo": period_to,
            "link": r["링크주소"].strip(),
        }
        prev = latest.get(course["courseNo"])
        if prev is None or course["startMonth"] > prev["startMonth"]:
            latest[course["courseNo"]] = course
    courses = list(latest.values())
    return {
        "meta": {
            "dataset": DATASET,
            "portalId": PORTAL_ID,
            "fileName": source.get("fileName"),
            "portalUpdated": source.get("portalUpdated"),
            "month": month,
            "counts": {
                "raw": len(rows),
                "active": len(courses),
                "excludedBadTime": excluded_bad_time,
                "child": sum(1 for c in courses if c["role"] == "child"),
                "parent": sum(1 for c in courses if c["role"] == "parent"),
            },
        },
        "courses": courses,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--csv", required=True)
    ap.add_argument("--month", required=True, help="기준월 YYYY-MM")
    ap.add_argument("--out", required=True)
    ap.add_argument("--file-name", help="포털 원본 파일명 (기본: CSV 파일명)")
    ap.add_argument("--portal-updated", required=True, help="포털 수정일 YYYY-MM-DD")
    args = ap.parse_args()
    source = {
        "fileName": args.file_name or os.path.basename(args.csv),
        "portalUpdated": args.portal_updated,
    }
    out = build(read_csv(args.csv), args.month, source)
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(json.dumps(out["meta"]["counts"], ensure_ascii=False))


if __name__ == "__main__":
    main()
