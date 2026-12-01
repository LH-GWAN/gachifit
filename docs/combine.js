// 같이핏 조합·충돌 판정 엔진. DOM에 접근하지 않는 순수 함수만 둔다(브라우저·Node 공용).

export const DEFAULTS = Object.freeze({ handoff: 10, pickup: 10, seqGap: 10, maxStay: 130 });

const OPEN_END = "9999-12-31";

// 사유 요약에서 건수가 같을 때의 표시 순서이자, 한 쌍 안에서 사유를 나열하는 순서.
const CODE_ORDER = [
  "PARENT_TOO_LONG", "HANDOFF_SHORT", "PICKUP_SHORT", "TIME_OVERLAP", "SEQ_GAP_SHORT", "STAY_TOO_LONG",
  "NO_COMMON_DAY", "NOT_ON_VISIT_DAY", "OUT_OF_WINDOW", "OVER_BUDGET", "PERIOD_NO_OVERLAP",
];

// 시간 관계가 아니라 이용자가 고른 조건(요일·시간대·예산)이나 운영기간 때문에 걸리는 사유.
export const FILTER_CODES = ["NO_COMMON_DAY", "NOT_ON_VISIT_DAY", "OUT_OF_WINDOW", "OVER_BUDGET", "PERIOD_NO_OVERLAP"];

function budgetLimit(budget) {
  return typeof budget === "number" && Number.isFinite(budget) && budget > 0 ? budget : null;
}

function inWindow(course, window) {
  return course.start >= window.from && course.end <= window.to;
}

export function evaluatePair(child, parent, query, opts = DEFAULTS) {
  const filterReasons = [];

  const shared = child.days.filter((d) => parent.days.includes(d));
  const visitDays = query.visitDays && query.visitDays.length ? query.visitDays : null;
  const commonDays = visitDays ? shared.filter((d) => visitDays.includes(d)) : shared;
  if (shared.length === 0) filterReasons.push("NO_COMMON_DAY");
  else if (commonDays.length === 0) filterReasons.push("NOT_ON_VISIT_DAY");

  if (query.window && !(inWindow(child, query.window) && inWindow(parent, query.window))) {
    filterReasons.push("OUT_OF_WINDOW");
  }

  const totalPrice = child.price + parent.price;
  const limit = budgetLimit(query.budget);
  if (limit !== null && totalPrice > limit) filterReasons.push("OVER_BUDGET");

  const from = child.periodFrom > parent.periodFrom ? child.periodFrom : parent.periodFrom;
  const childTo = child.periodTo || OPEN_END;
  const parentTo = parent.periodTo || OPEN_END;
  if (from > (childTo < parentTo ? childTo : parentTo)) filterReasons.push("PERIOD_NO_OVERLAP");

  const span = Math.max(child.end, parent.end) - Math.min(child.start, parent.start);
  const handoffOk = child.start + opts.handoff <= parent.start;
  const pickupOk = parent.end + opts.pickup <= child.end;

  if (handoffOk && pickupOk) {
    return {
      type: filterReasons.length ? "conflict" : "concurrent",
      stay: child.end - child.start, totalPrice, commonDays,
      reasons: filterReasons, whyNotConcurrent: [],
    };
  }

  const whyNotConcurrent = [];
  if ((parent.end - parent.start) + opts.handoff + opts.pickup > child.end - child.start) {
    whyNotConcurrent.push("PARENT_TOO_LONG");
  }
  if (!handoffOk) whyNotConcurrent.push("HANDOFF_SHORT");
  if (!pickupOk) whyNotConcurrent.push("PICKUP_SHORT");

  let order = null;
  if (parent.end + opts.seqGap <= child.start) order = "parentFirst";
  else if (child.end + opts.seqGap <= parent.start) order = "childFirst";

  const seqReasons = [];
  const apart = parent.end <= child.start || child.end <= parent.start;
  if (!order) seqReasons.push(apart ? "SEQ_GAP_SHORT" : "TIME_OVERLAP");
  if (order && span > opts.maxStay) seqReasons.push("STAY_TOO_LONG");

  if (order && seqReasons.length === 0 && filterReasons.length === 0) {
    return { type: "sequential", order, stay: span, totalPrice, commonDays, reasons: [], whyNotConcurrent };
  }
  return {
    type: "conflict", stay: span, totalPrice, commonDays,
    reasons: [...whyNotConcurrent, ...seqReasons, ...filterReasons], whyNotConcurrent,
  };
}

function summarize(pairs, pick) {
  const byCode = new Map();
  for (const pair of pairs) {
    for (const code of pick(pair)) {
      const entry = byCode.get(code);
      if (!entry) {
        byCode.set(code, { code, count: 1, example: pair, uniform: true });
        continue;
      }
      entry.count += 1;
      // 대표 사례의 수업 길이를 문구에 써도 되는지: 모든 쌍의 두 수업 길이가 같을 때만 true.
      const ex = entry.example;
      if (pair.child.end - pair.child.start !== ex.child.end - ex.child.start
        || pair.parent.end - pair.parent.start !== ex.parent.end - ex.parent.start) entry.uniform = false;
    }
  }
  return [...byCode.values()].sort(
    (a, b) => b.count - a.count || CODE_ORDER.indexOf(a.code) - CODE_ORDER.indexOf(b.code),
  );
}

