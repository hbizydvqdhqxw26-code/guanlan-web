# 观澜 Web 命令行

在 Windows PowerShell 7 中进入发布包根目录。每台电脑启动一个 [观澜 Web](README.md) 服务即可。工作台已经打开时直接运行下面的命令。

```powershell
$gl = '.\guanlan-cli.exe'
& $gl --version
& $gl doctor
& $gl overview
& $gl help scan
```

独立客户端只调用本机 Web 服务，默认 `127.0.0.1:17866`。直接把这个 exe 复制到其他目录也能用。客户端不需要桌面版、数据库、令牌、Go 或 Node。服务端按 [首次配置](README.md#先把页面打开) 读取自己的令牌和数据。旧的 `guanlan-data` 命令属于另一套软件。给模型配置工具时直接指定本目录 `guanlan-cli.exe` 的绝对路径。

`doctor` 显示连接、服务 PID、时段、客户端构建和是否隔离。`connected` 仅表示服务可达。盘后重启时实时帧可能为空，仍可读日线及已保存的走势。未上报服务端构建号的版本省略 `serverBuild`。

## 从全市场走到一只股票

1. `overview` 用一次市场观察返回指数、涨平跌、情绪、来源和覆盖。`market.total` 是统计样本，`universe` 是证券范围。`sampleOnly`、`market.coverage`、`emotion.missing` 各自限定对应事实。
2. 看行业排名及成分分布。`quote.memberMedianPct` 是成分涨幅中位数，`quote.share` 是上涨占比。`anchor` 是成分日期，同次核对须匹配 `quoteVersion`。板块代码可直接沿用排行返回的短码。
3. 用 `scan` 在服务端过滤，再用 `--columns` 缩短模型输入。`scan` 金额、市值均以元计，涨幅 3 表示 3%。下面只演示过滤语义，阈值不代表投资建议。
4. 用 `quote`、`minute`、`chart` 核实个股。前复权价格和原价分开看。`rawClose` 用于对照现价，`unfinished` 表示未闭合的柱。读指标要保留对应日期和缺口。

```powershell
$m = & $gl overview | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw '请查看标准错误' }
$point = @("--date=$($m.date)")
if ($m.live) {
    if (!$m.current -or !$m.at) { throw '当前帧不可用，请检查 feed 后重新观察' }
    $point = @("--asof=$($m.at)")
}
& $gl boards @point --top 5 --columns code,name,quote.memberMedianPct,quote.share
& $gl members --board BK1033 @point --top 10 --columns code,name,price,change_pct
& $gl scan @point --is_st false --suspended false --minamount 100000000 --minchange_pct 3 --sort change_pct --limit 10 --columns code,name,price,change_pct
& $gl quote 300750.SZ,000001.SZ @point
& $gl minute --code 300750.SZ @point --tail 3
& $gl chart --code 300750.SZ @point --adj qfq --count 60 --path series.macd.hist --tail 3
```

盘中原样传递 `at`，包括空格和小数位。当 `current=false`、`feed.stale=true`、`freshnessError` 或版本过期出现时，把结果当作此前观察，重新取总览并重做相关下钻。`quote` 和 `scan` 对未附服务状态的实时报价额外核对一次本机进程状态。仅接受同版本标志。即使某行 `updated=true`，也不能推断整批仍为最新。不同版本、不同日期和口径的结果不可直接相减。

## 信号和反证

- `scan` 默认按成交额降序取 20 行。`count` 为完整命中数，`miss` 为未命中，`unknown` 为证据不足，`excluded` 为不在范围内的请求代码。空值不能当作 0。取全部命中可用 `--whole 1`。分页检查 `offset`、`listHash` 及 `observation.version`。`selection` 给出本次收到和输出的行数以及是否截断。
- 条件和单位可查 `screen --view conditions`，公式可查 `screen --view functions`。先在小名单试算，再扩大范围。`--decisions 1` 会附上范围内逐股证据，全市场使用时输出较大。`completed=true` 只用于窗口条件。
- `pulse` 的 `--tail` 取最后若干个采样点，点数不代表分钟数。比较昨日同期要核对 `previous`、时间戳、来源及精度。缺口留空。指定 `--until` 得到截止时刻的历史重建，`archive` 查保存过的原始观察。

```powershell
$fx = '[{"id":"fx1","kind":"bool","expr":"exist(close > ma(close,5),1)","completed":true}]'
& $gl scan --codes 300750.SZ --fields code,price,fx1 --formulas $fx --where '{"field":"fx1","eq":true}' --decisions 1
& $gl pulse --panels 1 --tail 5 --columns up,down,median
& $gl pulse --panels 1 --side previous --tail 5 --columns up,down,median
& $gl quote 300750.SZ --date 20261211 --until 11:00
& $gl chart --code 300750.SZ --date 20261211 --until 11:00 --count 30 --tail 1
```

## 命令契约与验收

无参数或 `-h` 查帮助。参数支持 `--date 20261211`、`--date=20261211` 和 `date=20261211`。时间按上海时区。`--timeout` 单位为秒。`--port` 仅支持本机。模型优先读默认 JSON。未裁剪的原始命令保留 Web 接口响应，快捷命令做字段选择或补充返回范围和状态。`-f table` 供人阅读，`-f csv` 仅导出所选表格，部分异常写在标准错误中。

| 退出码 | 处理 |
|---|---|
| 0 | 从标准输出取结果，检查覆盖、来源、缺失和时点 |
| 1 | 服务拒绝查询或结果无法按指定列输出，读取标准错误的 JSON |
| 2 | 命令、重复选项或参数写法错误，查子命令帮助 |
| 3 | 无法连接、超时、错误服务或响应无效，核查进程与端口 |

独立 CLI 无启动、保存或维护入口。需要保存研究截面或执行历史维护时参见 [Web 自带命令](README.md#维护与验证)。

在 `src` 下运行 `go test -count=1 ./internal/cli` 验证参数、响应、时点、错误、精度、并发。另有 `node cli_acceptance.cjs 28416 ..\guanlan-cli.exe` 用于接入已有的隔离回包服务。需要完整收盘的全市场、行业、资金、昨日采样和宁德时代分钟资产。脚本先检查隔离标志，并发核验全行业、筛选、图表及跨日结果，禁止指向正式服务。发布包不含行情资产。
