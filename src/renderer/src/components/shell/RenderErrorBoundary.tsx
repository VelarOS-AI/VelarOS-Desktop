/**
 * 渲染错误边界：捕获子树 render/生命周期异常，降级为 fallback 并写日志，避免白屏整页。
 *
 * 适用场景：
 *  - 全局兜底（RootRuntime 外壳）：任何页面渲染异常降级为整页错误结果 + 重新加载；
 *  - 消息级降级（聊天 transcript）：模型生成内容（markdown/tool block/artifact）渲染
 *    异常时只牺牲该消息，其余对话不受影响。
 *
 * 关键 props：`fallback(error, reset)` 决定降级 UI；`resetKeys` 变化时自动清除错误态
 * 重试渲染（如流式更新替换了出错的消息内容）。
 */
import React from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Alert } from '@velaros/ui/primitives/display/Alert'
import { Result } from '@velaros/ui/primitives/display/Result'

import { useI18n } from '@/i18n'

import styles from '@/styles/components/shell/RenderErrorBoundary.module.css'

interface RenderErrorBoundaryProps {
  /** 降级渲染；`reset` 供「重试」交互清除错误态后重渲染子树。 */
  fallback: (error: Error, reset: () => void) => React.ReactNode
  /** 任一元素引用变化即清除错误态自动重试（浅比较）。 */
  resetKeys?: readonly unknown[]
  /** 日志与排查用的边界标识（如 app-shell / chat-message）。 */
  scope: string
  children: React.ReactNode
}

interface RenderErrorBoundaryState {
  error: Nullable<Error>
}

function areResetKeysEqual(
  left: LooseOptional<readonly unknown[]>,
  right: LooseOptional<readonly unknown[]>
): boolean {
  if (left === right) return true
  if (!left || !right || left.length !== right.length) return false

  return left.every((value, index) => Object.is(value, right[index]))
}

export class RenderErrorBoundary extends React.Component<
  RenderErrorBoundaryProps,
  RenderErrorBoundaryState
> {
  state: RenderErrorBoundaryState = { error: null }

  public static getDerivedStateFromError(error: Error): RenderErrorBoundaryState {
    return { error }
  }

  public componentDidCatch(error: Error, info: React.ErrorInfo): void {
    // 惰性取 logger：本模块可能在测试桩替换全局 Log 的窗口期被加载，避免模块级捕获坏引用。
    Log.tag('render-error-boundary').error('子树渲染异常，已降级为 fallback', {
      scope: this.props.scope,
      error,
      componentStack: info.componentStack,
    })
  }

  public componentDidUpdate(prevProps: RenderErrorBoundaryProps): void {
    if (!this.state.error) return
    if (areResetKeysEqual(prevProps.resetKeys, this.props.resetKeys)) return

    this.reset()
  }

  private readonly reset = (): void => {
    this.setState({ error: null })
  }

  public render(): React.ReactNode {
    if (this.state.error) return this.props.fallback(this.state.error, this.reset)

    return this.props.children
  }
}

/** 全局兜底的整页降级：错误结果 + 重新加载。挂在 I18nProvider 之下才能取到文案。 */
export function AppShellRenderFailureResult({ error }: { error: Error }): React.ReactElement {
  const { t } = useI18n()

  return (
    <Result
      className={styles.appShellRenderFailureResult}
      tone="error"
      title={t('common.renderErrorTitle')}
      subTitle={error.message || t('common.renderErrorSubtitle')}
      extra={
        <Button
          variant="secondary"
          onClick={() => {
            window.location.reload()
          }}
        >
          {t('common.renderErrorReload')}
        </Button>
      }
    />
  )
}

/** 消息级降级：单条消息渲染失败时的小卡片，支持重试；其余对话不受影响。 */
export function ChatMessageRenderFailureAlert({
  error,
  onRetry,
}: {
  error: Error
  onRetry: () => void
}): React.ReactElement {
  const { t } = useI18n()

  return (
    <Alert
      variant="warning"
      title={t('chat.messageRenderFailed')}
      description={
        <>
          {error.message}{' '}
          <Button variant="link" onClick={onRetry}>
            {t('chat.messageRenderRetry')}
          </Button>
        </>
      }
    />
  )
}
