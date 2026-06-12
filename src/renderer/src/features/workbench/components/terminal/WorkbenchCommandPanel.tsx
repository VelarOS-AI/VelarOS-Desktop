import { type ReactElement, useEffect, useRef } from 'react'
import {
  CaretDownIcon,
  CaretUpIcon,
  GitBranchIcon,
  PlayIcon,
  TerminalWindowIcon,
} from '@phosphor-icons/react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'

import { useTimerScope } from '@hooks/generic'
import { WorkbenchConsoleOutputLine } from '@/features/workbench/components/terminal/WorkbenchConsoleOutputLine'
import {
  WorkbenchTerminalToolHeader,
  WorkbenchTerminalToolPane,
} from '@/features/workbench/components/terminal/WorkbenchTerminalToolChrome'
import type {
  WorkbenchRunOutputLine,
  WorkbenchTerminalSessionView,
} from '@/features/workbench/hooks/useWorkbenchCommandController'
import type { WorkbenchCommandHistoryItem } from '@/features/workbench/models/commands/workbenchCommandHistory'
import type { WorkbenchRunConfiguration } from '@/features/workbench/models/commands/workbenchRunConfigurations'
import type { WorkbenchProjectContextFile } from '@/features/workbench/models/project/workbenchProjectContextIndex'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export type WorkbenchBottomTool = 'git' | 'run' | 'terminal'

interface WorkbenchCommandPanelProps {
  activeTool: WorkbenchBottomTool
  runOutputLines: WorkbenchRunOutputLine[]
  commandHistory: WorkbenchCommandHistoryItem[]
  runConfigurations: WorkbenchRunConfiguration[]
  projectFiles: WorkbenchProjectContextFile[]
  terminalSessions: WorkbenchTerminalSessionView[]
  activeTerminalSessionId: Nullable<string>
  isCollapsed: boolean
  gitPanel: ReactElement
  onActiveToolChange: (tool: WorkbenchBottomTool) => void
  onToggleCollapsed: () => void
  onCreateTerminalSession: () => void
  onActiveTerminalSessionChange: (sessionId: string) => void
  onTerminalInputChange: (sessionId: string, input: string) => void
  onRunTerminalInput: (sessionId: string) => void
  onStopTerminalSession: (sessionId: string) => void
  onCloseTerminalSession: (sessionId: string) => void
}

