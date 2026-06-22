import { useEffect, useState } from 'react'
import {
  ActivityIcon,
  ShieldCheckIcon,
  WarningCircleIcon,
  XIcon,
} from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import type {
  SystemSafetyAlertActionId,
  SystemSafetyChatTurn,
  SystemSafetyReportSection,
} from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Textarea } from '@velaros/ui/primitives/forms/Textarea'

import { useSystemSafetyAlerts } from '@hooks/system/useSystemSafetyAlerts'

import styles from '@/styles/components/system/SystemSafetyGlobalPopup.module.css'

export function SystemSafetyGlobalPopup(): Nullable<ReactElement> {
  const {
    activeAlert,
    pendingActionId,
    pendingSafetyChat,
    dismissAlert,
    resolveAlertAction,
    sendSafetyChatMessage,
  } =
    useSystemSafetyAlerts()
  const [safetyChatInput, setSafetyChatInput] = useState('')
  const [safetyChatHistory, setSafetyChatHistory] = useState<SystemSafetyChatTurn[]>([])

  useEffect(() => {
    setSafetyChatInput('')
    setSafetyChatHistory([])
  }, [activeAlert?.id])

  if (!activeAlert) return null

  const alert = activeAlert
  const report = alert.report
  const autoClose = alert.autoClose
  // @arch-guard:suspend velaros/code-style/forbid-redundant-strict-literal-comparison 理由：安全弹窗契约需要显式保留 autoClose === false 语义。
  const persistent = autoClose === false
  const metrics = alert.telemetry.metrics
  const pressureItems = [
    ['CPU', formatPercent(metrics.cpuUsagePercent)],
    ['Memory', `${formatPercent(metrics.memoryUsagePercent)} (${formatBytes(metrics.memoryUsedBytes)})`],
    ['Swap', formatPercent(metrics.swapUsagePercent)],
    ['Load', `${metrics.loadAverage.oneMinute.toFixed(2)} / ${metrics.cpuCoreCount} cores`],
    ['VelarOS', formatBytes(alert.telemetry.velarosProcess.memoryBytes)],
  ]
  const stateLabel = report.generatedBy === 'model' ? '安全 AI 已介入' : '本地防护报告'
  const visibleActions = alert.actions.filter((action) => action.id !== 'custom-user-command')

  async function applyAction(actionId: SystemSafetyAlertActionId): Promise<void> {
    await resolveAlertAction(alert, actionId)
  }

  async function sendChatMessage(): Promise<void> {
    const message = safetyChatInput.trim()
    if (!message) return

    const result = await sendSafetyChatMessage(alert, message, safetyChatHistory)
    setSafetyChatHistory(result.history)
    setSafetyChatInput('')
  }

  return (
    <section
      className={styles.root}
      data-system-safety-popup
      data-system-safety-overlay
      data-level={alert.level}
      data-persistent={persistent ? 'true' : 'false'}
      role="alertdialog"
      aria-modal="true"
      aria-label={alert.title}
    >
      <header className={styles.header}>
        <div className={styles.brand}>
          <span className={styles.brandIcon} aria-hidden="true">
            <ShieldCheckIcon size={18} weight="fill" />
          </span>
          <span>VelarOS 安全防护</span>
        </div>

        <div className={styles.headerMeta}>
          <span className={styles.state}>{stateLabel}</span>
          <Button
            className={styles.closeButton}
            variant="ghost"
            size="icon-sm"
            aria-label="关闭安全防护报告"
            onClick={() => dismissAlert(alert.id)}
          >
            <XIcon size={14} weight="bold" />
          </Button>
        </div>
      </header>

      <main className={styles.stage}>
        <article className={styles.reportCard} data-system-safety-report-card>
          <div className={styles.reportHeader}>
            <div className={styles.iconShell} aria-hidden="true">
              <WarningCircleIcon size={26} weight="fill" />
            </div>
            <div className={styles.reportTitleBlock}>
              <p className={styles.kicker}>{persistent ? '等待用户决策' : '系统提醒'}</p>
              <h2 className={styles.title}>{report.title}</h2>
              <p className={styles.message}>{report.summary || alert.message}</p>
            </div>
          </div>

          <dl className={styles.metrics}>
            {pressureItems.map(([label, value]) => (
              <div key={label} className={styles.metric}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>

          <div className={styles.reportGrid}>
            {report.sections.slice(0, 4).map((section) => (
              <ReportSection key={`${section.title}:${section.body}`} section={section} />
            ))}
          </div>

          {!report.evidence.isEmpty && (
            <div className={styles.evidence}>
              <span className={styles.evidenceLabel}>证据</span>
              <div className={styles.evidenceItems}>
                {report.evidence.slice(0, 6).map((item) => (
                  <span key={item} className={styles.evidenceItem}>
                    {item}
                  </span>
                ))}
              </div>
            </div>
          )}
        </article>

        <section className={styles.chatCard} data-system-safety-chat-card>
          <div className={styles.chatHeader}>
            <div>
              <p className={styles.kicker}>安全 AI 会话</p>
              <h2 className={styles.chatTitle}>补充你的处置意图</h2>
            </div>
            <span className={styles.chatBadge}>隐藏工具与思考过程</span>
          </div>

          <div className={styles.chatTranscript} data-system-safety-chat-transcript>
            {safetyChatHistory.isEmpty ? (
              <p className={styles.chatPlaceholder}>
                可以直接问安全 AI：是否需要终止 session、能否只停后台任务、或让它解释当前风险。
              </p>
            ) : (
              safetyChatHistory.map((turn, index) => (
                <div
                  key={`${turn.role}:${turn.createdAt ?? index}:${turn.content}`}
                  className={styles.chatTurn}
                  data-role={turn.role}
                >
                  <span>{turn.role === 'user' ? '你' : '安全 AI'}</span>
                  <p>{turn.content}</p>
                </div>
              ))
            )}
          </div>

          <div className={styles.chatInputRow} data-system-safety-chat-input>
            <ActivityIcon size={16} weight="bold" aria-hidden="true" />
            <Textarea
              className={styles.chatTextarea}
              value={safetyChatInput}
              rows={2}
              placeholder="输入给安全 AI 的指令或问题，例如：先不要终止，判断只停后台任务是否足够。"
              onChange={(event) => setSafetyChatInput(event.target.value)}
            />
            <Button
              className={styles.chatSendButton}
              variant="outline"
              size="sm"
              disabled={pendingSafetyChat || !safetyChatInput.trim()}
              onClick={() => {
                void sendChatMessage()
              }}
            >
              {pendingSafetyChat ? '分析中...' : '发送'}
            </Button>
          </div>
        </section>
      </main>

      <footer className={styles.actions} data-system-safety-actions>
        <div className={styles.actionList}>
          {visibleActions.map((action) => (
            <Button
              key={action.id}
              className={styles.actionButton}
              variant={action.tone === 'danger' ? 'destructive' : 'outline'}
              size="sm"
              disabled={isActionPending(pendingActionId, action.id)}
              title={`${action.description} (${action.command})`}
              onClick={() => {
                void applyAction(action.id)
              }}
            >
              <span>{isActionPending(pendingActionId, action.id) ? '处理中...' : action.label}</span>
              <small>{action.command}</small>
            </Button>
          ))}
        </div>

        <Button
          className={styles.exitButton}
          variant="outline"
          size="sm"
          onClick={() => dismissAlert(alert.id)}
        >
          退出界面
        </Button>
      </footer>
    </section>
  )
}

function ReportSection({ section }: { section: SystemSafetyReportSection }): ReactElement {
  return (
    <section className={styles.section} data-tone={section.tone}>
      <h3>{section.title}</h3>
      <p>{section.body}</p>
    </section>
  )
}

function isActionPending(
  pendingActionId: Nullable<SystemSafetyAlertActionId>,
  actionId: SystemSafetyAlertActionId
): boolean {
  return pendingActionId === actionId
}

function formatPercent(value: Nullable<number>): string {
  return isPresent(value) && Number.isFinite(value) ? `${Math.round(value)}%` : 'n/a'
}

function formatBytes(bytes: Nullable<number>): string {
  if (!isPresent(bytes) || !Number.isFinite(bytes)) return 'n/a'

  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GiB`

  if (bytes >= 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} MiB`

  return `${Math.round(bytes / 1024)} KiB`
}

export default SystemSafetyGlobalPopup
