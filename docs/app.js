// 화면 연결만 담당한다. 조합·충돌 계산은 모두 combine.js에 있다.
import { DEFAULTS, FILTER_CODES, evaluatePair, findCombos, sortPairs, reasonText } from "./combine.js";

const DAYS = ["월", "화", "수", "목", "금", "토"];
const PAGE = 30;
const CONCURRENT_CODES = ["PARENT_TOO_LONG", "HANDOFF_SHORT", "PICKUP_SHORT"];
// 이용자가 화면에서 바로 바꿀 수 있는 조건 때문에 걸린 사유.
const USER_CODES = ["NOT_ON_VISIT_DAY", "OUT_OF_WINDOW", "OVER_BUDGET"];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
));
const pad = (n) => String(n).padStart(2, "0");
const hm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const span = (c) => `${hm(c.start)}~${hm(c.end)}`;
const won = (n) => `${n.toLocaleString("ko-KR")}원`;

const state = {
  days: new Set(["월", "화", "수", "목", "금"]),
  from: 0,
  to: 1440,
  childId: "",
  categories: new Set(),
  budget: "",
  sort: "stay",
  tab: null, // 사용자가 고르기 전에는 결과가 있는 탭을 보여 준다
  shown: PAGE,
  opts: { ...DEFAULTS },
};

let data = null;

function parseBudget(text) {
  const digits = text.replace(/[,\s원]/g, "");
  if (!/^\d+$/.test(digits)) return null;
  return Number(digits);
}

function buildQuery() {
  return {
    visitDays: [...state.days],
    window: { from: state.from, to: state.to },
    childIds: state.childId ? [state.childId] : null,
    parentCategories: [...state.categories],
    budget: parseBudget(state.budget),
  };
}

/* ---------- 레인 시간표 ---------- */

function gapsOf(pair) {
  const { child, parent } = pair;
  if (pair.type === "concurrent") {
    return [
      { from: child.start, to: parent.start, label: `인계·준비 ${parent.start - child.start}분` },
      { from: parent.end, to: child.end, label: `맞이 ${child.end - parent.end}분` },
    ];
  }
  if (pair.type === "sequential") {
    const [a, b] = pair.order === "parentFirst" ? [parent, child] : [child, parent];
    return [{ from: a.end, to: b.start, label: `수업 사이 ${b.start - a.end}분` }];
  }
  return [];
}

function lanesHtml(pair) {
  const { child, parent } = pair;
  const lo = Math.floor(Math.min(child.start, parent.start) / 60) * 60;
  const hi = Math.ceil(Math.max(child.end, parent.end) / 60) * 60;
  const pct = (t) => ((t - lo) / (hi - lo)) * 100;
  const bar = (c, cls, who) => (
    `<div class="lane"><div class="bar ${cls}" style="left:${pct(c.start)}%;width:${pct(c.end) - pct(c.start)}%">`
    + `<small>${who}</small>${span(c)}</div></div>`
  );
  const step = hi - lo > 360 ? 120 : 60;
  const ticks = [];
  for (let t = lo; t <= hi; t += step) ticks.push(t);
  if (ticks[ticks.length - 1] !== hi) ticks.push(hi);
  const gaps = gapsOf(pair);
  const summary = `자녀 ${span(child)}, 보호자 ${span(parent)}${gaps.length ? `, ${gaps.map((g) => g.label).join(", ")}` : ""}`;
  return `<div class="lanes" role="img" aria-label="${esc(summary)}">
    <div class="lane-grid">
      ${ticks.slice(1, -1).map((t) => `<i class="hour-line" style="left:${pct(t)}%"></i>`).join("")}
      ${bar(child, "bar-child", "자녀")}
      <div class="rope">${gaps.map((g) => `<i class="gap" style="left:${pct(g.from)}%;width:${pct(g.to) - pct(g.from)}%"></i>`).join("")}</div>
      ${bar(parent, "bar-parent", "보호자")}
    </div>
    <div class="axis">${ticks.map((t) => `<span style="left:${pct(t)}%">${hm(t)}</span>`).join("")}</div>
    ${gaps.length ? `<div class="gap-notes">${gaps.map((g) => `<span>${esc(g.label)}</span>`).join("")}</div>` : ""}
  </div>`;
}

