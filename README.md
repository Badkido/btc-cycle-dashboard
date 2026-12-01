# BTC 周期位置看板

单一用途的静态看板：BTC 现在处在周期什么相位。没有后端，托管在 GitHub Pages。

设计哲学见任务说明；简单说——克制（8–10 个核心指标）、估值层最大权重、每格给"极端程度 + 一句解读"而不是裸数字，且这些是 12–18 个月尺度的信号，别拿来做短线择时。

## 文件结构

- `index.html` / `styles.css` / `app.js` — 前端页面。`app.js` 读取同目录的 `data.json`，并客户端实时请求恐惧贪婪指数、Binance 资金费率/OI、Deribit DVOL（这几个失败时会退回 `data.json` 里 `realtime_fallback` 的上次快照，并标记"陈旧"）。
- `fetch.py` + `requirements.txt` — 构建期抓取脚本，由 GitHub Actions 每日跑一次：用 Coin Metrics 免费数据自算 MVRV Z-Score / 实现价 / 200 周均线 / 已实现波动率 / 成交量百分位，从 checkonchain 图表页读取 LTH/STH-MVRV(失败时退回 bitcoin-data.com)，抓 FRED 宏观数据和 TFTC 的 ETF 净流入、Saylor 持仓，写回 `data.json` 并 commit。
- `.github/workflows/update.yml` — 定时任务（每天 UTC 06:17，可手动触发）。
- `data.json` — 数据契约，见下方结构说明。当前是占位空值，需要跑一次 `fetch.py`（本地或 Action）才有真实数据。

## 部署步骤

1. **建 GitHub 仓库**，把这个目录的内容 push 上去（这个目录本身已经是独立的 git 仓库，见下方）。
2. **设置 FRED API key（必需，否则宏观三项拿不到数据）**：去 https://fred.stlouisfed.org/docs/api/api_key.html 免费申请一个 key，然后在仓库 `Settings → Secrets and variables → Actions` 里新建 secret，名字必须是 `FRED_API_KEY`。没有这个 key，宏观三项（实际10Y/名义10Y/DXY）会保持上次的值并标记陈旧，其余指标不受影响。
3. **开 GitHub Pages**：`Settings → Pages`，Source 选 `Deploy from a branch`，branch 选 `main` / `(root)`。
4. **手动跑一次 Action** 把真实数据填进 `data.json`：`Actions → Update BTC cycle data → Run workflow`。跑完会自动 commit，Pages 会在几分钟内更新。
5. 打开 `app.js` 顶部把 `GITHUB_REPO_URL` 换成你自己的仓库地址（只影响页脚"源码"链接，不影响功能）。

没有其他可选 key 了——ETF 流入(TFTC)、成交量(Coin Metrics)都是全自动、免费、无需注册的源，FRED 是唯一一个需要你自己申请的。

## `data.json` 契约

每个字段统一结构 `{ value, asof, source, stale, extra }`。`stale: true` 表示这是失败后保留的上一次已知值，前端会在 as-of 日期旁加"陈旧"标记。

```
mvrv_z          — MVRV Z-Score，Coin Metrics 自算，extra.mvrv_ratio、extra.history(2011 年起，每 7 天一个点，供 sparkline)
realized_price  — 实现价(价格 ÷ CapMVRVCur，当前值取最新一天)
ma_200w         — 200周均线(当前值，取自 cost_basis_history 的最后一周)
price           — 现价，extra.ath / ath_date / drawdown_from_ath
cost_basis_history — 价格/实现价/200周线三条线的周线历史，供成本线卡片画图：
                     { dates, price, realized_price, ma_200w } 四个等长数组(周频，2010 至今)。
                     realized_price 与价格同样从 2010 年起、ma_200w 在满
                     200 周之前都是 null，前端按 spanGaps 处理，直接从有数据的地方开始画
realized_vol    — 已实现波动率(30d, 年化)，extra.percentile、extra.dvol_fallback、extra.history(滚动30d序列，每 7 天一个点)
volume          — 现货成交量(Coin Metrics volume_reported_spot_usd_1d，跨交易所汇总口径)，extra.percentile、extra.history(每 7 天一个点)
etf_flow        — ETF 净流入(百万美元)，extra.history([date,value] 对，最多保留 90 天)、extra.cumulative
lth_sth_mvrv_history — LTH-MVRV / STH-MVRV 收敛图数据，source 为 checkonchain(当天) 或 bitcoin-data.com(兜底，延迟约 7 天)：
                     { dates, lth_mvrv, sth_mvrv, ratio } 四个等长数组(每 7 天一个点，2013 年起；ratio = LTH-MVRV ÷ STH-MVRV)
macro           — { nominal_10y, real_10y, dxy, gold(含 extra.btc_gold_ratio) }
saylor_holdings — Saylor/Strategy(MSTR)持仓，自动抓取 bitcointreasuries.net，extra.avg_cost 是持仓平均成本
realtime_fallback — { fng, funding_rate, open_interest, dvol } 的最近一次快照，仅用作客户端实时请求失败时的兜底
```

