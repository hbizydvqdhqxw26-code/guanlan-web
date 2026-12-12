import {useContext, useEffect, useState, type ReactNode} from 'react'
import {RefreshCw} from 'lucide-react'
import {FeedScope, peekFeed, refreshAllFeeds, refreshFeed, useFeedTick, type FeedState} from '../core/feed'
import {pendingRetryMs, retryText, type RetryState} from '../core/retry'
import {cn} from '../lib/cn'
import {asOfText} from '../lib/format'

// 容器内的状态行：首载、真实为空、部分缺失、无缓存失败、有缓存失败（v2.1 §10）；
// 取数失败自动重取期间显示「第 n 次 · x 秒后」；刷新入口始终可达（R-WB-123）。

export function PanelEmpty({children}: {children: ReactNode}) {
  // 错误串里常有不可断行的长 token（接口名/路径/URL），窄容器（128px 档）下会把面板撑出横向溢出。
  // 实测：只在外层加 min-w-0 不够——真正撑开的是传给它的那个块（flex item 的 min-width:auto），
  // 所以套一层 min-w-0 break-words；128/180/194/300 四档实测 panel.scrollWidth == 面板宽。
  return (
    <div className="flex min-w-0 flex-1 items-center justify-center px-6 text-center text-[12.5px] leading-relaxed text-muted">
      <div className="min-w-0 break-words">{children}</div>
    </div>
  )
}

export type PanelStatusTone = 'stale' | 'partial' | 'empty' | 'error' | 'info'

/** 面板内统一的文档流状态横条（不浮在图表或表格上方遮挡数据）：
 *  - stale：有旧数据但刷新失败——左侧突出旧数据的时点徽标，右侧说明未更新原因；
 *  - partial：只取到部分数据——警示色标「部分缺失」并点名缺项，下方已取数据照常可读；
 *  - empty：源正常返回、确认零条记录——中性灰底，绝不用报错警示色；
 *  - error：当前子池或筛选无旧数据失败——警示色说明未取到（与真实 0 条区分）；
 *  - info：周期或口径说明——中性样式。 */
export function PanelStatusBar({
  tone,
  asOf,
  title,
  action,
  compact = false,
  className,
  children,
}: {
  tone: PanelStatusTone
  /** stale 时突出显示的旧数据时点（如 2026-11-06 15:00） */
  asOf?: string | null
  title?: string
  action?: ReactNode
  compact?: boolean
  className?: string
  children: ReactNode
}) {
  const warn = tone === 'partial' || tone === 'error'
  const surface = warn
    ? 'bg-warn-bg text-warn ring-1 ring-warn/20'
    : 'bg-tile text-muted ring-1 ring-line-soft'
  const stamp = asOf && asOf !== '—' ? asOf : '时点未知'

  return (
    <div
      role={warn || tone === 'stale' ? 'status' : undefined}
      data-panel-status={tone}
      title={title}
      className={cn(
        'anim-status-in mx-3.5 my-1.5 flex flex-none justify-between gap-x-2 rounded-[9px] text-[11.5px] leading-snug',
        compact ? 'my-1 flex-nowrap items-center px-2.5 py-1 text-[11px]' : 'flex-wrap items-baseline gap-y-1 px-3 py-1.5 break-words',
        surface,
        className,
      )}
    >
      <div
        className={cn(
          'flex min-w-0 flex-1 gap-x-1.5',
          compact ? 'flex-nowrap items-center overflow-hidden' : 'flex-wrap items-baseline gap-y-0.5',
        )}
      >
        {tone === 'stale' && (
          <span className="num flex-none rounded-[5px] bg-panel px-1.5 py-0.5 text-[11px] leading-none font-semibold text-fg shadow-2xs ring-1 ring-line">
            旧数据 · {stamp}
          </span>
        )}
        {tone === 'partial' && <span className="flex-none font-semibold">部分缺失 ·</span>}
        <span className={cn('min-w-0', compact ? 'truncate' : 'break-words')}>{children}</span>
      </div>
      {action}
    </div>
  )
}

export function PanelError({children}: {children: ReactNode}) {
  return <div className="anim-status-in mx-3.5 my-1.5 min-w-0 rounded-[9px] bg-tile px-3 py-1.5 text-[11.5px] break-words text-muted ring-1 ring-line-soft">{children}</div>
}

export function PanelFoot({left, right}: {left?: ReactNode; right?: ReactNode}) {
  return (
    <footer className="flex h-7 flex-none items-center justify-between gap-2 border-t border-row-line px-3.5 text-[11px] text-faint">
      <span className="min-w-0 truncate">{left}</span>
      <span className="num flex-none whitespace-nowrap">{right}</span>
    </footer>
  )
}

/** 重试倒计时：只在等待下一次重试时每 0.5 秒走一格，让「x 秒后」是活的，而不是一个定格数字。 */
function useRetryCountdown(retry: RetryState | null | undefined): number | null {
  const planned = pendingRetryMs(retry)
  const [left, setLeft] = useState<number | null>(null)
  useEffect(() => {
    if (planned == null) { setLeft(null); return }
    const until = Date.now() + planned
    setLeft(Math.ceil(planned / 1000))
    const t = setInterval(() => setLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000))), 500)
    return () => clearInterval(t)
  }, [planned, retry?.attempt])
  return left
}

