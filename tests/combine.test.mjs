import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULTS,
  evaluatePair,
  findCombos,
  sortPairs,
  reasonText,
} from "../docs/combine.js";

const ALL_DAYS = ["월", "화", "수", "목", "금", "토"];
const ANY = { visitDays: ALL_DAYS, window: null, childIds: null, parentCategories: null, budget: null };

let seq = 0;
function course(role, start, end, extra = {}) {
  seq += 1;
  return {
    id: `T${seq}`, courseNo: `${seq}`, category: role === "child" ? "수영" : "요가",
    name: `${role}-${seq}`, start, end, days: ["월", "수", "금"], optionalDays: [],
    cls: role === "child" ? "어린이" : "성인남여", role, targetNote: null, price: 50000,
    periodFrom: "2026-12-01", periodTo: null, link: "https://www.ksponco.or.kr/spm",
    ...extra,
  };
}
const child = (s, e, x) => course("child", s, e, x);
const parent = (s, e, x) => course("parent", s, e, x);

test("기본값은 인계·맞이·연결 간격 10분, 최대 체류 130분", () => {
  assert.deepEqual(DEFAULTS, { handoff: 10, pickup: 10, seqGap: 10, maxStay: 130 });
});

// 지원서 3장 계산 예시 3건
test("자녀 16:00~17:00, 보호자 16:10~16:50 → 수업 중 인계형 성립, 체류 60분", () => {
  const r = evaluatePair(child(960, 1020), parent(970, 1010), ANY);
  assert.equal(r.type, "concurrent");
  assert.equal(r.stay, 60);
  assert.deepEqual(r.commonDays, ["월", "수", "금"]);
  assert.equal(r.totalPrice, 100000);
});

test("자녀·보호자 모두 16:00~17:00 → 인계·맞이 시간이 없어 불성립", () => {
  const r = evaluatePair(child(960, 1020), parent(960, 1020), ANY);
  assert.equal(r.type, "conflict");
  assert.ok(r.reasons.includes("HANDOFF_SHORT"));
  assert.ok(r.reasons.includes("PICKUP_SHORT"));
});

test("자녀 16:00~17:00, 보호자 16:30~17:30 → 보호자가 늦게 끝나 불성립", () => {
  const r = evaluatePair(child(960, 1020), parent(990, 1050), ANY);
  assert.equal(r.type, "conflict");
  assert.ok(r.reasons.includes("PICKUP_SHORT"));
  assert.ok(!r.reasons.includes("HANDOFF_SHORT"));
});

test("여유가 정확히 10분이면 성립, 9분이면 불성립", () => {
  assert.equal(evaluatePair(child(960, 1020), parent(970, 1010), ANY).type, "concurrent");
  assert.equal(evaluatePair(child(960, 1020), parent(969, 1010), ANY).type, "conflict");
  assert.equal(evaluatePair(child(960, 1020), parent(970, 1011), ANY).type, "conflict");
});

test("보호자 수업+여유가 자녀 수업보다 길면 PARENT_TOO_LONG이 대표 사유로 먼저 온다", () => {
  const r = evaluatePair(child(960, 1010), parent(960, 1010), ANY);
  assert.equal(r.reasons[0], "PARENT_TOO_LONG");
});

test("보호자 15:00~15:50 뒤 자녀 16:00~16:50 → 앞뒤 연결형(보호자 먼저), 체류 110분", () => {
  const r = evaluatePair(child(960, 1010), parent(900, 950), ANY);
  assert.equal(r.type, "sequential");
  assert.equal(r.order, "parentFirst");
  assert.equal(r.stay, 110);
});

test("자녀 16:00~16:50 뒤 보호자 17:00~17:50 → 앞뒤 연결형(자녀 먼저)", () => {
  const r = evaluatePair(child(960, 1010), parent(1020, 1070), ANY);
  assert.equal(r.type, "sequential");
  assert.equal(r.order, "childFirst");
  assert.equal(r.stay, 110);
});

test("두 수업 사이 간격이 5분이면 연결형이 아니다", () => {
  const r = evaluatePair(child(955, 1005), parent(900, 950), ANY);
  assert.equal(r.type, "conflict");
  assert.ok(r.reasons.includes("SEQ_GAP_SHORT"));
});

test("이어 붙인 체류시간이 130분을 넘으면 STAY_TOO_LONG", () => {
  const r = evaluatePair(child(960, 1010), parent(840, 890), ANY);
  assert.equal(r.type, "conflict");
  assert.ok(r.reasons.includes("STAY_TOO_LONG"));
});

