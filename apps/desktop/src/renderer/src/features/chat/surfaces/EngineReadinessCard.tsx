import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react'
import {
  CheckCircleIcon,
  DownloadSimpleIcon,
  KeyIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import type { AppLocale } from '@velaros-ai/agent/protocol'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'

import type {
  AgentEngineId,
  AgentEngineLocalizedText,
  AgentEngineProbeReport,
} from '@velaros/ipc'

import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/chat/EngineReadinessCard.module.css'

interface EngineReadinessCardProps {
  engineId: AgentEngineId
}

/**
 * 引导文案是**引擎声明的多语记录**，这里只按当前界面语言取一格。
 *
 * 判决（第四轮 ⑤）：上一版 descriptor 里写的是成品中文，探针信封原样带到这里渲染，路径上没有
 * 任何 translate——en-US 界面必然出中文。修法是把字段类型从 `string` 改成
 * `AgentEngineLocalizedText`，让 typecheck 当门；renderer 这一侧只剩取一格，**不许**在这里
 * 给「声明缺了某种语言」写兜底：`Record<AppLocale, string>` 是全量的，缺一种在 main 就编译红了。
 */
function localized(locale: AppLocale, text: AgentEngineLocalizedText): string {
  return text[locale]
}

export function EngineReadinessCard({ engineId }: EngineReadinessCardProps): ReactElement {
  const { t, locale } = useI18n()
  const [report, setReport] = useState<Nullable<AgentEngineProbeReport>>(null)
  const [loading, setLoading] = useState(true)
  const activeProbeRef = useRef<Nullable<AbortController>>(null)

  const probe = useCallback(async (): Promise<void> => {
    activeProbeRef.current?.abort()
    const controller = new AbortController()
    activeProbeRef.current = controller
    setLoading(true)
    try {
      const result = await rendererIpc.chat.agentEngine.probeAgentEngine(engineId)
      if (controller.signal.aborted) return
      setReport(result.ok ? result.data : null)
    } catch {
      if (controller.signal.aborted) return
      setReport(null)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [engineId])

  useEffect(() => {
    void probe()
    return () => {
      activeProbeRef.current?.abort()
    }
  }, [probe])

  if (loading)
    return (
      <aside className={styles.badge} aria-live="polite">
        <SpinnerGapIcon className={styles.spin} size={13} aria-hidden="true" />
        <span>{t('workspace.engineProbeChecking')}</span>
      </aside>
    )

  // 就绪态只留左上角一个小标识：引擎名 + 就绪。
  // **不再显示工作区路径**——同一个路径侧边栏成员名与 folder 标题已经各有一份，三处重复，
  // 而它对「引擎就绪了吗」这个问题不提供任何信息。
  if (report?.ready)
    return (
      <aside className={styles.badge} data-ready="true">
        <CheckCircleIcon size={13} weight="fill" aria-hidden="true" />
        <span>{t('workspace.engineReady', { name: report.engineName })}</span>
      </aside>
    )

  const guidance = report?.guidance
  const needsInstall = report?.status === 'missing'
  return (
    <aside className={styles.card} role="status">
      <div className={styles.icon} data-install={needsInstall}>
        {needsInstall ? (
          <DownloadSimpleIcon size={20} weight="duotone" aria-hidden="true" />
        ) : report?.status === 'unauthenticated' ? (
          <KeyIcon size={20} weight="duotone" aria-hidden="true" />
        ) : (
          <WarningCircleIcon size={20} weight="duotone" aria-hidden="true" />
        )}
      </div>
      <div className={styles.body}>
        <strong>
          {guidance
            ? localized(locale, guidance.title)
            : // 引擎名的权威源是探针回报（它取自 descriptor）。探针本身都没回来时退到 engineId
              // ——**不要**在这里放一张「id → 显示名」的本地映射：那正是「抄一份闭集，
              // 它不跟着注册表长」，新增引擎会在这一行悄悄显示成另一个引擎的名字。
              t('workspace.engineProbeFailed', { name: report?.engineName ?? engineId })}
        </strong>
        <p>
          {(guidance?.description ? localized(locale, guidance.description) : null) ??
            // 探针错误原文是 CLI/系统给的（`command not found` 之类），不翻译。
            report?.error ??
            t('workspace.engineProbeFailedHint')}
        </p>
        {guidance?.commands.map((command) => (
          <div key={command.command} className={styles.commandRow}>
            <span>{localized(locale, command.label)}</span>
            <code>{command.command}</code>
          </div>
        ))}
        {guidance?.nextSteps.map((step) => (
          <p key={step[locale]} className={styles.nextStep}>
            {localized(locale, step)}
          </p>
        ))}
      </div>
      <Button variant="ghost" size="sm" onClick={() => void probe()}>
        {t('workspace.engineProbeRetry')}
      </Button>
    </aside>
  )
}