/* ---------- 조합 카드 ---------- */

function courseRow(c, who, cls, visitHasSat) {
  const badges = [];
  if (c.targetNote) badges.push(c.targetNote);
  if (visitHasSat && c.optionalDays.length) badges.push("토요일 운영 여부 원문 확인");
  const meta = [`${c.days.join("·")}요일`, c.category, c.cls];
  if (c.capacity) meta.push(`정원 ${c.capacity}명`);
  return `<li class="${cls}">
    <span class="who">${who}</span>
    <span class="cname">${esc(c.name)}</span>
    <span class="cprice">${won(c.price)}</span>
    <span class="cmeta">${span(c)}, ${esc(meta.join(", "))}${badges.map((b) => `<span class="badge">${esc(b)}</span>`).join("")}</span>
  </li>`;
}

function titleOf(pair) {
  if (pair.type === "concurrent") return "자녀 수업 중에 보호자 수업";
  return pair.order === "parentFirst" ? "보호자 수업 뒤에 자녀 수업" : "자녀 수업 뒤에 보호자 수업";
}

function cardHtml(pair) {
  const { child, parent } = pair;
  const visitHasSat = state.days.has("토");
  return `<article class="combo">
    <div class="combo-head">
      <h3 class="combo-title">${titleOf(pair)}</h3>
      <p class="combo-stay">시설에 머무는 시간 <strong>${pair.stay}분</strong></p>
    </div>
    ${lanesHtml(pair)}
    <ul class="combo-courses">
      ${courseRow(child, "자녀", "who-child", visitHasSat)}
      ${courseRow(parent, "보호자", "who-parent", visitHasSat)}
    </ul>
    <div class="combo-foot">
      <dl>
        <div><dt>함께 가는 요일</dt><dd>${esc(pair.commonDays.join(", "))}</dd></div>
        <div><dt>합산 수강료</dt><dd>${won(pair.totalPrice)}</dd></div>
      </dl>
      <a class="apply" href="${esc(child.link)}" target="_blank" rel="noopener">공식 수강신청 페이지 열기</a>
    </div>
  </article>`;
}

/* ---------- 결과 없음 ---------- */

function summaryList(items) {
  return `<ol>${items.map((s) => {
    // 대표 사례의 분 수치는 모든 쌍의 수업 길이가 같을 때만 쓴다.
    // 운영시간 전체가 적힌 자유이용 강좌(예: 헬스 06:00~21:50)의 분 수치는 수업 길이가 아니므로 쓰지 않는다.
    const exampleOk = s.uniform && s.example.parent.end - s.example.parent.start < 180;
    const ctx = s.code === "PARENT_TOO_LONG" && exampleOk ? { ...s.example, opts: state.opts } : { opts: state.opts };
    return `<li>${esc(reasonText(s.code, ctx))} <span>${s.count.toLocaleString("ko-KR")}쌍</span></li>`;
  }).join("")}</ol>`;
}

function satNote() {
  return state.days.has("토")
    ? "<p>괄호로 표기된 토요일은 운영 여부가 분명하지 않아 계산에 넣지 않았습니다. 공식 수강신청 페이지에서 확인하세요.</p>"
    : "";
}