test("요일이 전혀 겹치지 않으면 NO_COMMON_DAY", () => {
  const r = evaluatePair(child(960, 1020, { days: ["화", "목"] }), parent(970, 1010), ANY);
  assert.equal(r.type, "conflict");
  assert.ok(r.reasons.includes("NO_COMMON_DAY"));
  assert.deepEqual(r.commonDays, []);
});

test("괄호 친 토요일은 계산에 쓰지 않는다: 토요일만 방문하면 NOT_ON_VISIT_DAY", () => {
  const c = child(960, 1020, { optionalDays: ["토"] });
  const p = parent(970, 1010, { optionalDays: ["토"] });
  const r = evaluatePair(c, p, { ...ANY, visitDays: ["토"] });
  assert.equal(r.type, "conflict");
  assert.ok(r.reasons.includes("NOT_ON_VISIT_DAY"));
});

test("공통 요일은 방문 요일과 교집합만 남긴다", () => {
  const r = evaluatePair(child(960, 1020), parent(970, 1010), { ...ANY, visitDays: ["수", "토"] });
  assert.equal(r.type, "concurrent");
  assert.deepEqual(r.commonDays, ["수"]);
});

test("방문 요일을 고르지 않으면 요일 제한이 없는 것으로 본다", () => {
  const r = evaluatePair(child(960, 1020), parent(970, 1010), { ...ANY, visitDays: [] });
  assert.equal(r.type, "concurrent");
  assert.deepEqual(r.commonDays, ["월", "수", "금"]);
});

test("방문 시간대를 벗어나면 OUT_OF_WINDOW", () => {
  const q = { ...ANY, window: { from: 960, to: 1140 } };
  const r = evaluatePair(child(960, 1010), parent(900, 950), q);
  assert.equal(r.type, "conflict");
  assert.ok(r.reasons.includes("OUT_OF_WINDOW"));
  assert.equal(evaluatePair(child(960, 1010), parent(1020, 1070), q).type, "sequential");
});

test("합산 수강료가 예산을 넘으면 OVER_BUDGET", () => {
  const c = child(960, 1020, { price: 55000 });
  const p = parent(970, 1010, { price: 55000 });
  const r = evaluatePair(c, p, { ...ANY, budget: 100000 });
  assert.equal(r.type, "conflict");
  assert.ok(r.reasons.includes("OVER_BUDGET"));
  assert.equal(r.totalPrice, 110000);
  assert.equal(evaluatePair(c, p, { ...ANY, budget: 110000 }).type, "concurrent");
});

test("예산이 비었거나 0·음수·숫자가 아니면 제한 없음", () => {
  const c = child(960, 1020, { price: 900000 });
  const p = parent(970, 1010);
  for (const budget of [null, undefined, 0, -5, NaN, "abc"]) {
    assert.equal(evaluatePair(c, p, { ...ANY, budget }).type, "concurrent", String(budget));
  }
});

test("운영기간이 겹치지 않으면 PERIOD_NO_OVERLAP", () => {
  const c = child(960, 1020, { periodFrom: "2026-12-01", periodTo: "2026-12-31" });
  const p = parent(970, 1010, { periodFrom: "2027-01-01", periodTo: null });
  const r = evaluatePair(c, p, ANY);
  assert.equal(r.type, "conflict");
  assert.ok(r.reasons.includes("PERIOD_NO_OVERLAP"));
});

test("여유 시간을 옵션으로 바꿀 수 있다", () => {
  const opts = { ...DEFAULTS, handoff: 0, pickup: 0 };
  assert.equal(evaluatePair(child(960, 1010), parent(960, 1010), ANY, opts).type, "concurrent");
});

test("reasonText: 종료 시각이 같으면 지원서 문구 그대로", () => {
  const c = child(960, 1020);
  const p = parent(970, 1020);
  assert.equal(
    reasonText("PICKUP_SHORT", { child: c, parent: p, opts: DEFAULTS }),
    "보호자 수업 종료가 자녀 수업 종료와 같아 맞이 시간이 없음",
  );
});

test("reasonText: PARENT_TOO_LONG은 실제 분 단위 수치를 넣는다", () => {
  const text = reasonText("PARENT_TOO_LONG", { child: child(960, 1010), parent: parent(960, 1010), opts: DEFAULTS });
  assert.equal(text, "자녀 수업 50분 안에 보호자 수업 50분과 인계·맞이 여유 20분이 들어가지 않습니다.");
});

