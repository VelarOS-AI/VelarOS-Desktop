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
 *
 * 特例——陈旧模块 chunk（懒加载 import() 404）：页内重试与普通 reload 均不可能恢复
 * （浏览器 module map 与 immutable HTTP 缓存双重钉死），统一走 staleModuleRecovery
 * 硬刷新自愈；此类错误跳过 resetKeys 自动重试,避免流式更新造成重试风暴。
 */
import React, { useState } from 'react'

import { Log } from '@velaros/core'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Result } from '@velaros/ui/primitives/display/Result'

import {
  isStaleModuleLoadError,
  isStaleModuleRecoveryInFlight,
  isStaleModuleRecoveryLoopGuardActive,
  requestStaleModuleRecovery,
} from '@utils/app/staleModuleRecovery'
import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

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

type RenderErrorFeedbackStatus = 'idle' | 'sending' | 'sent' | 'failed'

function createRenderErrorFeedbackMessage(error: Error): string {
  const location = `${window.location.pathname}${window.location.hash}`
  return [
    '[VelarOS automatic error report]',
    'Surface: chat-message',
    `Time: ${new Date().toISOString()}`,
    `Location: ${location || '/'}`,
    `Error name: ${error.name || 'Error'}`,
    `Error message: ${error.message || 'Unavailable'}`,
    `Stack:\n${error.stack || 'Unavailable'}`,
  ]
    .join('\n')
    .slice(0, 10_000)
}

function getFeedbackPlatform(): string {
  return [navigator.platform, navigator.userAgent].filter(Boolean).join(' | ').slice(0, 200)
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

    // 集中在边界层自愈（而非各 fallback UI）：覆盖所有 scope,包括 fallback 为 null 的边界。
    if (isStaleModuleLoadError(error)) {
      const fired = requestStaleModuleRecovery()
      Log.tag('render-error-boundary').warn('检测到陈旧模块 chunk,请求硬刷新自愈', {
        scope: this.props.scope,
        fired,
      })
    }
  }

  public componentDidUpdate(prevProps: RenderErrorBoundaryProps): void {
    if (!this.state.error) return
    // 陈旧模块 chunk 失效被浏览器 module map 永久缓存,页内重渲染必然再失败;
    // 流式更新会高频改变 resetKeys,放行会造成每 chunk 一次的无效重试风暴。恢复交给硬刷新自愈。
    if (isStaleModuleLoadError(this.state.error)) return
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
  // fallback 渲染早于 componentDidCatch 的自愈触发,不能只看 inFlight;环路保护未激活
  // 即意味着自愈马上会发出,按「恢复中」展示避免首帧误导。
  const staleAutoRecovering =
    isStaleModuleLoadError(error) &&
    (isStaleModuleRecoveryInFlight() || !isStaleModuleRecoveryLoopGuardActive())

  return (
    <Result
      className={styles.appShellRenderFailureResult}
      tone="error"
      title={t('common.renderErrorTitle')}
      subTitle={
        staleAutoRecovering
          ? t('common.renderErrorStaleRecovering')
          : error.message || t('common.renderErrorSubtitle')
      }
      extra={
        <Button
          variant="secondary"
          onClick={() => {
            // 硬刷新兜底所有错误类型：普通渲染错误无副作用,陈旧模块错误则必须绕缓存。
            requestStaleModuleRecovery({ force: true })
          }}
        >
          {t('common.renderErrorReload')}
        </Button>
      }
    />
  )
}

/** 消息级降级：单条消息渲染失败时的轻量提示，支持重试与错误反馈。 */
export function ChatMessageRenderFailureAlert({
  error,
  onRetry,
  degradedText,
}: {
  error: Error
  onRetry: () => void
  /** 消息原文的降级展示：富渲染失败时保全内容,回答不因视图故障"被截断"。 */
  degradedText?: string
}): React.ReactElement {
  const { t } = useI18n()
  const { submitFeedback } = useCloudAccount()
  const [feedbackStatus, setFeedbackStatus] = useState<RenderErrorFeedbackStatus>('idle')

  const sendFeedback = async (): Promise<void> => {
    if (feedbackStatus === 'sending' || feedbackStatus === 'sent') return

    setFeedbackStatus('sending')
    try {
      await submitFeedback({
        message: createRenderErrorFeedbackMessage(error),
        images: [],
        platform: getFeedbackPlatform(),
      })
      setFeedbackStatus('sent')
    } catch (reason) {
      Log.tag('render-error-boundary').warn('自动错误反馈发送失败', reason)
      setFeedbackStatus('failed')
    }
  }

  const feedbackLabel =
    feedbackStatus === 'sending'
      ? t('chat.messageRenderFeedbackSending')
      : feedbackStatus === 'sent'
        ? t('chat.messageRenderFeedbackSent')
        : feedbackStatus === 'failed'
          ? t('chat.messageRenderFeedbackFailed')
          : t('chat.messageRenderFeedback')
  const feedbackAction = (
    <Button
      variant="link"
      disabled={feedbackStatus === 'sending' || feedbackStatus === 'sent'}
      onClick={() => void sendFeedback()}
    >
      {feedbackLabel}
    </Button>
  )
  // 内容神圣、装饰可弃：只要消息里有文本,降级为纯文本原样展示（流式期间随消息更新）。
  const degradedBody = degradedText ? (
    <div className={styles.chatMessageRenderFailureBody}>{degradedText}</div>
  ) : null

  // 陈旧模块 chunk：页内重试必然失败,不给「重试渲染」;正在自愈时明示,自愈被环路保护
  // 拦下时给绕缓存的手动重载。
  if (isStaleModuleLoadError(error)) {
    // fallback 首帧渲染早于 componentDidCatch 触发自愈:环路保护未激活即代表自愈马上发出。
    const recoveryInFlight =
      isStaleModuleRecoveryInFlight() || !isStaleModuleRecoveryLoopGuardActive()
    return (
      <div className={styles.chatMessageRenderFailure} role="alert">
        <div className={styles.chatMessageRenderFailureTitle}>
          {t('chat.messageRenderStaleTitle')}
        </div>
        <div className={styles.chatMessageRenderFailureDescription}>
          {recoveryInFlight
            ? t('chat.messageRenderStaleRecovering')
            : t('chat.messageRenderStaleFailed')}
        </div>
        {degradedBody}
        <div className={styles.chatMessageRenderFailureActions}>
          {!recoveryInFlight && (
            <Button
              variant="link"
              onClick={() => {
                requestStaleModuleRecovery({ force: true })
              }}
            >
              {t('common.renderErrorReload')}
            </Button>
          )}
          {feedbackAction}
        </div>
      </div>
    )
  }

  return (
    <div className={styles.chatMessageRenderFailure} role="alert">
      <div className={styles.chatMessageRenderFailureTitle}>
        {t('chat.messageRenderFailed')}
      </div>
      <div className={styles.chatMessageRenderFailureDescription}>
        {t('chat.messageRenderDescription')}
      </div>
      {degradedBody}
      <div className={styles.chatMessageRenderFailureActions}>
        <Button variant="link" onClick={onRetry}>
          {t('chat.messageRenderRetry')}
        </Button>
        {feedbackAction}
      </div>
    </div>
  )
}