export function WorkbenchCommandPanel({
  activeTool,
  runOutputLines,
  commandHistory,
  runConfigurations,
  projectFiles,
  terminalSessions,
  activeTerminalSessionId,
  isCollapsed,
  gitPanel,
  onActiveToolChange,
  onToggleCollapsed,
  onCreateTerminalSession,
  onActiveTerminalSessionChange,
  onTerminalInputChange,
  onRunTerminalInput,
  onStopTerminalSession,
  onCloseTerminalSession,
}: WorkbenchCommandPanelProps): ReactElement {
  const { t } = useI18n()
  const timers = useTimerScope('WorkbenchCommandPanel')
  const runOutputRef = useRef<HTMLDivElement>(null)
  const terminalOutputRef = useRef<HTMLDivElement>(null)
  const activeTerminalSession =
    terminalSessions.find((session) => session.id === activeTerminalSessionId) ??
    terminalSessions[0]

  useEffect(() => {
    if (activeTool !== 'run') return

    timers.nextFrame(
      () => {
        const node = runOutputRef.current
        if (node) {
          node.scrollTop = node.scrollHeight
        }
      },
      { label: 'workbench.runOutput.scrollToBottom' }
    )
  }, [runOutputLines.length, activeTool, timers])

  useEffect(() => {
    if (activeTool !== 'terminal') return

    timers.nextFrame(
      () => {
        const node = terminalOutputRef.current
        if (node) {
          node.scrollTop = node.scrollHeight
        }
      },
      { label: 'workbench.terminal.scrollToBottom' }
    )
  }, [activeTerminalSession?.lines.length, activeTool, timers])

  const bottomToolItems = [
    {
      id: 'run' as const,
      label: t('workbench.commandTabRuns'),
      icon: <PlayIcon size={16} weight="regular" />,
    },
    {
      id: 'terminal' as const,
      label: t('workbench.commandTabTerminal'),
      icon: <TerminalWindowIcon size={16} />,
    },
    {
      id: 'git' as const,
      label: t('workbench.gitToolWindow'),
      icon: <GitBranchIcon size={16} />,
    },
  ]
  const activeToolTitle =
    bottomToolItems.find((item) => item.id === activeTool)?.label ?? t('workbench.commandTabRuns')

  return (
    <section className={styles.commandPanel} data-collapsed={isCollapsed ? 'true' : 'false'}>
      <div className={styles.bottomToolShell}>
        <nav className={styles.bottomToolRail} aria-label={t('workbench.bottomToolWindows')}>
          {bottomToolItems.map((item) => (
            <IconButton
              key={item.id}
              label={item.label}
              title={item.label}
              type="button"
              className={styles.bottomToolRailButton}
              data-active={activeTool === item.id ? 'true' : 'false'}
              onClick={() => onActiveToolChange(item.id)}
            >
              {item.icon}
            </IconButton>
          ))}
        </nav>
        <div className={styles.bottomToolMain}>
          {activeTool === 'terminal' ? (
            <WorkbenchTerminalToolHeader
              terminalSessions={terminalSessions}
              activeTerminalSessionId={activeTerminalSessionId}
              isCollapsed={isCollapsed}
              onCreateTerminalSession={onCreateTerminalSession}
              onActiveTerminalSessionChange={onActiveTerminalSessionChange}
              onCloseTerminalSession={onCloseTerminalSession}
              onStopTerminalSession={onStopTerminalSession}
              onToggleCollapsed={onToggleCollapsed}
            />
          ) : (
            <div className={styles.bottomToolHeader}>
              <div className={styles.bottomToolTitleGroup}>
                <Text className={styles.bottomToolTitle}>{activeToolTitle}</Text>
                {activeTool === 'git' ? (
                  <div className={styles.bottomToolSessionTabs} role="tablist">
                    <span
                      className={styles.bottomToolSessionTab}
                      data-active="true"
                      title={t('workbench.gitLog')}
                    >
                      <GitBranchIcon size={13} />
                      <Text truncate>{t('workbench.gitLog')}</Text>
                    </span>
                  </div>
                ) : null}
              </div>
              <div className={styles.bottomToolActions}>
                <IconButton
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  title={
                    isCollapsed ? t('workbench.expandToolWindow') : t('workbench.collapseToolWindow')
                  }
                  label={
                    isCollapsed ? t('workbench.expandToolWindow') : t('workbench.collapseToolWindow')
                  }
                  onClick={onToggleCollapsed}
                >
                  {isCollapsed ? <CaretUpIcon size={14} /> : <CaretDownIcon size={14} />}
                </IconButton>
              </div>
            </div>
          )}

          {isCollapsed ? null : (
            <div className={styles.bottomToolBody}>
              {activeTool === 'run' ? (
                <div className={styles.runToolPane}>
                  <ScrollArea ref={runOutputRef} className={styles.commandOutputScroll}>
                    {runOutputLines.length ? (
                      <div className={styles.commandOutput}>
                        {runOutputLines.map((line) => (
                          <WorkbenchConsoleOutputLine
                            key={line.id}
                            text={line.text}
                            stream={line.stream}
                            className={
                              line.stream === 'stderr'
                                ? styles.commandStderr
                                : line.stream === 'system'
                                  ? styles.commandSystem
                                  : styles.commandStdout
                            }
                          />
                        ))}
                      </div>
                    ) : (
                      <Paragraph spacing="none" className={styles.commandEmpty}>
                        {t('workbench.aiTerminalEmpty')}
                      </Paragraph>
                    )}
                  </ScrollArea>
                </div>
              ) : null}

              {activeTool === 'terminal' ? (
                <WorkbenchTerminalToolPane
                  terminalSessions={terminalSessions}
                  activeTerminalSessionId={activeTerminalSessionId}
                  commandHistory={commandHistory}
                  projectFiles={projectFiles}
                  runConfigurations={runConfigurations}
                  outputRef={terminalOutputRef}
                  onTerminalInputChange={onTerminalInputChange}
                  onRunTerminalInput={onRunTerminalInput}
                />
              ) : null}

              {activeTool === 'git' ? <div className={styles.gitBottomPane}>{gitPanel}</div> : null}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
