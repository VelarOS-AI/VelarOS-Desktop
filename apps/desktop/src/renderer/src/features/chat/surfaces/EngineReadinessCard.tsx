import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react'
import {
  CheckCircleIcon,
  DownloadSimpleIcon,
  KeyIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'

import type { AgentEngineId, AgentEngineProbeReport } from '@velaros/ipc'

import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/chat/EngineReadinessCard.module.css'

interface EngineReadinessCardProps {
  engineId: AgentEngineId
  workspaceRoot: string
}

export function EngineReadinessCard({
  engineId,
  workspaceRoot,
}: EngineReadinessCardProps): ReactElement {
  const { t } = useI18n()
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
      <aside className={styles.compact} aria-live="polite">
        <SpinnerGapIcon className={styles.spin} size={16} aria-hidden="true" />
        <span>{t('workspace.engineProbeChecking')}</span>
      </aside>
    )

  if (report?.ready)
    return (
      <aside className={styles.compact} data-ready="true">
        <CheckCircleIcon size={17} weight="fill" aria-hidden="true" />
        <span>
          {t('workspace.engineReady', { name: report.engineName })}
        </span>
        <code className={styles.workspace}>{workspaceRoot}</code>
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
          {guidance?.title ??
            t('workspace.engineProbeFailed', {
              name: report?.engineName ?? (engineId === 'codex' ? 'Codex' : 'Claude Code'),
            })}
        </strong>
        <p>
          {guidance?.description ??
            report?.error ??
            t('workspace.engineProbeFailedHint')}
        </p>
        {guidance?.commands.map((command) => (
          <div key={command.command} className={styles.commandRow}>
            <span>{command.label}</span>
            <code>{command.command}</code>
          </div>
        ))}
        {guidance?.nextSteps.map((step) => (
          <p key={step} className={styles.nextStep}>
            {step}
          </p>
        ))}
      </div>
      <Button variant="ghost" size="sm" onClick={() => void probe()}>
        {t('workspace.engineProbeRetry')}
      </Button>
    </aside>
  )
}
