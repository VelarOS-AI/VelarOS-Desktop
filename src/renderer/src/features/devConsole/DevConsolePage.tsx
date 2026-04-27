import { useMemo, useState } from 'react'
import {
  ArrowClockwiseIcon,
  BrowserIcon,
  CameraIcon,
  CodeIcon,
  GitBranchIcon,
  PlayIcon,
  ShieldCheckIcon,
  StopCircleIcon,
  TerminalWindowIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { SystemWindowScreenshotResult } from '@shared/types'
import { ChatDebugPanel } from '@/components/debug'
import {
  Badge,
  Button,
  Inline,
  Panel,
  ScrollArea,
  Stack,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import { useChat, useChatPreflight } from '@/hooks/chat'
import { buildComposerMessage } from '@/utils/chatComposer.utils'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/DevConsolePage.module.css'
import { collectDomOutline, formatDomOutline } from './devConsoleInspection'
import { useDevelopmentWorkspaceLock } from './useDevelopmentWorkspaceLock'
import { useRuntimeConsoleBuffer } from './useRuntimeConsoleBuffer'

type DevConsoleTab = 'observer' | 'self-lab' | 'inspector'

const cx = StyleUtils.bindCx(styles)

function formatTime(timestamp: number | null | undefined): string {
  if (!timestamp) {
    return '-'
  }

  return new Date(timestamp).toLocaleTimeString()
}

function toStatusLabel(status: string): string {
  return status.replace(/-/g, ' ')
}

export function DevConsolePage(): React.ReactElement {
  const { t, locale } = useI18n()
  const message = useGlobalMessage()
  const {
    currentSession,
    runtime,
    trace,
    turnContexts,
    executionGraph,
    sendMessage,
    stopStreaming,
    resolveConfirmation,
    isStreaming,
  } = useChat()
  const { preflightNotice, clearPreflightNotice, validateBeforeSend } =
    useChatPreflight(runtime.status)
  const workspaceLock = useDevelopmentWorkspaceLock(
    currentSession.id,
    currentSession.workspaceVersion
  )
  const consoleEntries = useRuntimeConsoleBuffer()
  const [activeTab, setActiveTab] = useState<DevConsoleTab>('observer')
  const [selfCommand, setSelfCommand] = useState('')
  const [isSendingSelfCommand, setIsSendingSelfCommand] = useState(false)
  const [screenshot, setScreenshot] = useState<SystemWindowScreenshotResult | null>(null)
  const [domOutline, setDomOutline] = useState('')
  const [inspectorError, setInspectorError] = useState<string | null>(null)

  const latestTrace = trace.at(-1)
  const taskCount = executionGraph?.tasks.length ?? 0
  const eventCount = executionGraph?.events.length ?? trace.length
  const activeRoot = workspaceLock.activeRoot ?? workspaceLock.developmentRoot

  const recentTrace = useMemo(() => [...trace].slice(-8).reverse(), [trace])
  const canSubmitSelfCommand =
    selfCommand.trim().length > 0 && !isSendingSelfCommand && !isStreaming

  async function handleSendSelfCommand(): Promise<void> {
    const command = selfCommand.trim()
    if (!command || isSendingSelfCommand) {
      return
    }

    const canProceed = await validateBeforeSend()
    if (!canProceed) {
      if (preflightNotice) {
        message.open({
          title: preflightNotice.title,
          description: preflightNotice.description,
          tone: preflightNotice.tone === 'warning' ? 'warning' : 'error',
          showClose: true,
          onClose: clearPreflightNotice,
        })
      }
      return
    }

    const prompt = [
      '[Self Lab / development-only self-iteration command]',
      `Locked workspace: ${activeRoot ?? 'unavailable'}`,
      'Operate only inside the locked workspace. Inspect before editing, keep changes focused, run the strongest relevant verification, and stop for confirmation before destructive actions.',
      '',
      command,
    ].join('\n')

    try {
      setIsSendingSelfCommand(true)
      const submission = await buildComposerMessage(prompt, [], locale)
      await sendMessage(submission)
      setSelfCommand('')
      clearPreflightNotice()
    } catch (error) {
      const appError = AppError.from(error)
      message.open({
        title: t('devConsole.selfCommandFailedTitle'),
        description: appError.message,
        tone: 'error',
        showClose: true,
      })
    } finally {
      setIsSendingSelfCommand(false)
    }
  }

  async function handleCaptureWindow(): Promise<void> {
    try {
      setInspectorError(null)
      setScreenshot(Result.unwrap(await window.api.captureWindow()))
    } catch (error) {
      setInspectorError(AppError.from(error).message)
    }
  }

  function handleCaptureDomOutline(): void {
    setInspectorError(null)
    setDomOutline(formatDomOutline(collectDomOutline()))
  }

  return (
    <div className={styles.root}>
      <header className={styles.header}>
        <div className={styles.headerCopy}>
          <h1 className={styles.title}>{t('devConsole.title')}</h1>
          <p className={styles.subtitle}>{t('devConsole.subtitle')}</p>
        </div>
        <Inline className={styles.headerActions} gap="sm">
          <Badge variant={workspaceLock.status === 'locked' ? 'secondary' : 'outline'}>
            {t(`devConsole.lockStatus.${workspaceLock.status}`)}
          </Badge>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void workspaceLock.refresh()
            }}
          >
            <ArrowClockwiseIcon size={14} />
            {t('common.refresh')}
          </Button>
        </Inline>
      </header>

      <section className={styles.summaryGrid}>
        <Panel className={styles.summaryCard} variant="muted">
          <ShieldCheckIcon size={18} />
          <div className={styles.summaryCopy}>
            <p className={styles.summaryLabel}>{t('devConsole.workspaceLock')}</p>
            <p className={styles.summaryValue}>{activeRoot ?? t('devConsole.unavailable')}</p>
          </div>
        </Panel>
        <Panel className={styles.summaryCard} variant="muted">
          <GitBranchIcon size={18} />
          <div className={styles.summaryCopy}>
            <p className={styles.summaryLabel}>{t('devConsole.runtimeStatus')}</p>
            <p className={styles.summaryValue}>{toStatusLabel(runtime.status)}</p>
          </div>
        </Panel>
        <Panel className={styles.summaryCard} variant="muted">
          <TerminalWindowIcon size={18} />
          <div className={styles.summaryCopy}>
            <p className={styles.summaryLabel}>{t('devConsole.executionStats')}</p>
            <p className={styles.summaryValue}>
              {t('devConsole.executionStatsValue', { tasks: taskCount, events: eventCount })}
            </p>
          </div>
        </Panel>
      </section>

      {workspaceLock.error && (
        <Panel className={cx('notice', 'noticeWarning')} variant="muted">
          <WarningCircleIcon size={16} />
          <p>{workspaceLock.error}</p>
        </Panel>
      )}

      <Tabs
        value={activeTab}
        className={styles.tabsRoot}
        onValueChange={(value) => setActiveTab(value as DevConsoleTab)}
      >
        <TabsList className={styles.tabsList}>
          <TabsTrigger value="observer">{t('devConsole.tabs.observer')}</TabsTrigger>
          <TabsTrigger value="self-lab">{t('devConsole.tabs.selfLab')}</TabsTrigger>
          <TabsTrigger value="inspector">{t('devConsole.tabs.inspector')}</TabsTrigger>
        </TabsList>

        <TabsContent value="observer" className={styles.tabContent}>
          <div className={styles.observerGrid}>
            <Panel className={styles.debugPanelShell} variant="strong">
              <ChatDebugPanel
                open
                showCloseButton={false}
                trace={trace}
                turnContexts={turnContexts}
                executionGraph={executionGraph}
              />
            </Panel>
            <Panel className={styles.sidePanel} variant="muted">
              <Stack gap="md">
                <section className={styles.section}>
                  <p className={styles.sectionTitle}>{t('devConsole.currentRun')}</p>
                  <div className={styles.metaList}>
                    <span>{t('devConsole.sessionId')}</span>
                    <strong>{currentSession.id}</strong>
                    <span>{t('devConsole.activeTurn')}</span>
                    <strong>{runtime.activeTurn ?? '-'}</strong>
                    <span>{t('devConsole.lastEvent')}</span>
                    <strong>{latestTrace?.summary ?? latestTrace?.kind ?? '-'}</strong>
                    <span>{t('devConsole.startedAt')}</span>
                    <strong>{formatTime(runtime.lastRunStartedAt)}</strong>
                  </div>
                </section>
                <section className={styles.section}>
                  <p className={styles.sectionTitle}>{t('devConsole.recentEvents')}</p>
                  <div className={styles.eventList}>
                    {recentTrace.length ? (
                      recentTrace.map((event) => (
                        <div key={event.id} className={styles.eventRow}>
                          <span className={styles.eventKind}>{event.kind}</span>
                          <p>{event.summary ?? event.toolName ?? t('debug.noData')}</p>
                        </div>
                      ))
                    ) : (
                      <p className={styles.empty}>{t('debug.noEvents')}</p>
                    )}
                  </div>
                </section>
              </Stack>
            </Panel>
          </div>
        </TabsContent>

        <TabsContent value="self-lab" className={styles.tabContent}>
          <div className={styles.selfLabGrid}>
            <Panel className={styles.selfLabPanel} variant="strong">
              <Stack gap="md">
                <div className={styles.panelHeader}>
                  <div>
                    <p className={styles.panelTitle}>{t('devConsole.selfLabTitle')}</p>
                    <p className={styles.panelDescription}>{t('devConsole.selfLabDescription')}</p>
                  </div>
                  <Badge variant={isStreaming ? 'default' : 'outline'}>
                    {isStreaming ? t('status.running') : t('status.idle')}
                  </Badge>
                </div>

                <Textarea
                  className={styles.selfCommandInput}
                  value={selfCommand}
                  placeholder={t('devConsole.selfCommandPlaceholder')}
                  disabled={isStreaming || runtime.status === 'awaiting-confirmation'}
                  onChange={(event) => setSelfCommand(event.target.value)}
                />

                <Inline className={styles.commandActions} gap="sm">
                  <Button
                    type="button"
                    disabled={!canSubmitSelfCommand}
                    onClick={() => {
                      void handleSendSelfCommand()
                    }}
                  >
                    <PlayIcon size={14} />
                    {t('devConsole.runSelfCommand')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!isStreaming}
                    onClick={stopStreaming}
                  >
                    <StopCircleIcon size={14} />
                    {t('devConsole.abortRun')}
                  </Button>
                  {runtime.status === 'awaiting-confirmation' && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          void resolveConfirmation(false)
                        }}
                      >
                        {t('common.reject')}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          void resolveConfirmation(true)
                        }}
                      >
                        {t('common.approve')}
                      </Button>
                    </>
                  )}
                </Inline>
              </Stack>
            </Panel>

            <Panel className={styles.sidePanel} variant="muted">
              <Stack gap="md">
                <section className={styles.section}>
                  <p className={styles.sectionTitle}>{t('devConsole.guardrails')}</p>
                  <ul className={styles.guardrailList}>
                    <li>{t('devConsole.guardrailWorkspace')}</li>
                    <li>{t('devConsole.guardrailInspect')}</li>
                    <li>{t('devConsole.guardrailVerify')}</li>
                    <li>{t('devConsole.guardrailDestructive')}</li>
                  </ul>
                </section>
                <section className={styles.section}>
                  <p className={styles.sectionTitle}>{t('devConsole.nextRuntimeWork')}</p>
                  <p className={styles.note}>{t('devConsole.nextRuntimeWorkHint')}</p>
                </section>
              </Stack>
            </Panel>
          </div>
        </TabsContent>

        <TabsContent value="inspector" className={styles.tabContent}>
          <div className={styles.inspectorGrid}>
            <Panel className={styles.inspectorPanel} variant="strong">
              <div className={styles.panelHeader}>
                <div>
                  <p className={styles.panelTitle}>{t('devConsole.inspectorTitle')}</p>
                  <p className={styles.panelDescription}>
                    {t('devConsole.inspectorDescription')}
                  </p>
                </div>
                <BrowserIcon size={20} />
              </div>

              <Inline className={styles.commandActions} gap="sm">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    void handleCaptureWindow()
                  }}
                >
                  <CameraIcon size={14} />
                  {t('devConsole.captureWindow')}
                </Button>
                <Button type="button" variant="outline" onClick={handleCaptureDomOutline}>
                  <CodeIcon size={14} />
                  {t('devConsole.captureDom')}
                </Button>
              </Inline>

              {inspectorError && (
                <Panel className={cx('notice', 'noticeWarning')} variant="muted">
                  <WarningCircleIcon size={16} />
                  <p>{inspectorError}</p>
                </Panel>
              )}

              <div className={styles.inspectorOutputGrid}>
                <Panel className={styles.outputPanel} variant="muted">
                  <p className={styles.sectionTitle}>{t('devConsole.screenshot')}</p>
                  {screenshot ? (
                    <div className={styles.screenshotFrame}>
                      <img
                        src={screenshot.dataUrl}
                        alt={t('devConsole.screenshotAlt')}
                        className={styles.screenshot}
                      />
                      <p className={styles.note}>
                        {screenshot.width}x{screenshot.height} ·{' '}
                        {formatTime(screenshot.capturedAt)}
                      </p>
                    </div>
                  ) : (
                    <p className={styles.empty}>{t('devConsole.noScreenshot')}</p>
                  )}
                </Panel>

                <Panel className={styles.outputPanel} variant="muted">
                  <p className={styles.sectionTitle}>{t('devConsole.domOutline')}</p>
                  <ScrollArea className={styles.codeScroll}>
                    <pre className={styles.codeBlock}>
                      {domOutline || t('devConsole.noDomOutline')}
                    </pre>
                  </ScrollArea>
                </Panel>
              </div>
            </Panel>

            <Panel className={styles.sidePanel} variant="muted">
              <p className={styles.sectionTitle}>{t('devConsole.consoleLogs')}</p>
              <ScrollArea className={styles.consoleScroll}>
                {consoleEntries.length ? (
                  consoleEntries
                    .slice()
                    .reverse()
                    .map((entry) => (
                      <div key={entry.id} className={cx('consoleRow', entry.level)}>
                        <span>{entry.level}</span>
                        <p>{entry.message}</p>
                      </div>
                    ))
                ) : (
                  <p className={styles.empty}>{t('devConsole.noConsoleLogs')}</p>
                )}
              </ScrollArea>
            </Panel>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