test("reasonText: 모든 사유 코드에 문구가 있다", () => {
  const ctx = { child: child(960, 1010), parent: parent(1000, 1050), opts: DEFAULTS };
  for (const code of ["NO_COMMON_DAY", "NOT_ON_VISIT_DAY", "OUT_OF_WINDOW", "OVER_BUDGET", "PERIOD_NO_OVERLAP",
    "PARENT_TOO_LONG", "HANDOFF_SHORT", "PICKUP_SHORT", "SEQ_GAP_SHORT", "STAY_TOO_LONG", "TIME_OVERLAP"]) {
    const text = reasonText(code, ctx);
    assert.ok(text && text.length > 4 && text !== code, code);
  }
  assert.match(reasonText("PICKUP_SHORT", ctx), /맞이/);
});

test("findCombos: 자녀·보호자 후보를 역할과 필터로 나눠 유형별로 돌려준다", () => {
  const c1 = child(960, 1020);
  const c2 = child(1020, 1080);
  const pIn = parent(970, 1010, { category: "요가" });
  const pBefore = parent(900, 950, { category: "필라테스" });
  const pClash = parent(985, 1025, { category: "요가" });
  const res = findCombos([c1, c2, pIn, pBefore, pClash], { ...ANY, childIds: [c1.id] });
  assert.deepEqual(res.concurrent.map((x) => [x.child.id, x.parent.id]), [[c1.id, pIn.id]]);
  assert.deepEqual(res.sequential.map((x) => [x.child.id, x.parent.id]), [[c1.id, pBefore.id]]);
  assert.equal(res.conflictSummary[0].code, "PICKUP_SHORT");
  assert.equal(res.conflictSummary[0].count, 1);
  assert.equal(res.conflictSummary[0].example.parent.id, pClash.id);

  const yogaOnly = findCombos([c1, c2, pIn, pBefore, pClash], { ...ANY, childIds: [c1.id], parentCategories: ["요가"] });
  assert.equal(yogaOnly.sequential.length, 0);
  assert.equal(yogaOnly.concurrent.length, 1);
});

test("findCombos: 0건이어도 사유 요약이 건수 내림차순으로 나온다", () => {
  const c = child(960, 1010);
  const res = findCombos([c, parent(960, 1010), parent(965, 1015), parent(960, 1010, { days: ["화"] })], ANY);
  assert.equal(res.concurrent.length + res.sequential.length, 0);
  assert.equal(res.conflictSummary[0].code, "PARENT_TOO_LONG");
  assert.equal(res.conflictSummary[0].count, 3);
  const counts = res.conflictSummary.map((s) => s.count);
  assert.deepEqual(counts, [...counts].sort((a, b) => b - a));
  assert.ok(res.conflictSummary.some((s) => s.code === "NO_COMMON_DAY" && s.count === 1));
});

test("sortPairs: 체류시간순과 합산 수강료순", () => {
  const a = { stay: 110, totalPrice: 120000, child: { start: 960 }, parent: { start: 900 } };
  const b = { stay: 60, totalPrice: 200000, child: { start: 960 }, parent: { start: 970 } };
  const c = { stay: 110, totalPrice: 90000, child: { start: 960 }, parent: { start: 1020 } };
  assert.deepEqual(sortPairs([a, b, c], "stay"), [b, c, a]);
  assert.deepEqual(sortPairs([a, b, c], "price"), [c, a, b]);
  const input = [a, b, c];
  sortPairs(input, "price");
  assert.deepEqual(input, [a, b, c], "원본 배열은 바꾸지 않는다");
});

test("실데이터(2026년 12월): 수업 중 인계형 0건, 앞뒤 연결형은 있다", () => {
  const data = JSON.parse(readFileSync(new URL("../docs/data/courses.json", import.meta.url), "utf8"));
  const res = findCombos(data.courses, { ...ANY, visitDays: ["월", "화", "수", "목", "금"] });
  assert.equal(res.concurrent.length, 0);
  assert.ok(res.sequential.length > 0);
  assert.equal(res.conflictSummary[0].code, "PARENT_TOO_LONG");
  for (const pair of res.sequential) {
    assert.equal(pair.child.role, "child");
    assert.equal(pair.parent.role, "parent");
    assert.ok(pair.commonDays.length > 0);
    assert.ok(pair.stay <= 130);
  }
});

