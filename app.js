"use strict";

const GITHUB_REPO_URL = "https://github.com/Badkido/btc-cycle-dashboard";
const FETCH_TIMEOUT_MS = 8000;
const DAY = 86400000;

/* ---------------- 格式化 ---------------- */
const fmtUSD = (v, digits = 0) =>
  v == null ? "—" : "$" + Number(v).toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
const fmtInt = (v) => (v == null ? "—" : Number(v).toLocaleString("en-US", { maximumFractionDigits: 0 }));
const fmtUSDCompact = (v) =>
  v == null ? "—" : (v < 0 ? "-$" : "$") + Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(Math.abs(v));
const fmtPct = (v, digits = 1) => (v == null ? "—" : (v * 100).toFixed(digits) + "%");
const fmtPctSigned = (v, digits = 1) => (v == null ? "—" : (v >= 0 ? "+" : "") + (v * 100).toFixed(digits) + "%");
const fmtBTC = (v) => (v == null ? "—" : Number(v).toLocaleString("en-US", { maximumFractionDigits: 0 }) + " BTC");
const fmtDate = (ms) => new Date(ms).toISOString().slice(5, 10).replace("-", "/");

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

/* 判断用文字，不用信号灯：积极 / 中性 / 警惕 / 注意 */
const STATE_WORD = {
  "deep-green": ["积极", "up"],
  green: ["积极", "up"],
  neutral: ["中性", "mid"],
  signal: ["注意", "mid"],
  orange: ["警惕", "down"],
  red: ["警惕", "down"],
};
function setStatus(id, word, tone) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = word;
  el.className = "status " + (tone || "mid");
}
function setDot(id, state) {
  const [w, t] = STATE_WORD[state] || STATE_WORD.neutral;
  setStatus(id, w, t);
}

function setAsof(id, asof, stale) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = asof ? `截至 ${asof}` : "暂无数据";
  if (stale) {
    const s = document.createElement("span");
    s.className = "stale";
    s.textContent = " · 陈旧";
    el.appendChild(s);
  }
}

/* ---------------- 取数 ---------------- */
async function fetchWithTimeout(url, opts = {}, timeout = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(id);
  }
}

// 现货行情：主站失败时用 Binance 官方行情镜像
const SPOT_HOSTS = ["https://api.binance.com", "https://data-api.binance.vision"];
async function fetchSpot(path) {
  let err;
  for (const h of SPOT_HOSTS) {
    try {
      return await fetchWithTimeout(h + path);
    } catch (e) {
      err = e;
    }
  }
  throw err;
}

