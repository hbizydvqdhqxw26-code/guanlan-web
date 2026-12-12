# 观澜 Web · React 交易工作台

本地 `main` 为唯一开发和验收基线，包含组合提交 `d92ae9b`。网页、CLI 和[盘中验收](docs/实时链路验收.md)共用 17866 的同一进程。原两个候选端口仅见于历史记录，不再启动。

[打开看盘](http://127.0.0.1:17866/) · [12 月 11 日收盘](http://127.0.0.1:17866/?date=20261211) · [11 点回放](http://127.0.0.1:17866/?date=20261211&until=11:00) · [服务计数](http://127.0.0.1:17866/api/stats)

看盘、盘中盯盘、盘后、个股行情共用交易日和时点。默认按后端上海时钟和交易日历选日。上方切日期与 15 分钟回放，点指数切分时，点分布柱查全部股票。点晋级阶梯可在当日梯队与昨板样本间切换，点击股票检查跨日板位。点矩阵日期回到该日，点涨停数量直接查当日名单。浏览器地址可用于复现回放。

顶栏「布局中心」选择预设。用「新建布局」按钮另开页签，点选或拖入左侧组件。拖标题移动，拖右下角缩放，右键设置联动组。Ctrl+K 搜股票联动第 1 组，Ctrl+数字切页，Ctrl+Z 撤销，Ctrl+S 保存。布局自动保存于本机浏览器同一来源，换浏览器配置或端口不会继承。股票菜单可打开行情浮窗、加入或移出自选。自选名单独立写在程序的 data/watch.json。

[操作路径、口径和实测结果](docs/交易工作台验收.md) · [浏览器交互检查](src/workbench.cjs)

## 超级图表

[直接打开宁德时代](http://127.0.0.1:17866/?date=20261211&chart=300750.SZ) · [操作、指标内核、验收与边界](docs/超级图表验收.md) · [时点与计算验收](docs/超级图表时点与计算验收.md) · [真实 Chrome 复验](src/superchart.cjs)

右键板块成分、四池、排行或自选的股票，点击「超级图表」。从涨跌分布或天梯点进名单，也可直接打开。用 ↑ ↓ 连续看股，点「组合」选择「4组原式」。「分钟」下可选 1、5、15、30、60 分钟。顶栏盘中时点可看当日未完成日线和同步周月柱。普通翻页保留复权基准。进入图内回放后，所有窗格按盲训游标重新取数，来源名单隔离，可按当时证券目录搜索换股。图表与 CLI 共用 [Go 行情窗口](src/chart.go) 和 [指标计算](src/studies/calculate.go)。

## 在 Windows 运行

在本目录运行 `.\start.cmd`。已有实例直接打开上面的地址。程序只监听 `127.0.0.1:17866`。启动时从进程环境 `GUANLAN_TUSHARE_TOKEN`、显式的本地配置路径或 `TUSHARE_TOKEN` 读取已有凭据。也可用 `.\start.cmd "配置文件绝对路径"` 或在已忽略的 `local-config.path` 中存放路径。请勿将密钥写入项目。缓存属于此实例，位于程序旁的 `data` 目录。

更新源码后需重新构建。已有程序时，`start.cmd` 直接启动现有文件。切换前后用 `go version -m .\output\guanlan-web.exe` 对照 `git rev-parse HEAD`，并核对 17866 监听进程的路径。

源码首次运行调用 [build.cmd](build.cmd)。需 Go 1.26、Node 24 与 npm，首次获取依赖可能需要网络。可独立执行 `.\build.cmd` 构建，或使用 `.\build.cmd preview` 在有实例运行时生成 `output\guanlan-web-next.exe`。预览文件也使用 17866，仅供切换前备置，请勿并行启动。TypeScript 检查和 Vite 构建完成后，Go 将 React 产物嵌入可执行文件。开发和验收均不需要启动 Vite 服务。原 Web 试验代码留在第一阶段快照，正式构建只嵌入 `src/frontend-react/dist`。

## 数据接线

- [workbench.go](src/workbench.go) 的 `desk` 为股票、板块、成分、同组分钟、分时、日 K 和资金提供同源查询。例如 `.\output\guanlan-web.exe desk view=members date=20261211 until=11:00 board=BK1033.DC`。回放用前一交易日的真实名单匹配截止时点报价。自选只读名单使用 `watch list=1`。前端按日期、报价标识和查询条件合并在途读取，离开布局后保留 45 秒。

- [src/frontend-react/src/core/backend.ts](src/frontend-react/src/core/backend.ts) 仅访问本机同源 HTTP，检查交易日及截止时点。[projection.ts](src/frontend-react/src/core/projection.ts) 以日期、截止时点及实时报价标识订阅共享查询。主视图使用原 React Query / Feed、ECharts、主题和网格。没有桌面桥、旧行情服务、采集进程和模拟取数后备路径。
- [src/panel.go](src/panel.go) 提供分市场广度、封板结构、同口径历史分位和指数曲线。沿用 [observe.go](src/observe.go)、[process.go](src/process.go) 和 [pulse.go](src/pulse.go) 的行情、名单、分钟重算和历史比较。首屏 `calendar` 之后只读一次 `observe`、`cycle`、`trend`、`pulse`。前两项分别给出截面与历史，后两项允许指数和沪深成交先画，全市场分钟随后补齐。后端合并同键请求。
- `observe`、`cycle`、`pulse` 用 `panels=1` 返回面板投影。CLI 通过同一 Go 服务工作。例如运行 `.\output\guanlan-web.exe observe date=20261211 until=11:00 panels=1`。完整名单按需用 `group=down` 或 `group=bin.0_2`，最新快照须携带原 `asof`。涨停、晋级和昨板去向使用截面中已有名单。
- 每分钟指数与沪深累计成交取对应日、上日同刻，沪深口径用上证和深综，不含北交所。矩阵的全 A 量变取全市场有效股票日线，与沪深成交范围不同。最近十日分位按有效前序收盘中不大于当前值的比例计算，至少五日。回放不拿未走完的当日和完整前日作差。
- 历史广度与触板过程取 `stk_mins`、当日 `stk_limit` 和上一交易日正式池。分钟末价、累计触板后末价低于上限均含 ST，不能据此判断真实封单。收盘正式池取 `limit_list_d`，排除 ST。未返回、无有效成交和有效零值分列。15 点分钟末价与日线不合的股票可点状态栏核对。回放简称取前一交易日，盘后历史的普通股票名称可能取自较新证券目录，名称不参与历史选样。未获当日批量分钟时显示可用快照和指数并提示缺失，不插造盘中过程。

## 复验

先完成构建。`src` 下运行 `go vet ./...` 和 `go test ./... -count=1`。设置 `WEB_LIVE=http://127.0.0.1:17866`、`OBSERVE_CONFIG` 为本地配置路径后可运行真实接口、分钟重算和回放测试。`src/frontend-react` 下执行 `npm.cmd test` 运行原组件模型测试。另有 [src/browser.cjs](src/browser.cjs) 在真实 Chrome 实测，请保证本机可解析 Playwright 或把 `PW` 设为该包路径，在根目录运行 `node src/browser.cjs`。随后执行 `node src/workbench.cjs` 复验联动、成分分布、四池和天梯。脚本在隔离 Chrome 中用固定交易日，临时加入测试标的并恢复自选。用 `node src/workbench.cjs save` 创建测试配置的自定义布局。在隔离验收环境重启服务后执行 `node src/workbench.cjs restore` 核对。验收产物写入 `output/verify`。如需独立冷取验证，设置 `VERIFY_MINUTES_NETWORK=1` 和 `OBSERVE_CONFIG`，在 src 下执行 `go test -v -run TestColdMinuteWindows -count=1`，会重新请求两个分钟窗口和三组北交所样本。

## 复用说明

本版本源自 guanlan-web 的第一阶段本地快照 `884065e`。组件取自原观澜 [investment-workbench-go-source](https://github.com/hbizydvqdhqxw26-code/investment-workbench-go-source) 对应的本地源码 `a436361b`，目录 `src/desktop/frontend-react`，沿用原项目对 [ArvinLovegood/go-stock](https://github.com/ArvinLovegood/go-stock) 的署名及 [GPL-3.0 许可证](src/frontend-react/LICENSE)。本版本修改入口、取数、原组件中的名单事件和时间口径，增加逐日对照及名单轨迹。开发依赖和运行库版本见 [package-lock.json](src/frontend-react/package-lock.json)。基础 K 线渲染沿用 TradingView Lightweight Charts™，见 [署名和 Apache 许可](src/frontend-react/public/TradingView-NOTICE.txt)。仅限本地使用，未对外发布。
