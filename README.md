# 观澜 Web

本地 A 股研究工作台。[打开看盘](http://127.0.0.1:17866/) · [原观澜剩余核心能力](docs/原观澜剩余核心能力.md) · [查询帮助和进程计数](http://127.0.0.1:17866/api/stats)

## 运行

先在当前终端设置自己的 Tushare Pro 凭据。已设置 `GUANLAN_TUSHARE_TOKEN` 或 `TUSHARE_TOKEN` 时可以直接启动。没有配置时，可在 Windows PowerShell 中隐藏输入并仅供本次进程使用。

```powershell
$token = Read-Host "Tushare Pro token" -AsSecureString
$env:GUANLAN_TUSHARE_TOKEN = [Net.NetworkCredential]::new("", $token).Password
try { .\start.cmd } finally { Remove-Item Env:GUANLAN_TUSHARE_TOKEN }
```

在本目录运行 `.\start.cmd`，保持窗口运行。只需一个服务实例，浏览器和外部 Agent 共用 `http://127.0.0.1:17866`。已有实例时直接访问。前台启动后按 Ctrl+C 退出。服务只监听本机，未注册系统服务或开机启动项。

Windows 压缩包附带 `output/guanlan-web.exe`，解压后可以运行。Git 仓库提供源码，首次启动会调用 [build.cmd](build.cmd) 编译，需安装 Go 1.26 或更高版本，首次下载 Go 依赖需要网络。程序内嵌静态页面和图表库。换电脑可携带程序，设置自己的 `GUANLAN_TUSHARE_TOKEN` 后直接运行，无需安装 Node、Go 或桌面端。

- 不附送密钥、个人配置、行情缓存或自选。程序优先读 `GUANLAN_TUSHARE_TOKEN`，其次为显式指定的本地配置，再读 `TUSHARE_TOKEN`。脚本只在本项目根目录有 `local-config.path` 时传入其中的配置文件路径。该文件已排除于 Git，只能写路径，不要写密钥。请勿将含有凭据的文件放入项目。
- 行情请求由服务直连 Tushare。日线、指标、板块、榜单、历史和盘中报价都不依赖 CLI 子进程或 MCP 进程。五档盘口使用腾讯，公告和研报原文索引使用东方财富。
- `output/data` 是程序自身的真实行情缓存和本机自选。`watch.json` 保存自选。无需旧观澜数据库。分发程序时不携带本机配置、数据、日志或验收截图。
- [src](src/) 是 Go 模块。改过源码或页面后，先退出本项目实例，再运行 `.\build.cmd` 与 `.\start.cmd`。浏览器使用现代 Chrome 或 Edge。

## 上手

1. [看盘](http://127.0.0.1:17866/#market?date=20261211) 切指数、周期、成交榜和交易日。涨跌家数旁为较上日变化。点击分布柱进入对应名单。
2. [板块](http://127.0.0.1:17866/#sectors?date=20261211&group=industry&sector=电池) 选择行业或概念，输入名称搜索，比较板块指数和成分中位数。点“加入选股条件”继续缩小范围。
3. [情绪](http://127.0.0.1:17866/#sentiment?date=20261211) 查看首板、连板、炸板、跌停、昨板晋级和龙虎榜，点击上榜股查看席位。
4. [个股](http://127.0.0.1:17866/#stock?date=20261211&code=300750.SZ) 用 `/` 聚焦搜索。切换复权、日周月、分时、回放、成交量、MACD、KDJ、RSI。星标保存在本机。
5. [选股](http://127.0.0.1:17866/#screen?date=20261211&pool=zt&minlevel=1&maxlevel=1&nost=1&preset=1) 支持组合条件、点列排序、翻页和导出全部命中。保留地址即可复现查询。
6. [复盘](http://127.0.0.1:17866/#history?date=20261211&tab=track&anchor=20261210&pool=zt) 固定起始日名单，再看观察日。跨日价差未复权，不能用作交易结算。市场演变最长一次展示 30 个交易日。
7. [盯盘](http://127.0.0.1:17866/#live) 独立展示最新快照、源时间范围及盘后资金榜日期。页面在前台且未搜索或打开对话框时每 35 秒刷新，快照缓存 30 秒。

## CLI 和外部 Agent

从本机使用标准 HTTP GET，或调用同一程序的查询命令。CLI 输出 JSON 后退出，不启动第二个服务。浏览器侧栏可以直接导航到上述地址。远端 Agent 无法直接访问本机回环地址。

```powershell
.\output\guanlan-web.exe help
.\output\guanlan-web.exe market date=20261211
.\output\guanlan-web.exe screen date=20261211 board=BK1033.DC study=1 sort=amount limit=10
.\output\guanlan-web.exe history date=20261211 code=300750.SZ days=10
.\output\guanlan-web.exe stock code=300750.SZ date=20261211 period=W adj=qfq
.\output\guanlan-web.exe track anchor=20261210 date=20261211 pool=zt
Invoke-RestMethod 'http://127.0.0.1:17866/api/sectors?group=concept&date=20261211'
Invoke-RestMethod 'http://127.0.0.1:17866/api/screen?date=20261211&board=BK1184.DC&limit=5'
```

`date` 缺省为上海时间 16:45 后可选的最近盘后交易日。外部数据可能随后才更新，缺失会报错或留空。最新盘口和盘中快照不接受历史日期。错误查询返回 HTTP 422 与 `error`，CLI 返回非零码。金额、市值返回元，金额和市值条件用亿元，成交量统一为手，涨跌幅为百分数。未取齐的数据不能视作零。

## 实现及验证

- [main.go](src/main.go) 负责路由、CLI、嵌入资源与后台盘后刷新。[provider.go](src/provider.go) 和 [store.go](src/store.go) 负责直连、限并发、合并相同请求、内存和本机压缩缓存。
- [indicators.go](src/indicators.go) 取自已有 CLI 的纯函数。对应原仓 `src/marketdata` 中的 `market/breadth_api.go`、`screener/vwap.go`、`screener/funcs.go` 与 `screener/derived.go`，用于 11 档涨跌、成交均价、均线及技术指标。新版直接编译，无旧仓运行依赖。
- [web](src/web/) 由原生页面组件和 ECharts 绘制。附 [ECharts 许可](src/web/echarts.LICENSE) 与 [Lucide 许可](src/web/lucide.LICENSE)。没有前端构建服务。
- 下面的集成验收固定使用实际 2026-12-11 数据，需先启动服务。浏览器检查需另备 Playwright 和 Chrome，Node 可直接加载 playwright 或通过环境变量 `PW` 指向它的安装目录，临时星标会复原。旧日数据若被源站修订，须复查断言。

```powershell
Push-Location src
go vet ./...
go test ./...
$env:WEB_LIVE='http://127.0.0.1:17866'
go test -count=1 -v -run 'TestBounds|TestLive|TestHotResearch'
Pop-Location
node src/browser.cjs
```