test("실데이터 시연 시나리오: 16시 어린이 고급1(월수금) + 수영 → 15시 보호자 수영이 앞에 붙는다", () => {
  const data = JSON.parse(readFileSync(new URL("../docs/data/courses.json", import.meta.url), "utf8"));
  const kid = data.courses.find((c) => c.name === "16시 어린이 고급1(월수금)");
  assert.ok(kid, "시연용 자녀 강좌가 데이터에 있어야 한다");
  const res = findCombos(data.courses, {
    visitDays: ["월", "수", "금"], window: { from: 900, to: 1140 },
    childIds: [kid.id], parentCategories: ["수영"], budget: null,
  });
  assert.equal(res.concurrent.length, 0);
  const first = sortPairs(res.sequential, "stay")[0];
  assert.equal(first.stay, 110);
  assert.ok(res.sequential.some((x) => x.order === "parentFirst" && x.parent.start === 900 && x.parent.end === 950));
});

test("sortPairs: 체류시간·수강료가 같으면 대상 확인이 필요 없는 조합이 먼저", () => {
  const noted = { stay: 110, totalPrice: 100000, child: { start: 960, targetNote: null }, parent: { start: 900, targetNote: "수강 대상 조건 원문 확인" } };
  const clean = { stay: 110, totalPrice: 100000, child: { start: 960, targetNote: null }, parent: { start: 1020, targetNote: null } };
  assert.deepEqual(sortPairs([noted, clean], "stay"), [clean, noted]);
  assert.deepEqual(sortPairs([noted, clean], "price"), [clean, noted]);
});

// ---- 최종 리뷰 반영 ----

test("두 수업 시간이 겹치면 TIME_OVERLAP 사유가 붙는다", () => {
  const r = evaluatePair(child(960, 1010), parent(985, 1035), ANY);
  assert.equal(r.type, "conflict");
  assert.ok(r.reasons.includes("TIME_OVERLAP"));
  assert.ok(!r.reasons.includes("SEQ_GAP_SHORT"));
  const far = evaluatePair(child(960, 1010), parent(840, 890), ANY);
  assert.ok(!far.reasons.includes("TIME_OVERLAP"));
  assert.equal(reasonText("TIME_OVERLAP", {}), "두 수업 시간이 겹쳐 이어서 들을 수 없음");
});

test("findCombos: 겹치는 강좌만 있어도 연결형 탭에 보여 줄 사유가 남는다", () => {
  const res = findCombos([child(960, 1010), parent(360, 1310)], ANY);
  const seqCodes = res.conflictSummary.map((s) => s.code)
    .filter((c) => !["PARENT_TOO_LONG", "HANDOFF_SHORT", "PICKUP_SHORT"].includes(c));
  assert.deepEqual(seqCodes, ["TIME_OVERLAP"]);
});

test("사유 요약은 수업 길이가 모두 같은지(uniform)를 알려 준다", () => {
  const c = child(960, 1010);
  const same = findCombos([c, parent(960, 1010), parent(965, 1015)], ANY);
  assert.equal(same.conflictSummary.find((s) => s.code === "PARENT_TOO_LONG").uniform, true);
  const mixed = findCombos([c, parent(960, 1010), parent(960, 1050)], ANY);
  assert.equal(mixed.conflictSummary.find((s) => s.code === "PARENT_TOO_LONG").uniform, false);
  assert.equal(mixed.concurrentBlockers.find((s) => s.code === "PARENT_TOO_LONG").uniform, false);
});

test("sortPairs: 체류시간순은 동점일 때 대상 확인이 필요 없는 조합을 수강료보다 먼저 본다", () => {
  const cheapNoted = { stay: 110, totalPrice: 100000, child: { start: 960, targetNote: null }, parent: { start: 900, targetNote: "수강 대상 조건 원문 확인" } };
  const cleanPricier = { stay: 110, totalPrice: 110000, child: { start: 960, targetNote: null }, parent: { start: 900, targetNote: null } };
  assert.deepEqual(sortPairs([cheapNoted, cleanPricier], "stay"), [cleanPricier, cheapNoted]);
  assert.deepEqual(sortPairs([cleanPricier, cheapNoted], "price"), [cheapNoted, cleanPricier]);
});

test("실데이터: 체류시간순과 수강료순의 첫 조합이 다르고, 체류시간순 첫 조합에는 대상 확인 표시가 없다", () => {
  const data = JSON.parse(readFileSync(new URL("../docs/data/courses.json", import.meta.url), "utf8"));
  const res = findCombos(data.courses, { ...ANY, visitDays: ["월", "화", "수", "목", "금"] });
  const byStay = sortPairs(res.sequential, "stay")[0];
  const byPrice = sortPairs(res.sequential, "price")[0];
  assert.equal(byStay.child.targetNote, null);
  assert.equal(byStay.parent.targetNote, null);
  assert.notEqual(byStay, byPrice);
});