function emptyHtml(tab, res) {
  if (res.counts.pairs === 0) {
    return `<div class="empty"><h3>비교할 강좌가 없습니다</h3><p>자녀 강좌나 보호자 종목을 다시 골라 보세요.</p></div>`;
  }
  if (tab === "concurrent") {
    const blockers = res.concurrentBlockers.slice(0, 3);
    const goSeq = res.sequential.length
      ? `<button type="button" class="go" data-go="sequential">앞뒤로 이어서 듣는 조합 ${res.sequential.length.toLocaleString("ko-KR")}건 보기</button>`
      : "";
    if (blockers.length) {
      return `<div class="empty">
        <h3>수업 중에 함께 들을 수 있는 조합이 없습니다</h3>
        <p>요일·시간대·예산이 맞는 조합을 모두 계산했지만, 아래 이유로 자녀 수업 시간 안에 보호자 수업이 들어가지 않습니다.</p>
        ${summaryList(blockers)}
        ${goSeq}
      </div>`;
    }
  }
  // 바꿀 수 있는 조건(요일·시간대·예산) 사유를 먼저, 그다음 이 탭에 해당하는 시간 사유, 마지막에 나머지.
  const timeCodes = (code) => !FILTER_CODES.includes(code) && (tab === "concurrent") === CONCURRENT_CODES.includes(code);
  const byUser = res.conflictSummary.filter((s) => USER_CODES.includes(s.code));
  const byTime = res.conflictSummary.filter((s) => timeCodes(s.code));
  const byOther = res.conflictSummary.filter((s) => FILTER_CODES.includes(s.code) && !USER_CODES.includes(s.code));
  const codes = [...byUser, ...byTime, ...byOther].slice(0, 3);
  const head = tab === "concurrent" ? "수업 중에 함께 들을 수 있는 조합이 없습니다" : "앞뒤로 이어서 들을 수 있는 조합이 없습니다";
  return `<div class="empty">
    <h3>${head}</h3>
    <p>후보 ${res.counts.pairs.toLocaleString("ko-KR")}쌍이 아래 이유로 제외됐습니다. ${byUser.length ? "방문 요일이나 시간대를 넓히거나 예산을 비워 보세요." : "자녀 강좌나 보호자 종목, 여유 시간 설정을 바꿔 보세요."}</p>
    ${summaryList(codes)}
    ${satNote()}
  </div>`;
}

/* ---------- 그리기 ---------- */

const TAB_DESC = {
  concurrent: () => `자녀 수업이 시작되고 ${state.opts.handoff}분 뒤부터 보호자 수업이 시작하고, 보호자 수업이 끝나고 ${state.opts.pickup}분 뒤에 자녀 수업이 끝나는 조합입니다.`,
  sequential: () => `자녀 수업 바로 앞이나 뒤에 보호자 수업을 이어 듣는 조합입니다. 두 수업 사이가 ${state.opts.seqGap}분 이상이고 시설에 머무는 시간이 ${state.opts.maxStay}분을 넘지 않습니다.`,
};