/** 图表类容器自己画「本次未更新」那一行（日K/分时/大盘温度/市场宽度）：把自动重试进度接在它后面。
 *  文案与判定都来自 core/retry 的同一份，不在这里另写一套。 */
export function FeedRetryNote({feed}: {feed: FeedState<unknown>}) {
  const scoped = useContext(FeedScope)
  const retry = feed.retry ?? null
  const left = useRetryCountdown(retry)
  if (scoped) return null // 画布面板由 PanelFrame 统一呈现进度与刷新，避免每个消费者重复实现。
  return (
    <span className="text-faint">
      {retry && <>{' · '}{retryText(retry, left)}</>}
      <RefreshButton feedKey={feed.key} />
    </span>
  )
}

/** 所有面板共用；登记来自 useFeed 的真实订阅，包含多来源面板与对话框里的子投影。 */
export function PanelFeedRefresh({feedKeys, title}: {feedKeys: string[]; title: string}) {
  useFeedTick()
  if (!feedKeys.length) return null
  const busy = feedKeys.some(key => peekFeed(key).refreshing)
  return (
    <button
      type="button"
      className="ib flex-none"
      aria-label={`刷新${title}`}
      aria-busy={busy}
      data-feed-refresh={feedKeys.join(' ')}
      title={busy ? '正在刷新本面板数据' : '刷新本面板数据'}
      onClick={() => feedKeys.forEach(refreshFeed)}
    >
      <RefreshCw size={14} className={busy ? 'motion-safe:animate-spin' : undefined} />
    </button>
  )
}

export function PanelFeedRetry({feedKeys}: {feedKeys: string[]}) {
  useFeedTick()
  const pending = feedKeys.map(key => peekFeed(key)).filter(f => f.retry)
  const feed = pending.find(f => !f.retry?.exhausted) ?? pending[0]
  const retry = feed?.retry
  const left = useRetryCountdown(retry)
  if (!retry) return null
  return (
    <div role="status" data-feed-retry className="flex-none px-2.5 pb-1 text-[11px] leading-relaxed text-muted">
      {pending.length > 1 ? `${pending.length} 项数据待恢复 · ` : ''}{retryText(retry, left)}
    </div>
  )
}

/** 手动刷新：复用 feed 层既有的 refreshFeed（只重取这一条），没有 key 的合成态刷新全部。 */
function RefreshButton({feedKey}: {feedKey?: string}) {
  return (
    <button
      type="button"
      onClick={() => (feedKey ? refreshFeed(feedKey) : refreshAllFeeds())}
      className="ml-2 shrink-0 rounded-ctl px-1.5 py-0.5 text-[11px] text-muted ring-1 ring-line hover:bg-hover hover:text-fg"
    >
      刷新
    </button>
  )
}

/** 按投影状态选一种呈现：有数据就显示数据（失败时顶部标出旧数据时点，可选标出部分缺失），没数据时显示加载或错误。
 *  画布内由 PanelFrame 统一提供重试进度和常驻刷新；独立使用时在错误行提供同一个恢复入口。
 *  「正在建全市场快照」是加载态不是失败（R-WB-160），文案来自 feed.building。 */
export function FeedGate<T>({
  feed,
  loading,
  showPartial = false,
  children,
}: {
  feed: FeedState<T>
  loading: string
  /** 是否在顶部直接提示 feed.quality === 'partial' 的缺项说明 */
  showPartial?: boolean
  children: (data: T) => ReactNode
}) {
  const scoped = useContext(FeedScope)
  const retry = feed.retry ?? null
  const left = useRetryCountdown(retry)
  const line = !scoped && retry ? retryText(retry, left) : null
  const refresh = !scoped ? <RefreshButton feedKey={feed.key} /> : null
  const rawError = feed.errorCause != null
    ? String((feed.errorCause as {message?: string})?.message ?? feed.errorCause)
    : (feed.error ?? undefined)
  if (feed.data == null) {
    if (feed.quality === 'error') {
      return (
        <PanelEmpty>
          <div title={rawError}>
            <div>{feed.error}</div>
            {line && <div className="mt-1 flex items-center justify-center text-faint">{line}{refresh}</div>}
            {!line && refresh && <div className="mt-1 flex items-center justify-center text-faint">{refresh}</div>}
          </div>
        </PanelEmpty>
      )
    }
    return <PanelEmpty>{feed.building ?? loading}</PanelEmpty>
  }
  return (
    <>
      {feed.quality === 'error' && (
        <PanelStatusBar
          tone="stale"
          asOf={asOfText(feed.asOf, feed.fetchedAt)}
          title={rawError}
          action={refresh}
        >
          本次未更新：{feed.error}{line ? ` · ${line}` : ''}
        </PanelStatusBar>
      )}
      {showPartial && feed.quality === 'partial' && feed.error && (
        <PanelStatusBar tone="partial" title={rawError} action={refresh}>
          {feed.error}{line ? ` · ${line}` : ''}
        </PanelStatusBar>
      )}
      {children(feed.data)}
    </>
  )
}
