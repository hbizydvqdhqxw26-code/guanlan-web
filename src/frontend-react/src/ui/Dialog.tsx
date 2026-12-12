import type {ReactNode} from 'react'
import {Dialog as RadixDialog} from 'radix-ui'
import {X} from 'lucide-react'
import {cn} from '../lib/cn'

export interface ModalDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
  footer?: ReactNode
  className?: string
}

/** 薄封装 radix-ui Dialog：焦点锁定、ESC 收口、防拖拽误关遮罩，层级走语义 --z-modal。 */
export function ModalDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
}: ModalDialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-(--z-modal) bg-black/45 backdrop-blur-[1px]" />
        <RadixDialog.Content
          className={cn(
            'fixed left-1/2 top-1/2 z-(--z-modal) flex max-h-[86vh] w-[min(92vw,680px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-panel border border-line bg-float text-fg shadow-float outline-none',
            className,
          )}
        >
          <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
            <div className="min-w-0">
              <RadixDialog.Title className="text-[14px] font-semibold text-fg">{title}</RadixDialog.Title>
              {description && (
                <RadixDialog.Description className="mt-0.5 text-[11px] text-faint">
                  {description}
                </RadixDialog.Description>
              )}
            </div>
            <RadixDialog.Close
              type="button"
              aria-label="关闭弹窗"
              className="ib size-7 shrink-0 rounded-ctl text-faint hover:bg-hover hover:text-fg"
            >
              <X className="size-4" />
            </RadixDialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-auto px-4 py-3">{children}</div>
          {footer && (
            <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-2.5">
              {footer}
            </div>
          )}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  )
}
