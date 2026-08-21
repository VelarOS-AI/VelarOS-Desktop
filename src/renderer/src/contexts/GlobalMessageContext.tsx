/**
 * 全局轻量通知。
 *
 * 历史实现基于旧通知组件自管单条通知队列和样式模块；
 * 本版本把内核换成 `sonner`，原生支持通知堆叠、滑动、可访问性焦点回归和键盘热键，
 * `GlobalMessageApi` 与 `useGlobalMessage()` 保持 1:1 兼容，60+ 调用点零改动。
 *
 * 兼容性注意：
 *  - `actionNode`（任意 React 节点）历史上类型存在但无任何调用点使用；保留字段以避免类型破坏，
 *    运行时不再渲染；真正需要自定义 JSX 的场景应直接走 `sonner` 的自定义通知。
 *  - `showClose` 全量调用都传 `true`，与新的 `<Toaster closeButton />` 默认一致，因此该字段
 *    现在退化为「显式覆盖关闭按钮」的开关。
 *  - 视觉：关闭 `richColors`，类型语义主要由左侧图标表达；卡片仍使用 sonner 默认中性底/描边/阴影。
 *    短时间（`DEDUPE_WINDOW_MS`）内相同指纹的通知会合并为一次展示。
 */
import React, { createContext, useContext, useMemo } from 'react'
import { isPresent, optionalWhen, optionalWhenLazy } from '@velaros-ai/core'
import { toast, Toaster } from 'sonner'

import {
  type GlobalMessagePosition,
  resolveGlobalMessageToasterLayout,
} from './globalMessageToasterLayout'

// sonner v2 不再自动注入样式，需要模块端显式导入；放在 Provider 旁边而非全局入口，
// 是为了让通知样式与 Provider 处于同一个依赖闭包，方便后续做懒加载或作用域加载。
import 'sonner/dist/styles.css'
import '@/styles/contexts/GlobalMessage.css'

type GlobalMessageTone = 'error' | 'warning' | 'success' | 'info'

interface GlobalMessageOptions {
  title: string
  description?: string
  tone?: GlobalMessageTone
  duration?: number
  actionLabel?: string
  /**
   * 兼容字段：历史接口允许传入任意 React 节点作为 action 槽位；当前实现不再渲染该节点。
   * 真正需要自定义 JSX，请直接调用 `toast.custom()`。
   */
  actionNode?: React.ReactNode
  showClose?: boolean
  onAction?: () => void
  onClose?: () => void
}

// check:dead-export-ok 声明生成需要给跨模块导出的稳定通知 hooks 提供可命名返回类型。
export interface GlobalMessageApi {
  open: (options: GlobalMessageOptions) => void
  success: (options: Omit<GlobalMessageOptions, 'tone'>) => void
  info: (options: Omit<GlobalMessageOptions, 'tone'>) => void
  warning: (options: Omit<GlobalMessageOptions, 'tone'>) => void
  error: (options: Omit<GlobalMessageOptions, 'tone'>) => void
  clear: () => void
}

const GlobalMessageContext = createContext<Nullable<GlobalMessageApi>>(null)

/** 同一指纹在窗口内重复唤起时忽略，避免连点或轮询导致刷屏 */
const DEDUPE_WINDOW_MS = 4000
const DEDUPE_PRUNE_MIN_INTERVAL_MS = 30_000
let dedupeLastPruneAt = 0
const dedupeRecent = new Map<string, number>()

function makeToastDedupeFingerprint(options: GlobalMessageOptions): string {
  const tone: GlobalMessageTone = options.tone ?? 'info'
  return JSON.stringify([tone, options.title, options.description ?? '', options.actionLabel ?? ''])
}

function pruneStaleDedupeEntries(now: number): void {
  if (now - dedupeLastPruneAt < DEDUPE_PRUNE_MIN_INTERVAL_MS && dedupeRecent.size < 80) return
  dedupeLastPruneAt = now
  for (const [key, at] of dedupeRecent) {
    if (now - at > DEDUPE_WINDOW_MS) {
      dedupeRecent.delete(key)
    }
  }
}

function shouldSkipDuplicateToast(options: GlobalMessageOptions, now: number): boolean {
  const key = makeToastDedupeFingerprint(options)
  const last = dedupeRecent.get(key)
  if (isPresent(last) && now - last < DEDUPE_WINDOW_MS) return true
  dedupeRecent.set(key, now)
  pruneStaleDedupeEntries(now)
  return false
}

function dispatchToast(options: GlobalMessageOptions): void {
  if (shouldSkipDuplicateToast(options, Date.now())) return

  const tone: GlobalMessageTone = options.tone ?? 'info'
  const toastFn =
    tone === 'success'
      ? toast.success
      : tone === 'error'
        ? toast.error
        : tone === 'warning'
          ? toast.warning
          : toast.info

  const action = optionalWhenLazy(options.actionLabel && options.onAction, () => ({
    label: options.actionLabel!,
    onClick: options.onAction!,
  }))
  const hasOnClose = !!options.onClose
  const onClose = optionalWhen(hasOnClose, () => options.onClose?.())

  toastFn(options.title, {
    description: options.description,
    duration: options.duration,
    closeButton: options.showClose ?? true,
    action,
    onDismiss: onClose,
    onAutoClose: onClose,
  })
}

const globalMessageApi: GlobalMessageApi = {
  open: dispatchToast,
  success: (options) => dispatchToast({ ...options, tone: 'success' }),
  info: (options) => dispatchToast({ ...options, tone: 'info' }),
  warning: (options) => dispatchToast({ ...options, tone: 'warning' }),
  error: (options) => dispatchToast({ ...options, tone: 'error' }),
  clear: () => {
    toast.dismiss()
  },
}

export function GlobalMessageProvider({
  children,
  position = 'top-right',
  semanticIconColors = true,
}: {
  children: React.ReactNode
  position?: GlobalMessagePosition
  semanticIconColors?: boolean
}): React.ReactElement {
  // API 是无状态的 —— sonner 通过模块级 store 派发，不需要重新绑定到 React 树。
  // 仍包一层 Context，是为了维持 `useGlobalMessage()` 的"必须在 Provider 内"契约和测试桩点。
  const api = useMemo(() => globalMessageApi, [])
  const toasterLayout = resolveGlobalMessageToasterLayout(position)
  const toasterClassName = semanticIconColors
    ? 'velar-toast-region velar-toast-region-semantic-icons'
    : 'velar-toast-region'

  return (
    <GlobalMessageContext.Provider value={api}>
      {children}
      <Toaster
        className={toasterClassName}
        position={toasterLayout.position}
        offset={toasterLayout.offset}
        mobileOffset={toasterLayout.mobileOffset}
        closeButton
        duration={5000}
        expand
        toastOptions={{
          classNames: {
            toast: 'velar-toast',
            closeButton: 'velar-toast-close-button',
            actionButton: 'velar-toast-action-button',
            cancelButton: 'velar-toast-cancel-button',
          },
        }}
      />
    </GlobalMessageContext.Provider>
  )
}

export function useGlobalMessage(): GlobalMessageApi {
  const context = useContext(GlobalMessageContext)
  if (!context) {
    throw new RendererError('useGlobalMessage must be used within GlobalMessageProvider')
  }

  return context
}
