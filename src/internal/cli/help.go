// Package cli is the local HTTP client shared by the Web binary and guanlan-cli.
package cli

import (
	"fmt"
	"runtime/debug"
	"strings"
)

const DefaultAddress = "127.0.0.1:17866"

func Version() string {
	info, ok := debug.ReadBuildInfo()
	rev, dirty := "dev", ""
	if ok {
		for _, s := range info.Settings {
			switch s.Key {
			case "vcs.revision":
				rev = s.Value
			case "vcs.modified":
				if s.Value == "true" {
					dirty = "+modified"
				}
			}
		}
	}
	return rev + dirty
}

type spec struct{ name, desc, keys, example string }

const point = "date until asof"
const observe = point + " mode"

var commands = []spec{
	{"overview", "一屏总览，单次观察的指数、广度、情绪与覆盖", observe, ""},
	{"boards", "按工作台顺序列出板块，默认行业", point + " group", "--top 5 --columns code,name,quote.memberMedianPct,quote.share"},
	{"members", "板块名单与涨跌分布", point + " board", "--board BK1033.DC --top 10"},
	{"scan", "证券表筛选，按条件排序，有效金额单位为元", point + " codes board q fields min... max... sort order limit offset formulas where", "--suspended false --is_st false --minamount 100000000 --minchange_pct 3 --sort change_pct --limit 10"},
	{"doctor", "检查连接、服务进程与行情阶段", "", ""},
	{"quote", "证券报价，支持多个代码，金额为元", point + " code codes", "--code 300750.SZ,000001.SZ --format table"},
	{"market", "涨跌家数与市场广度", observe, "--format table"},
	{"observe", "市场、指数、情绪与分组名单。实时下钻用返回的 at 作为 asof", observe + " group panels", "--date 20261211 --until 11:00 --group up --format table --top 10"},
	{"indices", "指数点位及涨跌幅", observe, "--format table"},
	{"sentiment", "涨跌停、炸板与连板梯队", observe, "--format table"},
	{"trend", "指数分时和沪深成交进度", observe + " panels", "--format table"},
	{"pulse", "实采走势及昨日同期，panels=1 返回工作台曲线", observe + " panels idx side quick", "--panels 1"},
	{"cycle", "近十日对照，idx 取 0 到 4", observe + " panels idx", "--idx 0"},
	{"desk", "工作台。view 可选 stocks、boards、members、flow、minute、sparks、kline、search、chartSearch", point + " view group board code codes direction q period adj", "--view members --board BK1033.DC --format table --top 10"},
	{"flow", "个股资金，direction 取 in 或 out，注意资金日期", "date direction", "--direction in --format table --top 10"},
	{"sectors", "板块。group 可选 industry、concept、region、primary、detail、theme、basic", "date group", "--group industry"},
	{"watch", "自选行情、分组和板块成员变动", "date until asof list members changes definition code cursor", "--format table"},
	{"minute", "个股分时", point + " code", "--code 300750.SZ --format csv"},
	{"stock", "个股日周月 K 线与指标", point + " code period adj", "--code 300750.SZ --period D --adj raw"},
	{"chart", "超级图表。周期 D/W/M/1/5/15/30/60，复权 raw/qfq/hfq，count 为 1 到 8000", point + " code period adj count studies custom signal predicate definition memberBoard", "--code 300750.SZ --period D --adj qfq --count 20"},
	{"indicators", "指标和自定义指标目录", "", ""},
	{"book", "最新单股盘口", "code", "--code 300750.SZ"},
	{"screen", "选股。表模式金额为元，普通模式金额筛选为亿元。view 可用 table、conditions、functions、validate", "date q codes board sector tag theme pool nost bin above venue study sort order limit offset view preset", "--view table --fields code,name,price,change_pct --limit 10 --format table"},
	{"archive", "读取本机原始采样和已保存研究截面", "date id asof", "--date 20261215"},
	{"history", "多日历史汇总", "date days code sector", "--days 10"},
	{"track", "按起始交易日跟踪名单", "date anchor pool sector", "--anchor 20261211 --pool zt"},
	{"papers", "个股公告 notice 或研报 report", "code date kind", "--code 300750.SZ --kind notice"},
	{"lhb", "龙虎榜及指定证券席位", "code date", "--date 20261211"},
	{"calendar", "上海交易日历，clock=1 仅读时钟", "clock", "--clock 1"},
	{"feed", "当前行情帧、时点与覆盖", "code asof", "--code 300750.SZ"},
	{"live", "最新行情帧，休市重启后可能暂无实时帧", "", ""},
	{"stats", "服务进程、缓存、请求统计", "", ""},
}

