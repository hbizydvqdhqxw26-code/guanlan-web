import {Component, type ReactNode} from 'react'

// 容器错误边界（骨架审计第 8 条）：一格渲染抛错只坏这一格，别的格与顶栏照常工作，
// 出错的那格原地「重试」。容器头留在边界外——坏了也还能拖动、能移除。

/** 测试注入：地址带 `?wb_crash=<容器 id>` 时，该格第一次渲染抛错；点「重试」即恢复。
 *  只在构造状态时读一次，不用模块级「抛过了」标记——React 并发渲染失败后会同步重渲一遍，
 *  用全局标记会被那次重渲吃掉，边界反而接不到错。 */
function injectWanted(panelId: string): boolean {
  if (typeof location === 'undefined') return false
  return new URLSearchParams(location.search).get('wb_crash') === panelId
}

/** 探针必须是被边界包住的子组件：边界接得住子组件抛的错，接不住自己 render 抛的错。 */
export function CrashProbe({crash, children}: {crash: boolean; children: ReactNode}) {
  if (crash) throw new Error('注入的渲染错误（?wb_crash）')
  return <>{children}</>
}

export class PanelBoundary extends Component<{panelId: string; title: string; children: ReactNode}, {error: Error | null; crash: boolean}> {
  state: {error: Error | null; crash: boolean} = {error: null, crash: injectWanted(this.props.panelId)}

  static getDerivedStateFromError(error: Error) {
    return {error}
  }

  componentDidCatch(error: Error) {
    // 控制台留一份原文；界面上只给一句
    console.error('[panel] 渲染出错：', error)
  }

  render() {
    if (!this.state.error) {
      return <CrashProbe crash={this.state.crash}>{this.props.children}</CrashProbe>
    }
    return (
      <div role="alert" className="flex h-full min-h-0 flex-col items-center justify-center gap-2 p-4 text-center">
        <p className="text-[12.5px] text-muted">「{this.props.title}」这一格渲染出错了</p>
        <p className="max-w-full truncate text-[11.5px] text-faint" title={String(this.state.error.message ?? this.state.error)}>
          {String(this.state.error.message ?? this.state.error)}
        </p>
        <button type="button" className="btn" onClick={() => this.setState({error: null, crash: false})}>重试</button>
      </div>
    )
  }
}