function render() {
  const res = findCombos(data.courses, buildQuery(), state.opts);
  const tab = state.tab || (res.concurrent.length || !res.sequential.length ? "concurrent" : "sequential");

  $("count-concurrent").textContent = res.concurrent.length.toLocaleString("ko-KR");
  $("count-sequential").textContent = res.sequential.length.toLocaleString("ko-KR");
  for (const btn of document.querySelectorAll(".tabs button")) {
    const on = btn.dataset.tab === tab;
    btn.setAttribute("aria-selected", String(on));
    btn.tabIndex = on ? 0 : -1;
  }
  $("panel").setAttribute("aria-labelledby", `tab-${tab}`);
  $("tab-desc").textContent = TAB_DESC[tab]();
  for (const btn of document.querySelectorAll("[data-sort]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.sort === state.sort));
  }

  const pairs = sortPairs(res[tab], state.sort);
  $("sortbar").hidden = pairs.length < 2;
  const sameStay = pairs.length > 1 && pairs.every((p) => p.stay === pairs[0].stay);
  $("sort-note").hidden = !sameStay;
  if (sameStay) {
    $("sort-note").textContent = `지금 조건에서는 모든 조합의 체류시간이 ${pairs[0].stay}분으로 같습니다. 체류시간순은 대상 확인이 필요 없는 조합을 먼저, 수강료순은 합산 수강료가 낮은 조합을 먼저 보여 줍니다.`;
  }
  if (!pairs.length) {
    $("panel").innerHTML = emptyHtml(tab, res);
    return;
  }
  const shown = pairs.slice(0, state.shown);
  const rest = pairs.length - shown.length;
  $("panel").innerHTML = shown.map(cardHtml).join("")
    + (rest > 0 ? `<button type="button" class="more" data-more>나머지 ${rest.toLocaleString("ko-KR")}건 중 ${Math.min(PAGE, rest)}건 더 보기</button>` : "");
}

function update(patch) {
  Object.assign(state, patch, { shown: PAGE });
  render();
}

/* ---------- 입력 만들기 ---------- */

function chip(label, pressed, attrs) {
  return `<button type="button" class="chip" aria-pressed="${pressed}" ${attrs}>${label}</button>`;
}

function initControls() {
  $("days").innerHTML = DAYS.map((d) => chip(d, state.days.has(d), `data-day="${d}" aria-label="${d}요일"`)).join("");

  const lo = Math.floor(Math.min(...data.courses.map((c) => c.start)) / 60);
  const hi = Math.ceil(Math.max(...data.courses.map((c) => c.end)) / 60);
  state.from = lo * 60;
  state.to = hi * 60;
  const hours = [];
  for (let h = lo; h <= hi; h += 1) hours.push(h);
  $("from").innerHTML = hours.slice(0, -1).map((h) => `<option value="${h * 60}">${pad(h)}:00</option>`).join("");
  $("to").innerHTML = hours.slice(1).map((h) => `<option value="${h * 60}">${pad(h)}:00</option>`).join("");
  $("from").value = String(state.from);
  $("to").value = String(state.to);

  const children = data.courses.filter((c) => c.role === "child")
    .sort((a, b) => a.start - b.start || a.name.localeCompare(b.name, "ko"));
  const groups = new Map();
  for (const c of children) {
    const key = c.cls === "어린이" ? `어린이 ${c.category}` : `${c.cls} ${c.category}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  $("child").innerHTML = `<option value="">자녀 강좌 전체 (${children.length}개)</option>`
    + [...groups].map(([label, list]) => (
      `<optgroup label="${esc(label)}">${list.map((c) => (
        `<option value="${esc(c.id)}">${esc(c.name)}, ${span(c)}, ${won(c.price)}</option>`
      )).join("")}</optgroup>`
    )).join("");

  const counts = new Map();
  for (const c of data.courses) if (c.role === "parent") counts.set(c.category, (counts.get(c.category) || 0) + 1);
  $("categories").innerHTML = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko"))
    .map(([name, n]) => chip(`${esc(name)}<span class="n">${n}</span>`, false, `data-category="${esc(name)}"`)).join("");

  for (const [id, key] of [["handoff", "handoff"], ["pickup", "pickup"], ["gap", "seqGap"]]) {
    const input = $(`opt-${id}`);
    input.value = String(state.opts[key]);
    $(`out-${id}`).textContent = `${state.opts[key]}분`;
    input.addEventListener("input", () => {
      state.opts = { ...state.opts, [key]: Number(input.value) };
      $(`out-${id}`).textContent = `${input.value}분`;
      update({});
    });
  }
}

function bindEvents() {
  $("days").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-day]");
    if (!btn) return;
    const day = btn.dataset.day;
    if (state.days.has(day)) state.days.delete(day); else state.days.add(day);
    btn.setAttribute("aria-pressed", String(state.days.has(day)));
    update({});
  });
  $("categories").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-category]");
    if (!btn) return;
    const name = btn.dataset.category;
    if (state.categories.has(name)) state.categories.delete(name); else state.categories.add(name);
    btn.setAttribute("aria-pressed", String(state.categories.has(name)));
    update({});
  });
  $("from").addEventListener("change", () => {
    const from = Number($("from").value);
    if (from >= state.to) { state.to = from + 60; $("to").value = String(state.to); }
    update({ from });
  });
  $("to").addEventListener("change", () => {
    const to = Number($("to").value);
    if (to <= state.from) { state.from = to - 60; $("from").value = String(state.from); }
    update({ to });
  });
  $("child").addEventListener("change", () => update({ childId: $("child").value }));
  $("budget").addEventListener("input", () => update({ budget: $("budget").value }));

  const tabs = [...document.querySelectorAll(".tabs button")];
  for (const btn of tabs) {
    btn.addEventListener("click", () => update({ tab: btn.dataset.tab }));
    btn.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const next = tabs[(tabs.indexOf(btn) + 1) % tabs.length];
      next.focus();
      update({ tab: next.dataset.tab });
    });
  }
  for (const btn of document.querySelectorAll("[data-sort]")) {
    btn.addEventListener("click", () => update({ sort: btn.dataset.sort }));
  }
  $("panel").addEventListener("click", (e) => {
    if (e.target.closest("[data-more]")) { state.shown += PAGE; render(); return; }
    const go = e.target.closest("[data-go]");
    if (go) { update({ tab: go.dataset.go }); $("tab-sequential").focus(); }
  });
}

/* ---------- 계산 원리(가상 예시) ---------- */

function renderExamples() {
  const any = { visitDays: [], window: null, childIds: null, parentCategories: null, budget: null };
  const mk = (role, start, end) => ({
    start, end, days: ["월", "수", "금"], optionalDays: [], price: 0, role,
    periodFrom: "2026-12-01", periodTo: null,
  });
  const cases = [
    [mk("child", 960, 1020), mk("parent", 970, 1010)],
    [mk("child", 960, 1020), mk("parent", 960, 1020)],
    [mk("child", 960, 1020), mk("parent", 990, 1050)],
  ];
  $("examples").innerHTML = cases.map(([child, parent]) => {
    const r = { ...evaluatePair(child, parent, any, DEFAULTS), child, parent };
    const ok = r.type === "concurrent";
    const reasons = r.reasons.filter((code) => ["HANDOFF_SHORT", "PICKUP_SHORT"].includes(code));
    return `<article class="example">
      <div class="example-head">
        <span class="tag-fake">가상 예시</span>
        <span class="verdict ${ok ? "ok" : "no"}">${ok ? "성립" : "불성립"}</span>
      </div>
      <p class="example-times">자녀 ${span(child)}, 보호자 ${span(parent)}</p>
      ${lanesHtml(r)}
      ${reasons.length ? `<ul>${reasons.map((code) => `<li>${esc(reasonText(code, { child, parent, opts: DEFAULTS }))}</li>`).join("")}</ul>` : ""}
    </article>`;
  }).join("");
}

/* ---------- 시작 ---------- */

function renderBasis() {
  const { meta } = data;
  const [year, month] = meta.month.split("-");
  const basis = `${year}년 ${Number(month)}월에 운영되는 강좌 ${meta.counts.active}개 기준 (자녀 강좌 ${meta.counts.child}개, 보호자 강좌 ${meta.counts.parent}개), 공공데이터포털 ${meta.portalUpdated} 수정본`;
  $("basis").textContent = basis;
  $("source-basis").textContent = `파일명 ${meta.fileName}, 원본 ${meta.counts.raw.toLocaleString("ko-KR")}행 가운데 ${year}년 ${Number(month)}월 운영 강좌 ${meta.counts.active}개 사용.`;
}

async function main() {
  try {
    const response = await fetch("data/courses.json");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
  } catch (err) {
    $("basis").textContent = "강좌 데이터를 불러오지 못했습니다.";
    $("panel").innerHTML = `<div class="load-error">강좌 데이터를 불러오지 못했습니다. 새로고침해 주세요. (${esc(err.message)})</div>`;
    return;
  }
  renderBasis();
  initControls();
  bindEvents();
  renderExamples();
  render();
}

main();
