/**
 * 应用侧渲染错误边界接线：边界类本体已迁至 `@velaros-ai/ui`（通用 primitive），本文件留守
 * 宿主自愈端口实现（陈旧模块硬刷新）+ 两个 app fallback UI。
 *
 * 适用场景：
 *  - 全局兜底（RootRuntime 外壳）：任何页面渲染异常降级为整页错误结果 + 重新加载；
 *  - 消息级降级（聊天 transcript）：模型生成内容（markdown/tool block/artifact）渲染
 *    异常时只牺牲该消息，其余对话不受影响。
 *
 * 自愈端口 `renderErrorSelfHealPort`：陈旧模块 chunk（懒加载 import() 404）页内重试与普通
 * reload 均不可能恢复（浏览器 module map 与 immutable HTTP 缓存双重钉死），统一走
 * staleModuleRecovery 硬刷新自愈，并让边界跳过 resetKeys 自动重试,避免流式更新造成重试风暴。
 */
import React, { useState } from 'react'
import { useUnmountedRef } from 'ahooks'

import { type RenderErrorSelfHealPort } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Result } from '@velaros-ai/ui/primitives/display/Result'
import { Log } from '@velaros-ai/velaros/core'

import { DesktopFeatureIds } from '@/features/features/featureAvailability'
import { featureCatalogStore } from '@/features/features/featureCatalogStore'
import { useFeatureEnabled } from '@/features/features/useFeatureCatalog'
import { useI18n } from '@/i18n/core/I18nContext'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'
import {
  isStaleModuleLoadError,
  isStaleModuleRecoveryInFlight,
  isStaleModuleRecoveryLoopGuardActive,
  requestStaleModuleRecovery,
} from '@/utils/app/staleModuleRecovery'

import styles from '@/styles/components/shell/RenderErrorBoundary.module.css'

export { RenderErrorBoundary, type RenderErrorSelfHealPort } from '@velaros-ai/ui'

/**
 * 宿主自愈端口：陈旧模块 chunk 触发硬刷新（覆盖所有 scope，含 fallback 为 null 的边界），
 * 并声明该类错误由外部自愈接管，使边界跳过 resetKeys 自动重试。传给所有 RenderErrorBoundary。
 */
export const renderErrorSelfHealPort: RenderErrorSelfHealPort = {
  onCaughtError: (error) => {
    if (isStaleModuleLoadError(error)) {
      const fired = requestStaleModuleRecovery()
      Log.tag('render-error-boundary').warn('检测到陈旧模块 chunk,请求硬刷新自愈', { fired })
    }
  },
  isRecoverableExternally: (error) => isStaleModuleLoadError(error),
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
  return [navigator.platform, navigator.userAgent]
    .filter((value) => !!value)
    .join(' | ')
    .slice(0, 200)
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

function RenderFailureFeedback({ error }: { error: Error }): React.ReactElement {
  const { t } = useI18n()
  const { submitFeedback } = useCloudAccount()
  const unmounted = useUnmountedRef()
  const [feedbackStatus, setFeedbackStatus] = useState<RenderErrorFeedbackStatus>('idle')

  const sendFeedback = async (): Promise<void> => {
    if (feedbackStatus === 'sending' || feedbackStatus === 'sent') return

    setFeedbackStatus('sending')
    try {
      const message = createRenderErrorFeedbackMessage(error)
      const { default: JSZip } = await import('jszip')
      const archive = new JSZip()
      archive.file('render-error.txt', message)
      const bytes = await archive.generateAsync({ type: 'uint8array' })
      if (unmounted.current || !featureCatalogStore.isEnabled(DesktopFeatureIds.feedback)) return
      await submitFeedback({
        message,
        evidencePackage: {
          name: 'render-error.zip',
          mediaType: 'application/zip',
          bytes,
        },
        appVersion: import.meta.env.DEV ? 'development' : 'unknown',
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
  return (
    <Button
      variant="link"
      disabled={feedbackStatus === 'sending' || feedbackStatus === 'sent'}
      onClick={() => void sendFeedback()}
    >
      {feedbackLabel}
    </Button>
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
  const feedbackEnabled = useFeatureEnabled(DesktopFeatureIds.feedback)
  const feedbackAction = feedbackEnabled && <RenderFailureFeedback error={error} />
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
      <div className={styles.chatMessageRenderFailureTitle}>{t('chat.messageRenderFailed')}</div>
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
