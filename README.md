# 观澜 Web｜人和 AI 共用的看盘指南

观澜把 A 股市场、板块、个股和超级图表放在同一个工作台里。人用浏览器看盘，AI 用命令行或本机 HTTP 读取同一服务。两边核对行情时，先对齐**交易日、上海时间、证券范围、周期和复权方式**。

[打开工作台](http://127.0.0.1:17866/) · [看 12 月 11 日 11:00 的市场](http://127.0.0.1:17866/?date=20261211&until=11:00) · [直接看当时的宁德时代](http://127.0.0.1:17866/?date=20261211&until=11:00&chart=300750.SZ) · [检查服务](http://127.0.0.1:17866/api/stats)

[看盘指南](#看盘指南) · [AI 查询指南](#ai-查询指南) · [数据口径](#数据口径) · [常见问题](#常见问题) · [维护与验证](#维护与验证)

[正式规范索引](docs/README.md) · [数据字段](docs/市场数据.md) · [HTTP 与 CLI 参考](docs/接口.md) · [组件与图表](docs/业务组件.md) · [构建与验收](docs/运行验收.md)

本机运行 [main 正式版](docs/运行验收.md#版本与范围) `d66138b`，工作台、HTTP 和 CLI 共用 `http://127.0.0.1:17866/`。链接在运行观澜的电脑上生效。

正式程序仍为 `output\guanlan-web.exe`，数据在 `output\data`。2026 年 12 月 16 日盘后已核对正式服务、板块下钻、资金榜和历史回看。盘中、午休和收盘自动交接留待上线后首个完整交易日复验，备份与回退步骤见上方「构建与验收」。

## 先把页面打开

**已经能打开工作台**，直接使用。每台电脑只需启动一个观澜 Web 服务，AI 查询和 CLI 不需要再开一个。

**第一次在新电脑使用**，按下面三步操作。

1. 完整解压到可写目录。找到同一层的 `start.cmd` 和 `output` 文件夹。发布包已带程序，无需安装 Go、Node.js 或 npm。
2. 在 Windows 的“编辑账户的环境变量”中设置用户变量 `GUANLAN_TUSHARE_TOKEN`，值填自己的 Tushare 令牌。已有可用的 `TUSHARE_TOKEN` 也可使用。配置后从新窗口启动。令牌只在本机设置，不发给 AI，不写入脚本或共享文件。
3. 双击 [start.cmd](start.cmd)，保持服务窗口运行，用 Chrome 打开 [工作台](http://127.0.0.1:17866/)。首次查询需要联网，数据范围取决于账号权限。

已有兼容配置文件时，可在根目录的 `local-config.path` 第一行写入配置文件的绝对路径。这里填写**文件路径**。程序优先用 `GUANLAN_TUSHARE_TOKEN`，再读取指定配置中的 Tushare MCP 地址，最后使用 `TUSHARE_TOKEN`。

## 看盘指南

**2026 年 12 月 11 日 11:00，电池板块有多少只股票上涨？宁德时代当时多少钱？**

1. **定时间。** 打开[这次回放](http://127.0.0.1:17866/?date=20261211&until=11:00)，确认行情栏显示 `2026-12-11 11:00 · 回放`。先看涨跌分布，点击柱子可展开对应名单。
2. **看板块。** 在「板块排行」选择「行业」，找到「电池」并点击。看「板块成分股」的名单日期、有效家数和涨平跌。这里用 **12 月 10 日的成分名单** 匹配 **12 月 11 日 11:00 的行情**。
3. **打开图表。** 在成分股里找到宁德时代，右键选「超级图表」。选择「日」和「前复权」，核对日期、末柱和现价。用 ↑、↓ 按来源名单连续切股。从天梯、四池或涨跌分布打开也可以连续看股。
4. **分清两种回放。** 顶栏回放让市场、板块和图表共用一个截止时点。图内「回放」用于盲训，会按游标重新取数并隔离原名单。若要沿电池板块继续切股，先退出图内回放。

这次实测的市场涨、平、跌分别为 **1,332、198、4,049 家**。电池板块 108 只中 **20 涨、1 平、87 跌**。宁德时代为 **203.19 元**。11:00 的日 K 仍在形成，5 分钟图已闭合到 11:00。以上是历史核对样例，数据源后续可能修订。

### 常用操作

| 想做什么 | 在哪里操作 |
|---|---|
| 找一只股票 | `Ctrl+K` 搜索，或在图表内搜索证券代码 |
| 回看盘中 | 选交易日，点「回放」展开时间轴。拖动预览时间，松开查询。点「关闭回放」回到所选日期，当前交易日自动更新 |
| 看个股 | 默认「看盘」直接联动超级图表。「个股行情」保留独立分时和日 K。逐日对照可从组件库添加 |
| 切换周期和指标 | 图表顶栏选日、周、月，或 1、5、15、30、60 分钟。点「指标」或「组合」选择所需指标 |
| 保留常用界面 | 在「布局中心」选预设或新建布局。拖标题移动组件，右键设置联动组，`Ctrl+S` 保存 |
| 检查收盘结果 | 行情栏显示市场覆盖，四池和资金的来源与覆盖随各自的数据返回 |

浏览器布局按浏览器配置和站点保存。自选、分组、筛选方案与动态板块定义保存在 `output/data/watchlists.json`。首次变更前沿用 `output/data/watch.json` 旧名单，变更后保留旧文件作为迁移依据，自定义指标在 `output/data/chart-indicators.json`。这些文件按需生成。迁移前先备份，清理缓存时不要整目录删除。

## AI 查询指南

新版 [独立 CLI 使用指南](CLI.md) 从总览、行业和筛选一直到单股分时与公式证据。在解压目录运行 `.\guanlan-cli.exe doctor`，再运行 `.\guanlan-cli.exe overview`。它直接查询本机观澜 Web，可单独复制使用，无需旧桌面软件。下方保留 Web 程序自带的查询方式。

默认做只读查询。先确认用户看的是实时、某日收盘、盘中回放还是图内盲训。页面链接能确定日期、时点和股票时，直接沿用。无法访问用户电脑的 AI 不能通过自己的 `127.0.0.1` 读取用户的观澜，可使用用户提供的脱敏 JSON 或截图。无需把本机服务开放到公网。

### 用 PowerShell 复现上面的观察

在解压后的 `guanlan-web` 根目录打开 PowerShell。以下命令连接已经运行的 17866，按顺序执行。`help` 可独立运行。`calendar` 显示日历与当前阶段，`feed` 显示共享行情的状态。

```powershell
$gl = '.\output\guanlan-web.exe'
& $gl help
& $gl calendar | ConvertFrom-Json | Format-List date, phase, cutoff, slots
& $gl feed | ConvertFrom-Json | Format-List phase, available, version, stale, sampleAt
```

同一组参数贯穿市场、板块和图表。下例先检查三个查询的退出码和时点，再显示摘要。AI 需要继续计算时，直接读取 `$market`、`$board`、`$chart` 三个对象。

```powershell
$point = @('date=20261211', 'until=11:00')

$market = & $gl observe @point | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw $market.error }
$board = & $gl desk view=members board=BK1033.DC @point | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw $board.error }
$chart = & $gl chart code=300750.SZ period=D adj=qfq @point | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw $chart.error }

foreach ($result in @($market, $board, $chart)) {
    if ($result.date -ne '20261211' -or $result.cutoff -ne '11:00') {
        throw '返回时点与请求不一致，暂停比较'
    }
}
$members = $board.packet.data.rows
$stock = $members | Where-Object code -eq '300750.SZ'
$market.market | Format-List traded, total, up, flat, down
$board | Format-List date, cutoff, anchor
$board.packet.data | Format-List source_total, fetched
$members | Where-Object { $null -ne $_.change_pct } |
    Group-Object { [Math]::Sign([double]$_.change_pct) } | Format-Table Name, Count
$stock | Format-List code, name, price, change_pct
$chart | Format-List code, klt, adjust, factorDate, through, partialNote
$chart.bars[-1] | Format-List day, close, rawClose, unfinished
"MACD hist = $($chart.series.macd.hist[-1])"
```

分组的 `1`、`0`、`-1` 分别表示涨、平、跌。缺涨跌幅的证券不计入平盘。样例里 `anchor=20261210` 是名单日期，`factorDate=20261211` 是图表复权基准，`unfinished=true` 表示末柱未闭合。日线 MACD 柱约为 `0.345501`，只代表当时的指标状态。

不使用 PowerShell 时，可以直接请求下列同源 GET 接口。HTTP 非 200 或 CLI 退出码非零时先读 `error`，不要按 0 处理。

| 目的 | 请求 | 重点读取 |
|---|---|---|
| 交易日与可选时点 | [calendar](http://127.0.0.1:17866/api/calendar) | `date`、`phase`、`cutoff`、`slots` |
| 当前共享行情 | [feed](http://127.0.0.1:17866/api/feed) · [单股快照](http://127.0.0.1:17866/api/feed?code=300750.SZ) | `available`、`version`、`stale`、`sampleAt`、`dayBar` |
| 市场及情绪 | [observe](http://127.0.0.1:17866/api/observe?date=20261211&until=11:00) | `market`、`emotion`、`sampleOnly`、`estimated` |
| 过程与下钻 | [过程汇总](http://127.0.0.1:17866/api/pulse?date=20261211) · [11:00 在涨停价的股票](http://127.0.0.1:17866/api/observe?date=20261211&until=11:00&group=atUp) | `observe` 带 `until` 和 `group`，可选 `atUp`、`atDown`、`touched`、`offHigh`、`priorMatched`，按当时价格推算 |
| 板块成分 | [desk](http://127.0.0.1:17866/api/desk?view=members&board=BK1033.DC&date=20261211&until=11:00) | `anchor` 和 `packet.data` 下的 `rows`、`source_total`、`fetched` |
| K 线和指标 | [日线](http://127.0.0.1:17866/api/chart?code=300750.SZ&period=D&adj=qfq&date=20261211&until=11:00) · [5 分钟](http://127.0.0.1:17866/api/chart?code=300750.SZ&period=5&adj=raw&date=20261211&until=11:00) | `bars`、`series`、`through`、`unfinished`、`quote` |

### 实时和历史怎样对齐

- **查实时行情时**，先读 `observe`。当 `live=true` 时，把响应的完整 `at` 原样传给后续同一快照的 `asof`，包括空格和毫秒。例如先执行 `$live = & $gl observe | ConvertFrom-Json`，确认 `$live.live`、`$live.current` 为真且有 `at`，再执行 `& $gl observe group=up "asof=$($live.at)"`。如果 `sampleOnly=true`，只描述样本。HTTP 需对参数值做 URL 编码。遇到版本过期，重新读取截面及依赖它的名单，避免新旧报价拼接。
- **回看历史时**，市场和板块使用 `date=YYYYMMDD`，盘中再带 `until=HH:mm`，选已结束的 15 分钟时点。历史回放不传实时 `asof` 或 `mode=live`。不要拿当日收盘名单、未来复权基准、最新盘口或资金数据解释早盘。
- **查图表时**，`period` 可填 `D`、`W`、`M`，依次为日、周、月。`adj` 可填 `qfq`、`hfq`、`raw`，依次为前复权、后复权、不复权。分钟和指数用 `adj=raw`。`count` 只控制展示根数，范围 1–8000。核对指标优先读 `series`，用很短的可见窗口重算 EMA、MACD 或 RSI 会改变递推起点。
- **回答用户时**，先说交易日、截止时点和样本覆盖，再列观察事实与推断。标明缺失项、是否推算、复权基准和末柱状态。用户明确要求可复现的研究样本时，再单独保存查询参数和对应响应。

**可以直接给 AI 的任务示例**

> 请用本机观澜复盘 2026-12-11 11:00 的电池板块。先核对市场、成分名单日期和覆盖，再查宁德时代当时的原价及前复权日线 MACD。标出未闭合的柱、缺失字段和数据来源。只用截至该时点可见的信息，分开写事实与推断。

## 数据口径

以下是看盘时常用的读法。字段来源与适用时间查[市场数据](docs/市场数据.md)，分母与复权查[业务计算](docs/业务计算.md)，指标与预热查[技术指标](docs/技术指标.md)。

| 现象 | 怎样解释 |
|---|---|
| 已收盘，部分数据仍缺 | 交易时段已经结束。日线、四池、资金可能分批到达或被修订，分别看各自的覆盖与时点 |
| `sampleOnly=true` | 只能描述已取得的样本。合法个股仍可查看。`market.traded`、`market.total`、`market.amountCount` 分别对应成交、可算涨跌、可算成交额的家数 |
| 昨收或参考价缺失 | 涨跌额、日涨跌幅、振幅可能留空。合法 OHLC 仍可画 K 线，价格指标继续使用有效价格序列 |
| 成交笔数或市值为空 | 笔数缺失不否定已有量额。`total_mv` 和 `float_mv` 分别代表总市值和流通市值，不互相填补 |
| 实时报价与分钟末价不同 | `quote` 可比最近闭合的分钟柱更新。按 `through` 和 `minuteStatus` 判断，不从一个现价推造分钟 OHLC |
| 历史涨停统计和盘后四池有差异 | 分钟回放按价格和限价推算，包含 ST，无法证明真实封单。盘后正式池另有来源，排除 ST |
| 沪深成交和全 A 成交不同 | 沪深累计成交不含北交所，全 A 统计使用对应有效股票样本。比较前先对齐范围和截止时间 |

`feed` 的 `version` 代表全市场版本。`sampleAt` 是局部样本时点，`stale` 提醒报价可能过期。判断行情新鲜度时，分开看源端时间 `start` / `end`、快照标识 `at` 和 `/api/stats` 下同一快照的服务发布时间 `feed.publishedMs`。查询时间 `requested` 不能代替行情时间。

股票 `chart.bars` 的价格单位是元，成交量为手，成交额为元。`volumeShares` 的单位是股。图表 `bars[].pct=0.5294` 与成分表 `packet.data.rows[].change_pct=0.5294` 都表示上涨 0.5294%。`screen` 的金额和市值筛选阈值用亿元，返回值用元。

- HTTP 和 CLI 的 `desk view=boards` 共用字段。东财和申万的指数涨幅读 `quote.indexChangePct`，盘中成分聚合（`aggregate=true`）读 `quote.memberMedianPct`。两项均用百分点，原来混用的 `quote.changePct` 已拆分。`sectors` 东财排行和板块日 K 的 `pct` 仍是发布的指数涨幅。
- 个股资金 `net`、成分股 `main_net` 和板块 `mainNet` 都以元返回。个股源以万元发布，板块源直接给元。
- `screen nost=1` 按查询日的 `stock_st` 名单排除风险警示股。名单未核全时该筛选会提示不可用。普通行情照常查询。
- `ratio` 来自 `daily_basic.volume_ratio`，`vol5` 是当日量除以前五个交易日的全日均量。`turn` 为普通流通股本口径。实际成交均价用同范围成交额除以成交股数，图表 VWAP 按典型价格加权。

## 常见问题

| 问题 | 处理方法 |
|---|---|
| 网页打不开 | 在服务所在电脑检查 [服务状态](http://127.0.0.1:17866/api/stats)。若已运行，直接打开工作台。若没有监听，运行 `.\start.cmd` 并查看窗口提示 |
| 提示令牌或权限错误 | 检查启动服务的进程是否能读取配置、账号是否有对应接口权限。分享错误时遮去令牌和配置文件内容 |
| 休市时 `feed.version=0` | 本次进程可能尚未收到实时版本。用明确交易日查询历史，不能由此断言历史行情缺失 |
| 历史页为空或显示 422 | 核对交易日、时点、证券代码及周期与复权组合。检查 `error`、`partialNote` 和最后一根柱的日期，缺失时不要悄悄切到另一交易日 |
| 两边价格或指标不同 | 依次比对代码、`date`、`cutoff`、实时 `at`、`klt`、`adjust`、`factorDate`、`through` 和末柱状态。名单原价与复权柱比较时先看 `rawClose` |

## 维护与验证

本地 `main` 是后续开发基线。日常运行使用 17866。另开隔离实例时，按[运行验收](docs/运行验收.md)配套使用相同端口的程序与 CLI。

| 要核对的内容 | 从这里开始 |
|---|---|
| 网页、CLI、HTTP 与共享快照 | [main.go](src/main.go) · [feed.go](src/feed.go) · [coverage.go](src/coverage.go) |
| 市场统计、历史分钟与板块 | [observe.go](src/observe.go) · [process.go](src/process.go) · [workbench.go](src/workbench.go) · [feed_boards.go](src/feed_boards.go) |
| 动态 K 线、复权与指标 | [chart.go](src/chart.go) · [chart_intraday.go](src/chart_intraday.go) · [指标计算](src/studies/calculate.go) · [公式求值](src/studies/expr.go) |
| 前端数据消费 | [同源请求](src/frontend-react/src/core/backend.ts) · [观察时点](src/frontend-react/src/core/projection.ts) · [版本订阅](src/frontend-react/src/core/useVersionedFeed.ts) |

源码构建使用 Go 1.26、Node.js 24 和 npm。在根目录运行 [build.cmd](build.cmd) 构建前端并嵌入 Go 程序。已有可执行文件时，`start.cmd` 直接使用已有文件。服务运行中可用 `.\build.cmd preview` 生成 `output\guanlan-web-next.exe`，它也监听 17866，不要与正式程序同时启动。可用 `go version -m .\output\guanlan-web.exe` 核对发布程序的内嵌提交号。

构建后在 `src` 运行 `go vet ./...` 和 `go test -count=1 ./...`，在 `src/frontend-react` 运行 `npm.cmd test`。真实 Chrome 检查需要 Chrome 和 Playwright，`WEB_LIVE` 指向正在验收的服务，`PW` 可指定 Playwright 包路径。涉及修改自选、重启或清缓存的测试只在明确授权的验收环境执行。

- 从根目录运行 `node src/feed_check.cjs` 核对历史板块和快照状态。更多入口见 [工作台](src/workbench.cjs) 和 [超级图表](src/superchart.cjs) 的浏览器检查脚本。`workbench.cjs` 的交互测试会临时修改自选，需与日常看盘隔离。
- [自选闭环](src/watch_check.cjs) 仅在隔离副本的空名单上运行。设 `WEB_LIVE=http://127.0.0.1:17963` 和 `WATCH_TEST_COPY=yes`，可通过 `WATCH_BASELINE` 指向组合查询基准 JSON。按同一目录重启隔离进程后运行 [受控刷新](src/watch_live_check.cjs)，该脚本用真实收盘与回放结果注入版本和故障。
- 开发时，`observe`、`cycle`、`pulse` 可加 `panels=1` 获取面板数据。`trend` 查询指数与成交进度，`watch list=1` 只读自选，`indicators` 查看指标目录。即使界面尚未打开，CLI 也使用同一服务。

[工作台操作与验证](docs/交易工作台验收.md) · [超级图表](docs/超级图表验收.md) · [时点和计算](docs/超级图表时点与计算验收.md) · [实时验收](docs/实时链路验收.md) · [字段缺失回归](src/consumption_test.go)

### 组件与依赖

观澜 Web 的工作台组件来自原观澜的 React 前端（`a436361b`）。依赖版本见 [package-lock.json](src/frontend-react/package-lock.json)。K 线使用 TradingView Lightweight Charts™，详见 [TradingView 署名和 Apache 2.0 许可](src/frontend-react/public/TradingView-NOTICE.txt)。