async function loadDataJson() {
  try {
    const res = await fetch("./data.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (e) {
    console.error("data.json load failed", e);
    return null;
  }
}

/* ---------------- 图表（Chart.js，颜色跟随页面的浅色 / 深色） ---------------- */
function theme() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  return { fg: v("--fg"), muted: v("--muted"), line: v("--line"), bg: v("--bg"), ok: v("--ok"), bad: v("--bad"), mono: v("--mono") };
}
function alpha(color, a) {
  // #rrggbb → rgba
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

const chartInstances = new Map();
function destroyChart(id) {
  const c = chartInstances.get(id);
  if (c) {
    c.destroy();
    chartInstances.delete(id);
  }
}

function tooltip(t, extra = {}) {
  return {
    enabled: true,
    mode: "index",
    intersect: false,
    backgroundColor: t.bg,
    borderColor: t.line,
    borderWidth: 1,
    padding: 6,
    titleColor: t.muted,
    titleFont: { family: t.mono, size: 11, weight: "normal" },
    bodyColor: t.fg,
    bodyFont: { family: t.mono, size: 12 },
    boxWidth: 8,
    boxHeight: 8,
    ...extra,
  };
}

function drawSparkline(canvasId, history, formatValue = null) {
  destroyChart(canvasId);
  const canvas = document.getElementById(canvasId);
  if (!canvas || !window.Chart || !history || history.length < 2) return;
  const t = theme();
  const chart = new Chart(canvas, {
    type: "line",
    data: {
      labels: history.map((h) => h[0]),
      datasets: [{ data: history.map((h) => h[1]), borderColor: t.fg, borderWidth: 1.25, pointRadius: 0, pointHoverRadius: 3, pointHoverBackgroundColor: t.fg, tension: 0.4, cubicInterpolationMode: "monotone" }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { intersect: false, mode: "index" },
      plugins: {
        legend: { display: false },
        tooltip: tooltip(t, { displayColors: false, callbacks: { label: (ctx) => (formatValue ? formatValue(ctx.parsed.y) : ctx.parsed.y) } }),
      },
      scales: { x: { display: false }, y: { display: false } },
    },
  });
  chartInstances.set(canvasId, chart);
}

// series: [{ label, data, color, dashed, width, format }]
const isDecade = (v) => v >= 1 && Math.abs(Math.log10(v) - Math.round(Math.log10(v))) < 1e-6;
const decadeTick = (fmt) => (v) => (isDecade(v) ? fmt(v) : "");

function drawMultiLineChart(canvasId, labels, series, formatValue = null, tickFmt = (v) => v, logScale = true) {
  destroyChart(canvasId);
  const canvas = document.getElementById(canvasId);
  if (!canvas || !window.Chart || !labels || labels.length < 2) return;
  const t = theme();
  const chart = new Chart(canvas, {
    type: "line",
    data: {
      labels,
      datasets: series.map((s) => ({
        label: s.label,
        data: s.data,
        borderColor: s.color,
        backgroundColor: s.color,
        borderWidth: s.width || 1.25,
        borderDash: s.dashed ? [4, 3] : undefined,
        pointRadius: 0,
        pointHoverRadius: 3,
        tension: 0.4, cubicInterpolationMode: "monotone",
        spanGaps: true,
      })),
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { intersect: false, mode: "index" },
      plugins: {
        legend: { display: false },
        tooltip: tooltip(t, {
          filter: (item) => item.parsed.y != null,
          callbacks: {
            label: (ctx) => {
              const fmt = series[ctx.datasetIndex].format || formatValue;
              return `${ctx.dataset.label}: ${fmt ? fmt(ctx.parsed.y) : ctx.parsed.y}`;
            },
          },
        }),
      },
      scales: {
        x: { display: false },
        y: {
          type: logScale ? "logarithmic" : "linear",
          position: "right",
          border: { display: false },
          grid: { color: logScale ? (ctx) => (isDecade(ctx.tick?.value) ? t.line : "transparent") : t.line },
          ticks: { color: t.muted, font: { family: t.mono, size: 10 }, autoSkip: false, callback: logScale ? decadeTick(tickFmt) : tickFmt },
        },
      },
    },
  });
  chartInstances.set(canvasId, chart);
}

// 短线趋势图：线性纵轴，显示日期，门槛用虚线
function drawTrend(canvasId, labels, series, fmtY) {
  destroyChart(canvasId);
  const canvas = document.getElementById(canvasId);
  if (!canvas || !window.Chart || !labels || labels.length < 2) return;
  const t = theme();
  const tick = { color: t.muted, font: { family: t.mono, size: 10 } };
  const chart = new Chart(canvas, {
    type: "line",
    data: {
      labels,
      datasets: series.map((s) => ({
        label: s.label,
        data: s.data,
        borderColor: s.color,
        backgroundColor: s.color,
        borderWidth: s.width || 1.25,
        borderDash: s.dashed ? [4, 3] : undefined,
        pointRadius: 0,
        pointHoverRadius: s.dashed ? 0 : 3,
        tension: 0.4,
        cubicInterpolationMode: "monotone",
        spanGaps: true,
      })),
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { intersect: false, mode: "index" },
      plugins: {
        legend: { display: false },
        tooltip: tooltip(t, { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${fmtY(ctx.parsed.y)}` } }),
      },
      scales: {
        x: { grid: { display: false }, border: { color: t.line }, ticks: { ...tick, maxTicksLimit: 5, maxRotation: 0 } },
        y: { position: "right", border: { display: false }, grid: { color: t.line }, ticks: { ...tick, maxTicksLimit: 5, callback: fmtY } },
      },
    },
  });
  chartInstances.set(canvasId, chart);
}

function legend(id, series) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = "";
  series.forEach((s) => {
    const span = document.createElement("span");
    const i = document.createElement("i");
    if (s.dashed) i.className = "dash";
    i.style.color = s.color;
    span.appendChild(i);
    span.appendChild(document.createTextNode(s.label));
    el.appendChild(span);
  });
}

/* ============================================================
 * 短线结构
 * ============================================================ */
// Binance K 线字段：[0]开盘时间 [1]开 [2]高 [3]低 [4]收 [6]收盘时间 [7]成交额(USDT) [10]主动买入成交额
const K = (r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], ct: r[6], qv: +r[7], tb: +r[10] });

const RULE = {
  window: 30, // 在最近 30 根日线里找近期低点
  preHigh: 20, // 低点之前 20 天里的高点 = 这段下跌的起点
  minDrop: 0.15, // 跌幅不到 15% 不算急跌，规则不适用
  volX: 1.5, // 成交额倍数门槛
  taker: 0.5, // 现货主动买入占比门槛
  flatPrice: 0.01, // 价格 3 日变化在 ±1% 内视为横盘
  flatOi: 0.015, // 持仓 3 日变化在 ±1.5% 内视为持平
};

function shortTermCompute(dailyRaw, h4Raw, oiHist, oiLive, takerHist) {
  const now = Date.now();
  const all = dailyRaw.map(K);
  const D = all.filter((k) => k.ct < now); // 只用已收盘日线
  const n = D.length;
  const last = D[n - 1];

  // 成交额倍数：最近一根已收盘日线 / 之前 30 日中位数（用中位数，避免投降日的巨量把基准抬高）
  const prev30 = D.slice(n - 31, n - 1).map((k) => k.qv).sort((a, b) => a - b);
  const med30 = (prev30[(prev30.length - 1) >> 1] + prev30[prev30.length >> 1]) / 2;
  const volX = last.qv / med30;

  // 现货主动买入占比（7 日合计）
  const w7 = D.slice(n - 7);
  const taker7 = w7.reduce((s, k) => s + k.tb, 0) / w7.reduce((s, k) => s + k.qv, 0);

  // 近期低点、下跌起点、反弹高点、短线支撑
  let iL = n - RULE.window;
  for (let i = n - RULE.window; i < n; i++) if (D[i].l < D[iL].l) iL = i;
  const low = D[iL];
  const pre = D.slice(Math.max(0, iL - RULE.preHigh), iL + 1);
  const preHigh = Math.max(...pre.map((k) => k.h));
  const drop = 1 - low.l / preHigh;
  const afterLow = D.slice(iL + 1, n - 1); // 低点之后、最近一根之前
  const reboundHigh = afterLow.length ? Math.max(...afterLow.map((k) => k.h)) : null;
  const supWin = D.slice(Math.max(iL + 1, n - 3), n - 1); // 前两根日线（不含低点当天）
  const support = supWin.length ? Math.min(...supWin.map((k) => k.l)) : low.l;

  // 反弹性质：近 3 日价格变化 × 未平仓量（BTC 计）变化
  let nature = null;
  let oiTrend = null;
  if (oiHist?.length && h4Raw?.length) {
    const t0 = +oiHist[0].timestamp;
    const oi0 = +oiHist[0].sumOpenInterest;
    const oi1 = oiLive ?? +oiHist[oiHist.length - 1].sumOpenInterest;
    const h4 = h4Raw.map(K);
    const k0 = h4.find((k) => k.t >= t0) || h4[0];
    const p0 = k0.o;
    const p1 = h4[h4.length - 1].c;
    const dp = p1 / p0 - 1;
    const doi = oi1 / oi0 - 1;
    // 同一窗口的主动买卖：现货看主动买入占比，合约看主动买卖比（主动买量 ÷ 主动卖量）
    const w = h4.filter((k) => k.t >= t0);
    const spotShare = w.length ? w.reduce((s, k) => s + k.tb, 0) / w.reduce((s, k) => s + k.qv, 0) : null;
    const tw = (takerHist || []).filter((x) => +x.timestamp >= t0);
    const futRatio = tw.length ? tw.reduce((s, x) => s + +x.buyVol, 0) / tw.reduce((s, x) => s + +x.sellVol, 0) : null;
    const spotBuy = spotShare != null && spotShare >= RULE.taker;
    const futBuy = futRatio != null && futRatio > 1;
    const pUp = dp > RULE.flatPrice, pDn = dp < -RULE.flatPrice;
    const oUp = doi > RULE.flatOi, oDn = doi < -RULE.flatOi;
    let label, tone;
    if (pUp && oDn) [label, tone] = ["空头平仓", "mid"];
    else if (pUp && oUp) [label, tone] = ["新资金进场", "up"];
    // 持仓持平时，看是哪边在主动买：现货占比 ≥ 50% 才算现货推动
    else if (pUp) [label, tone] = spotBuy ? ["现货推动", "up"] : futBuy ? ["合约换手", "mid"] : ["持仓持平", "mid"];
    else if (pDn && oUp) [label, tone] = ["新开空单", "down"];
    else if (pDn && oDn) [label, tone] = ["多头离场", "down"];
    else if (pDn) [label, tone] = !spotBuy && spotShare != null ? ["现货抛售", "down"] : futRatio != null && !futBuy ? ["合约抛售", "down"] : ["持仓持平", "mid"];
    else [label, tone] = ["横盘", "mid"];
    nature = { label, tone, dp, doi, price: p1, spotShare, futRatio };

    const hh = (ts) => {
      const d = new Date(ts);
      return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:00`;
    };
    const pts = oiHist
      .map((o) => {
        const ts = +o.timestamp;
        const k = h4.find((x) => x.t === ts);
        return k ? { lab: hh(ts), p: k.o, oi: +o.sumOpenInterest } : null;
      })
      .filter(Boolean);
    if (oiLive != null) pts.push({ lab: "现在", p: p1, oi: oi1 });
    oiTrend = { labels: pts.map((x) => x.lab), price: pts.map((x) => x.p / p0 - 1), oi: pts.map((x) => x.oi / oi0 - 1) };
  }

  const cond = (ok, over) => (over ? 2 : ok ? 1 : 0); // 0 未实现 / 1 实现 / 2 超过
  const rows = [
    {
      name: "收盘站上反弹高点",
      calc: "最近一根已收盘日线的收盘价，对比低点之后的最高价（不含最近一天）",
      cur: fmtInt(last.c),
      req: reboundHigh != null ? "> " + fmtInt(reboundHigh) : "—",
      res: reboundHigh == null ? 0 : cond(last.c > reboundHigh, last.c > reboundHigh * 1.03),
      why: "买家愿意在更高价位接手，反弹结构被确认",
    },
    {
      name: "成交额倍数",
      calc: "昨日现货成交额 ÷ 前 30 日成交额中位数",
      cur: volX.toFixed(2) + " 倍",
      req: "≥ " + RULE.volX + " 倍",
      res: cond(volX >= RULE.volX, volX >= 2),
      why: "突破要有量；缩量上涨 = 没有新资金认可这个价位",
    },
    {
      name: "现货主动买入占比",
      calc: "近 7 日现货主动买入成交额 ÷ 总成交额",
      cur: fmtPct(taker7),
      req: "≥ " + RULE.taker * 100 + "%",
      res: cond(taker7 >= RULE.taker, taker7 >= 0.53),
      why: "低于 50% = 现货买家没有主动追价，反弹不是现货推动",
    },
    {
      name: "反弹性质",
      calc: "近 3 日价格变化 vs 合约未平仓量（按 BTC 计）变化。持仓变化在 ±1.5% 以内算持平，这时再看同一窗口的主动买卖：现货主动买入占比 ≥ 50% = 现货推动；否则合约主动买卖比 > 1 = 合约换手（有人新开多、有人平空，没有新增杠杆）",
      cur: nature ? `${nature.label}（价 ${fmtPctSigned(nature.dp)} / 持仓 ${fmtPctSigned(nature.doi)}）` : "暂不可用",
      req: "价涨且持仓升",
      res: nature ? cond(nature.dp > RULE.flatPrice && nature.doi > RULE.flatOi, nature.dp > RULE.flatPrice && nature.doi > 0.05) : 0,
      why: "空头平仓的买盘平完就没了；持仓上升才是新资金进场",
      extra: nature && (nature.spotShare != null || nature.futRatio != null)
        ? `主动买卖（同一 3 日窗口）：现货主动买入 ${nature.spotShare != null ? fmtPct(nature.spotShare) : "—"}，合约主动买卖比 ${nature.futRatio != null ? nature.futRatio.toFixed(2) : "—"}。用来分清持仓持平时，是现货还是合约在推价格`
        : null,
    },
  ];
  const weak = last.c < support && volX >= RULE.volX;
  rows.push({
    name: "转弱：放量跌破支撑",
    calc: "收盘价对比前两根日线的最低点（不含低点当天），且成交额倍数 ≥ " + RULE.volX,
    cur: fmtInt(last.c),
    req: "< " + fmtInt(support) + " 且放量",
    res: cond(weak, weak && last.c < support * 0.97),
    why: "卖压回来了，大概率回测近期低点",
    risk: true,
  });

  let state;
  if (drop < RULE.minDrop) state = { word: "无急跌", tone: "mid", why: `近 30 日最大跌幅 ${fmtPct(drop, 0)}，不到 ${RULE.minDrop * 100}%，这组规则不适用` };
  else if (iL >= n - 2) state = { word: "仍在下跌", tone: "down", why: `近期低点 ${fmtInt(low.l)} 出现在最近两根日线里` };
  else if (rows[0].res && rows[1].res && rows[2].res) state = { word: "企稳", tone: "up", why: "放量站上反弹高点，现货主动买盘接手" };
  else if (weak) state = { word: "转弱", tone: "down", why: `放量跌破短线支撑 ${fmtInt(support)}` };
  else {
    const miss = rows.slice(0, 3).filter((c) => !c.res).map((c) => c.name);
    state = { word: "止跌，未企稳", tone: "mid", why: "未满足：" + miss.join("、") };
  }

  // 趋势：每天按同样口径重算
  const median = (a) => {
    const s = [...a].sort((x, y) => x - y);
    return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
  };
  const span = Math.max(0, Math.min(30, n - 31));
  const idx = Array.from({ length: span }, (_, j) => n - span + j);
  const trend = {
    labels: idx.map((i) => fmtDate(D[i].t)),
    close: idx.map((i) => D[i].c),
    volX: idx.map((i) => D[i].qv / median(D.slice(i - 30, i).map((k) => k.qv))),
    taker: idx.map((i) => {
      const w = D.slice(i - 6, i + 1);
      return w.reduce((s, k) => s + k.tb, 0) / w.reduce((s, k) => s + k.qv, 0);
    }),
    oi: oiTrend,
  };

  const livePrice = h4Raw?.length ? +h4Raw[h4Raw.length - 1][4] : null;
  return { trend, D, last, volX, taker7, low, iL, preHigh, drop, reboundHigh, support, nature, rows, state, livePrice };
}

const RES_WORD = ["未实现", "实现", "超过"];

function renderShortTermCharts(r) {
  const tr = r.trend;
  if (!tr) return;
  const t = theme();
  const flat = (v) => tr.labels.map(() => v);
  const draw = (cid, lid, labels, series, fmt) => {
    drawTrend(cid, labels, series, fmt);
    legend(lid, series);
  };

  const sp = [{ label: "收盘价", data: tr.close, color: t.fg, width: 1.5 }];
  if (r.reboundHigh != null) sp.push({ label: "反弹高点（企稳线）", data: flat(r.reboundHigh), color: t.ok, dashed: true });
  sp.push({ label: "支撑（转弱线）", data: flat(r.support), color: t.bad, dashed: true });
  draw("st-c-price", "lg-st-price", tr.labels, sp, (v) => fmtInt(v));

  draw("st-c-vol", "lg-st-vol", tr.labels, [
    { label: "成交额倍数", data: tr.volX, color: t.fg, width: 1.5 },
    { label: "门槛 " + RULE.volX + " 倍", data: flat(RULE.volX), color: t.muted, dashed: true },
  ], (v) => v.toFixed(1) + "倍");

  draw("st-c-taker", "lg-st-taker", tr.labels, [
    { label: "主动买入占比（7 日）", data: tr.taker, color: t.fg, width: 1.5 },
    { label: "门槛 50%", data: flat(RULE.taker), color: t.muted, dashed: true },
  ], (v) => fmtPct(v, 1));

  if (tr.oi) {
    draw("st-c-oi", "lg-st-oi", tr.oi.labels, [
      { label: "价格", data: tr.oi.price, color: t.fg, width: 1.5 },
      { label: "未平仓量（BTC）", data: tr.oi.oi, color: t.muted, width: 1.5 },
    ], (v) => fmtPctSigned(v, 1));
  }
}

function renderShortTerm(r) {
  setStatus("st-status", r.state.word, r.state.tone);

  setText(
    "st-context",
    `这段急跌：起点 ${fmtInt(r.preHigh)} → 低点 ${fmtInt(r.low.l)}（${fmtDate(r.low.t)}），跌 ${fmtPct(r.drop, 0)}。最近收盘 ${fmtInt(r.last.c)}（${fmtDate(r.last.t)}）。${r.state.why}。`
  );

  // 每张趋势图：标题旁放结果，图下放计算方式和意义
  const GROUPS = [["price", [0, 4]], ["vol", [1]], ["taker", [2]], ["oi", [3]]];
  GROUPS.forEach(([id, idx]) => {
    const head = document.getElementById("st-r-" + id);
    const kv = document.getElementById("st-k-" + id);
    const notes = document.getElementById("st-n-" + id);
    if (!head || !kv || !notes) return;
    head.textContent = "";
    kv.textContent = "";
    notes.textContent = "";
    const multi = idx.length > 1;
    const tag = (c) => (multi ? (c.risk ? "转弱" : "企稳") : "");
    const pair = (k, v) => {
      const d = document.createElement("span");
      const l = document.createElement("span");
      l.className = "lab";
      l.textContent = k;
      const n = document.createElement("span");
      n.className = "num";
      n.textContent = v;
      d.append(l, n);
      kv.appendChild(d);
    };
    pair("现在", r.rows[idx[0]].cur);
    const det = document.createElement("details");
    det.className = "st-calc";
    const sum = document.createElement("summary");
    sum.textContent = "计算方式";
    det.appendChild(sum);
    idx.forEach((i, j) => {
      const c = r.rows[i];
      if (j) head.appendChild(document.createTextNode(" · "));
      const s = document.createElement("span");
      s.className = "status " + (c.res ? (c.risk ? "down" : "up") : "mid");
      s.textContent = (multi ? tag(c) + " " : "") + RES_WORD[c.res];
      head.appendChild(s);
      pair(multi ? tag(c) + "线" : "观察", c.req);
      const p = document.createElement("p");
      p.className = "st-why";
      p.textContent = (multi ? tag(c) + "：" : "") + c.why;
      notes.appendChild(p);
      if (c.extra) {
        const x = document.createElement("p");
        x.className = "st-why";
        x.textContent = c.extra;
        notes.appendChild(x);
      }
      const q = document.createElement("p");
      q.textContent = (multi ? c.name + "：" : "") + c.calc;
      det.appendChild(q);
    });
    notes.appendChild(det);
  });

  renderShortTermCharts(r);

  const nowStr = new Date().toLocaleString("zh-CN", { hour12: false });
  setText("st-asof", `取数 ${nowStr} · Binance 现货日线 / 4 小时线、合约未平仓量和主动买卖比 · 日线按 UTC 0 点（台北早上 8 点）收盘 · 浏览器实时计算`);
}

async function loadShortTerm(oiLive) {
  const [daily, h4, oiHist, takerHist] = await Promise.all([
    fetchSpot("/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=60"),
    fetchSpot("/api/v3/klines?symbol=BTCUSDT&interval=4h&limit=20"),
    fetchWithTimeout("https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=4h&limit=19").catch((e) => {
      console.warn("OI history failed", e);
      return null;
    }),
    fetchWithTimeout("https://fapi.binance.com/futures/data/takerlongshortRatio?symbol=BTCUSDT&period=4h&limit=19").catch((e) => {
      console.warn("taker ratio failed", e);
      return null;
    }),
  ]);
  return shortTermCompute(daily, h4, oiHist, oiLive, takerHist);
}

function shortTermFailed(e) {
  console.error("short-term failed", e);
  setStatus("st-status", "暂不可用", "mid");
  setText("st-view", "Binance 行情获取失败（网络或地区限制），短线状态暂不可用。");
  const card = document.getElementById("st-card");
  const p = document.createElement("p");
  p.className = "fail";
  p.textContent = "Binance 行情获取失败，刷新重试；若在受限地区，需要换网络。";
  card.insertBefore(p, card.querySelector(".st-grid"));
}

/* ============================================================
 * 1 · 估值 / 成本
 * ============================================================ */
function renderMvrvZ(data) {
  const f = data?.mvrv_z;
  if (!f || f.value == null) {
    setText("val-mvrv-z", "—");
    setDot("dot-mvrv-z", "neutral");
    setAsof("asof-mvrv-z", null, true);
    return;
  }
  const z = f.value;
  setText("val-mvrv-z", z.toFixed(2));
  setText("sub-mvrv-z", f.extra?.mvrv_ratio != null ? `${f.extra.mvrv_ratio.toFixed(2)}x` : "—");
  setAsof("asof-mvrv-z", f.asof, f.stale);
  let state = "neutral";
  if (z < 0) state = "deep-green";
  else if (z < 2) state = "green";
  else if (z < 4) state = "neutral";
  else if (z < 6) state = "orange";
  else state = "red";
  setDot("dot-mvrv-z", state);
  drawSparkline("spark-mvrv-z", f.extra?.history || [], (v) => `Z = ${v.toFixed(2)}`);
}

function renderCostBasis(data) {
  const price = data?.price?.value;
  const realized = data?.realized_price?.value;
  const ma200w = data?.ma_200w?.value;
  setText("val-price-cb", fmtUSD(price));
  setText("val-realized", fmtUSD(realized));
  setText("val-200w", fmtUSD(ma200w));
  const asof = data?.price?.asof || data?.realized_price?.asof;
  const stale = !!(data?.price?.stale || data?.realized_price?.stale || data?.ma_200w?.stale);
  setAsof("asof-cost-basis", asof, stale);
  if (price == null || realized == null || ma200w == null) {
    setDot("dot-cost-basis", "neutral");
    return;
  }
  const floor = Math.max(realized, ma200w);
  let state = "neutral";
  if (price < Math.min(realized, ma200w)) state = "deep-green";
  else if (price < floor * 1.1) state = "green";
  setDot("dot-cost-basis", state);

  const lo = Math.min(price, realized, ma200w) * 0.8;
  const hi = Math.max(price, realized, ma200w) * 1.15;
  const pos = (v) => Math.max(2, Math.min(98, ((v - lo) / (hi - lo)) * 100));
  [["marker-price", price], ["marker-realized", realized], ["marker-200w", ma200w]].forEach(([id, v]) => {
    const el = document.getElementById(id);
    if (el) el.style.left = pos(v) + "%";
  });
}

function renderCostBasisHistory(data) {
  const h = data?.cost_basis_history?.extra;
  if (!h || !h.dates || h.dates.length < 2) {
    destroyChart("spark-cost-basis");
    return;
  }
  const t = theme();
  const series = [
    { label: "现价（周）", data: h.price, color: t.fg, width: 1.5 },
    { label: "实现价", data: h.realized_price, color: t.muted },
    { label: "200 周线", data: h.ma_200w, color: t.muted, dashed: true },
  ];
  drawMultiLineChart("spark-cost-basis", h.dates, series, (v) => fmtUSD(v), fmtUSDCompact);
  legend("legend-cost-basis", series);
}

function renderLthSthMvrv(data) {
  const f = data?.lth_sth_mvrv_history;
  const h = f?.extra;
  const last = (arr) => (arr?.length ? arr[arr.length - 1] : null);
  const lthLast = last(h?.lth_mvrv);
  const sthLast = last(h?.sth_mvrv);
  const ratioLast = last(h?.ratio) ?? (lthLast != null && sthLast ? lthLast / sthLast : null);
  setText("val-lth-mvrv", lthLast != null ? `${lthLast.toFixed(2)}x` : "—");
  setText("val-sth-mvrv", sthLast != null ? `${sthLast.toFixed(2)}x` : "—");
  setText("val-lth-sth-ratio", ratioLast != null ? ratioLast.toFixed(2) : "—");
  setAsof("asof-lth-sth", f?.asof, f?.stale);
  setText("src-lth-sth", f?.source === "checkonchain" ? "checkonchain（每日抓取）" : f?.source ? `${f.source}（延迟约 7 天）` : "—");

  if (!h || !h.dates || h.dates.length < 2) {
    destroyChart("spark-lth-sth");
    setDot("dot-lth-sth", "neutral");
    return;
  }
  const t = theme();
  const ratioSeries = h.ratio || h.lth_mvrv.map((l, i) => (l != null && h.sth_mvrv[i] ? l / h.sth_mvrv[i] : null));
  const series = [
    { label: "LTH-MVRV", data: h.lth_mvrv, color: alpha(t.muted, 0.7) },
    { label: "STH-MVRV", data: h.sth_mvrv, color: alpha(t.muted, 0.7), dashed: true },
    { label: "LTH/STH 比值", data: ratioSeries, color: t.fg, width: 2, format: (v) => v.toFixed(2) },
  ];
  drawMultiLineChart("spark-lth-sth", h.dates, series, (v) => `${v.toFixed(2)}x`, (v) => String(v));
  legend("legend-lth-sth", series);

  // 熊底比值稳定在 0.8–0.9；顶部逐轮下降，所以只用低端做判断
  let state = "neutral";
  if (ratioLast != null) {
    if (ratioLast < 1.2) state = "green";
    else if (ratioLast > 2.5) state = "orange";
  }
  setDot("dot-lth-sth", state);
}

/* ============================================================
 * 2 · 波动率
 * ============================================================ */
function renderVol(data, rtDvol) {
  const rv = data?.realized_vol;
  setText("val-realized-vol", rv?.value != null ? fmtPct(rv.value, 1) : "—");
  const pct = rv?.extra?.percentile;
  setText("pct-realized-vol", pct != null ? `历史分位 ${Math.round(pct * 100)}%` : "");
  const dvolVal = rtDvol?.value ?? rv?.extra?.dvol_fallback;
  setText("val-dvol", dvolVal != null ? dvolVal.toFixed(1) + "%" : "—");
  setAsof("asof-vol", rv?.asof, rv?.stale);
  if (pct != null && pct < 0.2) setStatus("dot-vol", "压缩，将变盘", "mid");
  else if (pct != null && pct > 0.8) setStatus("dot-vol", "高波动", "mid");
  else setDot("dot-vol", "neutral");
  drawSparkline("spark-realized-vol", rv?.extra?.history || [], (v) => fmtPct(v, 1));
}

/* ============================================================
 * 3 · 流动性 / 参与度
 * ============================================================ */
function renderVolume(data) {
  const v = data?.volume;
  setText("val-volume", v?.value != null ? fmtUSDCompact(v.value) : "—");
  setAsof("asof-volume", v?.asof, v?.stale);
  // 分位只和近 2 年比：早年成交额只有几十到几千美元，和全历史比读数天然偏高
  const cutoff = v?.asof ? new Date(v.asof).getTime() - 730 * DAY : 0;
  const recent = (v?.extra?.history || []).filter(([d]) => new Date(d).getTime() >= cutoff);
  const pct = v?.value != null && recent.length >= 20 ? recent.filter(([, x]) => x < v.value).length / recent.length : null;
  const fill = document.getElementById("fill-volume");
  if (fill) fill.style.width = pct != null ? Math.round(pct * 100) + "%" : "0%";
  setText("caption-volume", pct != null ? `${Math.round(pct * 100)}%` : "—");
  setDot("dot-volume", pct != null && pct < 0.2 ? "green" : "neutral");
  drawSparkline("spark-volume", recent, (val) => fmtUSDCompact(val));
}

let tipEl = null;
function showTip(target, text) {
  if (!tipEl) {
    tipEl = document.createElement("div");
    tipEl.className = "hover-tip";
    document.body.appendChild(tipEl);
  }
  tipEl.textContent = text;
  tipEl.style.display = "block";
  const r = target.getBoundingClientRect();
  tipEl.style.left = r.left + r.width / 2 + "px";
  tipEl.style.top = r.top - 6 + "px";
}
const hideTip = () => tipEl && (tipEl.style.display = "none");

function renderEtf(data) {
  const e = data?.etf_flow;
  setText("val-etf", e?.value != null ? fmtUSDCompact(e.value * 1e6) : "—");
  setText("val-etf-cum", e?.extra?.cumulative != null ? fmtUSDCompact(e.extra.cumulative * 1e6) : "—");
  setAsof("asof-etf", e?.asof, e?.stale);
  const bars = document.getElementById("etf-bars");
  if (bars) {
    bars.textContent = "";
    const trailing = (e?.extra?.history || []).slice(-30);
    const maxAbs = Math.max(1, ...trailing.map(([, v]) => Math.abs(v)));
    trailing.forEach(([date, value]) => {
      const bar = document.createElement("div");
      bar.className = "etf-bar " + (value >= 0 ? "pos" : "neg");
      bar.style.height = Math.max(2, (Math.abs(value) / maxAbs) * 52) + "px";
      const label = `${date}: ${value >= 0 ? "+" : "-"}${fmtUSDCompact(Math.abs(value) * 1e6)}`;
      bar.addEventListener("mouseenter", () => showTip(bar, label));
      bar.addEventListener("mouseleave", hideTip);
      bars.appendChild(bar);
    });
  }
  setDot("dot-etf", e?.value == null ? "neutral" : e.value >= 0 ? "green" : "orange");
}

/* ============================================================
 * 4 · 情绪 / 杠杆
 * ============================================================ */
const FNG_LABELS = { "Extreme Fear": "极度恐惧", Fear: "恐惧", Neutral: "中性", Greed: "贪婪", "Extreme Greed": "极度贪婪" };

function renderFng(rt) {
  if (!rt || rt.value == null) {
    setText("val-fng", "—");
    setDot("dot-fng", "neutral");
    return;
  }
  setText("val-fng", String(rt.value));
  setText("label-fng", FNG_LABELS[rt.classification] || rt.classification || "—");
  setAsof("asof-fng", rt.asof, rt.stale);
  setDot("dot-fng", rt.value < 25 ? "green" : rt.value > 75 ? "orange" : "neutral");
}

function renderLeverage(rtFunding, rtOi) {
  const f = rtFunding?.value != null ? fmtPctSigned(rtFunding.value, 4) : "—";
  const o = rtOi?.value != null ? fmtBTC(rtOi.value) : "—";
  setText("val-funding", f);
  setText("val-funding-2", f);
  setText("val-oi", o);
  setText("val-oi-2", o);
  setAsof("asof-leverage", rtFunding?.asof || rtOi?.asof, !!(rtFunding?.stale || rtOi?.stale));
  let state = "neutral";
  if (rtFunding?.value != null) {
    if (rtFunding.value < 0) state = "green";
    else if (rtFunding.value > 0.0005) state = "orange";
  }
  setDot("dot-leverage", state);
}

/* ============================================================
 * 5 · 宏观
 * ============================================================ */
function renderMacro(data) {
  const m = data?.macro || {};
  setText("val-real10y", m.real_10y?.value != null ? m.real_10y.value.toFixed(2) + "%" : "—");
  setText("val-nom10y", m.nominal_10y?.value != null ? m.nominal_10y.value.toFixed(2) + "%" : "—");
  setText("val-dxy", m.dxy?.value != null ? m.dxy.value.toFixed(2) : "—");
  setAsof("asof-rates", m.real_10y?.asof || m.nominal_10y?.asof, !!(m.real_10y?.stale || m.nominal_10y?.stale || m.dxy?.stale));
  setText("val-gold", m.gold?.value != null ? fmtUSD(m.gold.value) : "—");
  setText("val-btc-gold", m.gold?.extra?.btc_gold_ratio != null ? m.gold.extra.btc_gold_ratio.toFixed(1) + "x" : "—");
  setAsof("asof-gold", m.gold?.asof, m.gold?.stale);
}

/* ============================================================
 * 顶部
 * ============================================================ */
function renderTopBar(data, livePrice) {
  const price = livePrice ?? data?.price?.value;
  setText("bg-price", price != null ? fmtInt(price) : "—");
  const ath = data?.price?.extra?.ath;
  const dd = ath && livePrice ? livePrice / ath - 1 : data?.price?.extra?.drawdown_from_ath;
  setText("bg-drawdown", dd != null ? fmtPctSigned(dd, 1) : "—");
  setText("price-date", livePrice ? "实时 · " + new Date().toLocaleString("zh-CN", { hour12: false }) : data?.price?.asof ? "截至 " + data.price.asof : "—");
  const s = data?.saylor_holdings;
  const el = document.getElementById("bg-saylor");
  if (el) {
    el.textContent = s?.value != null ? fmtBTC(s.value) : "—";
    el.title = s?.extra?.avg_cost != null ? `平均成本约 ${fmtUSD(s.extra.avg_cost)}/BTC（${s.asof}）` : "";
  }
}

/* ============================================================
 * 客户端实时取数，失败时用 data.json.realtime_fallback
 * ============================================================ */
async function fetchFngLive(fallback) {
  try {
    const j = await fetchWithTimeout("https://api.alternative.me/fng/?limit=1");
    const d = j?.data?.[0];
    if (!d) throw new Error("empty");
    return { value: Number(d.value), classification: d.value_classification, asof: new Date(Number(d.timestamp) * 1000).toISOString().slice(0, 10), stale: false };
  } catch (e) {
    console.warn("F&G live fetch failed, using fallback", e);
    return fallback ? { ...fallback, stale: true } : null;
  }
}

async function fetchFundingOiLive(fallbackFunding, fallbackOi) {
  try {
    const [premium, oi] = await Promise.all([
      fetchWithTimeout("https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT"),
      fetchWithTimeout("https://fapi.binance.com/fapi/v1/openInterest?symbol=BTCUSDT"),
    ]);
    const today = new Date().toISOString().slice(0, 10);
    return {
      funding: { value: Number(premium.lastFundingRate), asof: today, stale: false },
      oi: { value: Number(oi.openInterest), asof: today, stale: false },
      mark: Number(premium.markPrice),
    };
  } catch (e) {
    console.warn("funding/OI live fetch failed, using fallback", e);
    return {
      funding: fallbackFunding ? { ...fallbackFunding, stale: true } : null,
      oi: fallbackOi ? { ...fallbackOi, stale: true } : null,
      mark: null,
    };
  }
}

async function fetchDvolLive(fallback) {
  try {
    const nowMs = Date.now();
    const url = `https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=BTC&start_timestamp=${nowMs - 2 * DAY}&end_timestamp=${nowMs}&resolution=3600`;
    const j = await fetchWithTimeout(url);
    const rows = j?.result?.data;
    if (!rows || !rows.length) throw new Error("empty");
    const last = rows[rows.length - 1];
    return { value: Number(last[4]), asof: new Date(last[0]).toISOString().slice(0, 10), stale: false };
  } catch (e) {
    console.warn("DVOL live fetch failed, using fallback", e);
    return fallback ? { ...fallback, stale: true } : null;
  }
}

/* ============================================================
 * 启动
 * ============================================================ */
const STATE = { data: null, st: null, dvol: null };

function renderCharts() {
  const data = STATE.data || {};
  renderMvrvZ(data);
  renderCostBasisHistory(data);
  renderLthSthMvrv(data);
  renderVolume(data);
  renderVol(data, STATE.dvol);
  if (STATE.st) renderShortTermCharts(STATE.st);
}

async function boot() {
  const data = (STATE.data = await loadDataJson());
  const d = data || {};
  renderTopBar(d, null);
  renderCostBasis(d);
  renderEtf(d);
  renderMacro(d);
  renderCharts();
  if (data?.generated_at) setText("footer-generated", new Date(data.generated_at).toLocaleString("zh-CN", { hour12: false }));

  const rt = d.realtime_fallback || {};
  const [fng, fundingOi, dvol] = await Promise.all([fetchFngLive(rt.fng), fetchFundingOiLive(rt.funding_rate, rt.open_interest), fetchDvolLive(rt.dvol)]);
  STATE.dvol = dvol;
  renderFng(fng);
  renderLeverage(fundingOi.funding, fundingOi.oi);
  renderVol(d, dvol);

  try {
    const oiLive = fundingOi.oi && !fundingOi.oi.stale ? fundingOi.oi.value : null;
    STATE.st = await loadShortTerm(oiLive);
    renderShortTerm(STATE.st);
    if (STATE.st.livePrice) renderTopBar(d, STATE.st.livePrice);
  } catch (e) {
    shortTermFailed(e);
  }
}

// 系统切换浅色 / 深色时重画图表
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", renderCharts);
document.addEventListener("DOMContentLoaded", boot);