func lookup(name string) (spec, bool) {
	for _, s := range commands {
		if s.name == name {
			return s, true
		}
	}
	return spec{}, false
}

const global = `选项
  -h, --help             无需启动服务即可查帮助
  -v, --version          查看本地构建版本
  -f, --format 格式      json（默认）、table 或 csv
  --columns 字段,字段    只取指定列，支持 quote.memberMedianPct 等路径
  --path 路径            选择数据，如 packet.data.rows 或 series.macd.hist
  --top 行数 / --tail 行数   取返回结果首尾 N 行，保留原顺序，JSON 附范围与截断标记
  --timeout 秒数         请求超时，普通查询默认 120 秒
  --port 端口            仅限 127.0.0.1，默认 17866
参数可写 --date 20261211、--date=20261211 或 date=20261211。时间按上海时区。
退出码 0 成功，1 查询或输出错误，2 用法错误，3 无法连接或响应无效。
`

func Help(addr string, web bool, topic string) string {
	app := "guanlan-cli"
	if web {
		app = "guanlan-web"
	}
	var b strings.Builder
	fmt.Fprintf(&b, "观澜 Web • 本机行情研究   http://%s\n", addr)
	if topic == "" {
		fmt.Fprintf(&b, "用法  %s <命令> [--参数 值] [选项]\n      %s help <命令>\n\n", app, app)
		fmt.Fprintf(&b, "快速开始\n  %s doctor\n  %s quote 300750.SZ --format table\n  %s market --format table\n\n", app, app, app)
		if web {
			b.WriteString("  serve [配置文件路径]   启动服务（无参数同样启动）\n  history-data           本地历史维护\n")
		}
		for _, s := range commands {
			fmt.Fprintf(&b, "  %-12s %s\n", s.name, s.desc)
		}
	} else if topic == "serve" && web {
		return b.String() + "guanlan-web serve [配置文件路径]   从项目根目录运行 start.cmd 可读取 local-config.path。\n"
	} else if topic == "history-data" && web {
		return b.String() + "guanlan-web history-data status | prepare input=清单.json | revise input=修订.json | read code=... from=... date=... | update date=... | fill from=... date=... [codes=...] [fields=daily,adj_factor,suspend_d] [config=...]\n"
	} else if s, ok := lookup(topic); ok {
		fmt.Fprintf(&b, "%s  %s\n示例  %s %s %s\n", s.name, s.desc, app, s.name, s.example)
		if s.keys != "" {
			fmt.Fprintf(&b, "参数  %s\n", s.keys)
		}
		if s.name == "screen" || s.name == "scan" {
			b.WriteString("表模式还可用 fields、exchange、whole、decisions、definition、formulas、where、is_st、suspended 和 min/max 数值过滤。普通模式可用 minpct、maxpct、minamount 等。\n")
		}
		if s.name == "scan" {
			b.WriteString("默认按成交额降序返回 20 行，--whole 1 取完整名单。用 screen --view conditions 查条件和单位，--decisions 1 查看逐股命中、未命中和未知原因。\n")
		}
		if web && s.name == "archive" {
			b.WriteString("显式保存  guanlan-web archive save=1 date=YYYYMMDD codes=300750.SZ fields=code,name,price,change_pct\n")
		}
	} else {
		return ""
	}
	return b.String() + "\n" + global
}