所有历史序列都是统一间隔：每 7 天一个点、从最新一天往回数(成本线图按 ISO 周重采样，ETF 柱状图是最近 30 个交易日)。图表横轴是"一个点占一格"，间隔不统一会把某些时段拉宽或压扁——之前"最近两年保留日线、更早的每周一个点"就把最近两年横向拉宽了约 7 倍，让近期波动看起来比实际平缓得多。

历史类字段统一用 `[date, value]` 数对数组（`cost_basis_history` 因为是多条线共享一套日期，例外用了 `{dates:[], series1:[], series2:[]}` 的并行数组结构）。

## 已知的坑

- **MVRV-Z / 实现价改用 Coin Metrics 的 `CapMVRVCur` 自算**：`CapRealUSD`（实现市值）在 Coin Metrics 免费层是 `403 not available with supplied credentials`，但 MVRV 比率 `CapMVRVCur` 是免费的（日频、2010 年起、更新到昨天）。实现市值 = 市值 ÷ MVRV，Z = (市值 − 实现市值) ÷ 截至当天的累计标准差(expanding，不是滚动窗口)，实现价 = 价格 ÷ MVRV——也就是最初规格里的口径。已和 bitcoin-data.com 在 1455 个重叠日上核对：Z 平均绝对误差 0.0017，实现价几乎逐点一致。原先用 bitcoin-data.com，2026 年底它的免费层加了 7 天延迟(`"delayed": true`)，才换成这个，数据只落后 1 天。展示的历史从 2011 年开始：2010 年头几个月累计标准差极小，Z 会虚高到 33，只影响展示、不影响计算。
- **成交量最终改用 Coin Metrics，中间绕了两次弯路**：CoinGecko 的历史成交量端点(`/coins/bitcoin/market_chart`)现在要求付费的 Demo API key，实测 `401`（当前现价/ATH 用的 `/coins/bitcoin` 端点本身仍免费，不受影响）。查了 CoinMarketCap 想换源，免费层同样不含历史数据（历史数据从 $79/月的 Startup 档才开放）。改用 Binance 公开的 `/api/v3/klines` 本地测试完全没问题，一推到 GitHub Actions 才发现 `api.binance.com` 对 runner 的 IP 段也返回 `451`(地域限制)——跟资金费率/OI 那个 `fapi.binance.com` 是同一类问题，只是这次挡住的是核心历史字段，不是无关紧要的 fallback。最后发现其实不用舍近求远：Coin Metrics 社区免费层本来就有 `volume_reported_spot_usd_1d`（跨交易所汇总口径，2010-07-18 至今，`catalog-v2` 确认 `"community": true`），干脆跟 `PriceUSD` 一起在同一个请求里拉回来，不再多打一次 API。比 Binance 方案还更好——是全市场口径而不是单交易所，也不会有地域限制的风险。
- **`fapi.binance.com` 对部分云厂商 IP 返回 451（地域限制）**：GitHub Actions 的 runner IP 段偶尔会被打上这个标签，导致 `fetch.py` 里的资金费率/OI 快照抓取失败——这不影响主线数据，只影响 `realtime_fallback` 里那份兜底快照，且 `fetch.py` 对每个源都做了 try/except，失败不会污染其他字段。前端用户自己浏览器发出的实时请求走的是用户自己的 IP，通常不受影响。
- **ETF 净流入改用 TFTC 而不是直接抓 Farside**：Farside 官网(`farside.co.uk`)本身挡在 Cloudflare 的 JS 挑战后面——实测无论加什么 User-Agent/Accept 头都拿到 `403` + "Just a moment..." 挑战页，纯 `requests`/`pandas.read_html` 抓不到，需要无头浏览器（Playwright 等）才能过，超出本项目"零依赖静态站+轻量 Action"的范围。改用 [tftc.io](https://www.tftc.io/bitcoin-etf-flows) 的公开 JSON 数据集(`https://www.tftc.io/bitcoin-etf-flows/data.json`)：CC BY 4.0 协议、无需 key、`Access-Control-Allow-Origin: *`（甚至能前端直接 fetch，只是目前仍走构建期抓取以保持架构一致），数据本身就是从 SoSoValue + Farside 披露的数字整理来的，覆盖 2024-01-11 ETF 上市至今，每天更新。`value`/`extra.history` 里的数值单位是百万美元(把 TFTC 原始的美元数值 ÷1e6 存的)。
- **Saylor/Strategy 持仓改自动抓取，不用手填了**：最初设计是手填字段，后来发现 bitcointreasuries.net 的 Strategy 页面(`/public-companies/strategy`)没有 Cloudflare 挡着，直接 `requests` 就能拿到 200，页面渲染出的 HTML 里能稳定用正则抓到持仓数字和旁边"As of Aug 10, 2026"这样的日期文案（锚定在页面上那个显眼的"₿840,447"标记附近，不依赖具体文案措辞）。踩了一个坑：服务器返回的 `Content-Type` 没带 charset，`requests` 按 HTTP 规范默认退回 `ISO-8859-1` 解码（尽管 `r.apparent_encoding` 明明正确识别成 `utf-8`），导致页面里的"₿"被解码成乱码 `â¿`，正则死活匹配不上——加一行 `r.encoding = "utf-8"` 强制指定就好了。持仓均价(`extra.avg_cost`)来自页面里嵌的另一段数据（一个跟同一个持仓数字绑定的内联数据块），是独立的第二个正则，失败不影响持仓数字本身照常抓取。这终究是"解析别人网站渲染出来的 HTML"，不是官方 API，页面改版就可能要跟着更新正则；失败时保留上次值并标 `stale`，跟前面所有字段一个规则。
- **LTH-MVRV / STH-MVRV 不再用 checkonchain 的 iframe 了**：最初是嵌两张 checkonchain 的完整图表页，但那是两张各自独立的图（各自还带了 SOPR、AVIV、成本价带等好几条额外的线），"两条线收口/张口"这个卡片本来的核心诉求——没法从两张分开的图里直接看出来，需要自己脑内比较。改成自己画一张两线叠加图(数据源见下一条)，间距就是收敛程度，一眼可读。图例下面放了 LTH-MVRV / STH-MVRV 两个 checkonchain 原图的链接，想看 SOPR/AVIV/成本价这些细节点过去看。
- **LTH-MVRV / STH-MVRV 从 checkonchain 图表页读取**：没有当天更新的免费 API(bitcoin-data.com 免费层延迟 7 天)，checkonchain 的公开图表页内嵌了完整数据并更新到当天，所以直接从页面里读 Plotly 数据：LTH 页取 `LTH-MVRV` 线(日频，2013 年起，约 1.9MB)；STH 页是小时数据(约 16MB)，STH-MVRV 被画成两条——`(in Profit)` = max(值, 1)、`(in Loss)` = min(值, 1)，高于 1 取前者、否则取后者，每个 UTC 日取最后一个小时的值。新版 Plotly 把数组编码成 `{"dtype": "f8", "bdata": <base64>}`，要先解码。和 bitcoin-data.com 在 1455 个重叠日上核对：STH 平均差 -0.35%、LTH +0.64%，最后一个共同日的比值差 0.4%。这是解析图表、不是正式接口：页面改版、线名变化、数据过旧(超过 3 天)或数值超出合理范围都会让 `fetch_lth_sth_checkonchain()` 抛错，`main()` 随即整体退回 bitcoin-data.com(延迟约 7 天，2 个请求，限速 10 请求/小时)。两条线永远同源，比值不会混入两种口径。卡片底部会显示当前用的是哪个源。
- **LTH/STH 比值线**：两个指标的分子都是现价，日变化相关性约 0.96，所以两条线天然近乎平行，看不出收敛。比值 = LTH-MVRV ÷ STH-MVRV = 短期持有者成本 ÷ 长期持有者成本，价格被约掉，才是收敛信号本身。历次熊底很稳定，都在 0.8–0.9：2015 年 0.77、2019 年 0.88、2023 年初 0.87；顶部一轮比一轮低：2013 年 19.8、2017 年 17.4、2021 年 8.75、2025-02 的 3.74(每轮价格涨幅变小，新买家成本被推高的幅度也变小)，所以这个指标看底比看顶可靠。状态点：比值 < 1.2 绿、> 2.5 橙，其余中性(经验阈值)。

## 本地跑一次抓取脚本

```bash
pip install -r requirements.txt
FRED_API_KEY=你的key python fetch.py
```

会直接改写本目录下的 `data.json`。
