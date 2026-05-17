/**
 * 全局轻量通知。
 *
 * 历史实现基于 `@radix-ui/react-toast` 自管单条 notice 队列 + 自定义 CSS module；
 * 本版本把内核换成 `sonner`，原生支持 toast 堆叠 / swipe / a11y 焦点回归 / 键盘 (alt+T 默认热键)，
 * `GlobalMessageApi` 与 `useGlobalMessage()` hook 保持 1:1 兼容，60+ 调用点零改动。
 *
 * 兼容性注意：
 *  - `actionNode`（任意 React 节点）历史上类型存在但无任何 callsite 使用；保留字段以避免类型 break，
 *    运行时不再渲染 —— 真正需要自定义 JSX 的场景应直接走 `sonner` 的 `toast.custom()`。
 *  - `showClose` 全量调用都传 `true`，与新的 `<Toaster closeButton />` 默认一致，因此该字段
 *    现在退化为「显式覆盖关闭按钮」的开关。
 */
import React, { createContext, useContext, useMemo } from 'react'
import { toast,Toaster } from 'sonner'

// sonner v2 不再自动注入样式，需要 ESM 端显式导入；放在 Provider 旁边而非全局 entry，
// 是为了让 toast 样式与 Provider 处于同一个依赖闭包，方便后续做 lazy / scoped 加载。
import 'sonner/dist/styles.css'

export type GlobalMessageTone = 'error' | 'warning' | 'success' | 'info'

export interface GlobalMessageOptions {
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

export interface GlobalMessageApi {
  open: (options: GlobalMessageOptions) => void
  success: (options: Omit<GlobalMessageOptions, 'tone'>) => void
  info: (options: Omit<GlobalMessageOptions, 'tone'>) => void
  warning: (options: Omit<GlobalMessageOptions, 'tone'>) => void
  error: (options: Omit<GlobalMessageOptions, 'tone'>) => void
  clear: () => void
}

const GlobalMessageContext = createContext<GlobalMessageApi | null>(null)

function dispatchToast(options: GlobalMessageOptions): void {
  const tone: GlobalMessageTone = options.tone ?? 'info'
  const toastFn =
    tone === 'success'
      ? toast.success
      : tone === 'error'
        ? toast.error
        : tone === 'warning'
          ? toast.warning
          : toast.info

  const action =
    options.actionLabel && options.onAction
      ? { label: options.actionLabel, onClick: options.onAction }
      : undefined

  toastFn(options.title, {
    description: options.description,
    duration: options.duration,
    closeButton: options.showClose ?? true,
    action,
    onDismiss: options.onClose ? () => options.onClose?.() : undefined,
    onAutoClose: options.onClose ? () => options.onClose?.() : undefined,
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
}: {
  children: React.ReactNode
}): React.ReactElement {
  // API 是无状态的 —— sonner 通过模块级 store 派发，不需要重新绑定到 React 树。
  // 仍包一层 Context，是为了维持 `useGlobalMessage()` 的"必须在 Provider 内"契约和测试桩点。
  const api = useMemo(() => globalMessageApi, [])

  return (
    <GlobalMessageContext.Provider value={api}>
      {children}
      <Toaster
        position="top-right"
        richColors
        closeButton
        duration={5000}
        expand
        toastOptions={{
          classNames: {
            toast: 'velar-toast',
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