export function findCombos(courses, query, opts = DEFAULTS) {
  const childIds = query.childIds && query.childIds.length ? query.childIds : null;
  const categories = query.parentCategories && query.parentCategories.length ? query.parentCategories : null;
  const children = courses.filter((c) => c.role === "child" && (!childIds || childIds.includes(c.id)));
  const parents = courses.filter((c) => c.role === "parent" && (!categories || categories.includes(c.category)));

  const concurrent = [];
  const sequential = [];
  const conflicts = [];
  for (const child of children) {
    for (const parent of parents) {
      const pair = { ...evaluatePair(child, parent, query, opts), child, parent };
      if (pair.type === "concurrent") concurrent.push(pair);
      else if (pair.type === "sequential") sequential.push(pair);
      else conflicts.push(pair);
    }
  }
  return {
    concurrent,
    sequential,
    conflictSummary: summarize(conflicts, (p) => p.reasons),
    // 요일·시간대·예산은 맞지만 '수업 중 인계형'이 되지 못한 쌍들의 사유(연결형으로 성립한 쌍 포함).
    concurrentBlockers: summarize(
      [...sequential, ...conflicts.filter((p) => !p.reasons.some((r) => FILTER_CODES.includes(r)))],
      (p) => p.whyNotConcurrent,
    ),
    counts: { children: children.length, parents: parents.length, pairs: children.length * parents.length },
  };
}

export function sortPairs(pairs, key) {
  const notes = (p) => (p.child.targetNote ? 1 : 0) + (p.parent.targetNote ? 1 : 0);
  const starts = (a, b) => a.child.start - b.child.start || a.parent.start - b.parent.start;
  // 체류시간순: 체류시간 → 대상 확인이 필요 없는 조합 → 수강료.
  // 수강료순: 수강료 → 체류시간 → 대상 확인이 필요 없는 조합.
  const compare = key === "price"
    ? (a, b) => a.totalPrice - b.totalPrice || a.stay - b.stay || notes(a) - notes(b) || starts(a, b)
    : (a, b) => a.stay - b.stay || notes(a) - notes(b) || a.totalPrice - b.totalPrice || starts(a, b);
  return [...pairs].sort(compare);
}

export function reasonText(code, ctx = {}) {
  const { child, parent } = ctx;
  const opts = ctx.opts || DEFAULTS;
  const both = Boolean(child && parent);
  switch (code) {
    case "PARENT_TOO_LONG":
      return both
        ? `자녀 수업 ${child.end - child.start}분 안에 보호자 수업 ${parent.end - parent.start}분과 인계·맞이 여유 ${opts.handoff + opts.pickup}분이 들어가지 않습니다.`
        : "보호자 수업과 인계·맞이 여유가 자녀 수업 시간 안에 들어가지 않습니다.";
    case "HANDOFF_SHORT":
      if (both && parent.start === child.start) return "보호자 수업 시작이 자녀 수업 시작과 같아 인계 시간이 없음";
      if (both && parent.start < child.start) return "보호자 수업이 자녀 수업보다 먼저 시작해 수업 중 인계가 안 됨";
      return `자녀 수업 시작 뒤 인계·준비 여유 ${opts.handoff}분이 부족함`;
    case "PICKUP_SHORT":
      if (both && parent.end === child.end) return "보호자 수업 종료가 자녀 수업 종료와 같아 맞이 시간이 없음";
      if (both && parent.end > child.end) return "보호자 수업이 자녀 수업보다 늦게 끝나 맞이 시간이 없음";
      return `보호자 수업 종료 뒤 맞이 여유 ${opts.pickup}분이 부족함`;
    case "TIME_OVERLAP":
      return "두 수업 시간이 겹쳐 이어서 들을 수 없음";
    case "SEQ_GAP_SHORT":
      return `두 수업 사이 간격이 ${opts.seqGap}분보다 짧아 이어서 듣기 어려움`;
    case "STAY_TOO_LONG":
      return `두 수업을 이으면 체류시간이 ${opts.maxStay}분을 넘음`;
    case "NO_COMMON_DAY":
      return "두 강좌의 수업 요일이 겹치지 않음";
    case "NOT_ON_VISIT_DAY":
      return "두 강좌가 함께 열리는 요일이 선택한 방문 요일에 없음";
    case "OUT_OF_WINDOW":
      return "선택한 방문 시간대를 벗어남";
    case "OVER_BUDGET":
      return "합산 수강료가 입력한 예산을 넘음";
    case "PERIOD_NO_OVERLAP":
      return "두 강좌의 운영기간이 겹치지 않음";
    default:
      return "조건이 맞지 않음";
  }
}
