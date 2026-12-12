import {cn} from '../lib/cn'
import {useStore} from '../core/store'
import {dismissToast, runToastAction, toasts} from '../core/toast'

// 提示条容器：画布下方居中，最多三条。role=status + aria-live=polite，读屏会念出来；
// 不 focus、不挡住画布中央的内容，动作是个普通按钮，Tab 得到。

export function ToastHost() {
  const list = useStore(toasts, s => s)
  if (!list.length) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-(--z-toast) flex flex-col items-center gap-2" role="status" aria-live="polite">
      {list.map(t => (
        <div
          key={t.id}
          className={cn(
            'pointer-events-auto anim-rise flex max-w-[520px] items-center gap-3 rounded-panel border px-3 py-2 text-[12.5px] shadow-float',
            t.tone === 'error' ? 'border-transparent bg-warn-bg text-warn' : 'border-line bg-float text-fg',
          )}
        >
          <span className="min-w-0">{t.text}</span>
          {t.action && (
            <button
              type="button"
              onClick={() => runToastAction(t.id)}
              className="flex-none rounded-ctl px-2 py-0.5 font-medium text-link hover:bg-hover"
            >
              {t.action.label}
            </button>
          )}
          <button type="button" aria-label="关闭提示" onClick={() => dismissToast(t.id)} className="flex-none text-faint hover:text-fg">
            ×
          </button>
        </div>
      ))}
    </div>
  )
}
