import { type ReactElement, useEffect, useRef } from 'react'
import {
  CaretDownIcon,
  CaretUpIcon,
  GitBranchIcon,
} from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'

import { useTimerScope } from '@hooks/generic'
import { WorkbenchConsoleOutputLine } from '@/features/workbench/components/terminal/WorkbenchConsoleOutputLine'
import {
  WorkbenchTerminalToolHeader,
  WorkbenchTerminalToolPane,
} from '@/features/workbench/components/terminal/WorkbenchTerminalToolChrome'
import type {
  WorkbenchRunToolBundle,
  WorkbenchTerminalToolBundle,
} from '@/features/workbench/types/workbenchSurfaceBundles'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export type BottomTool = 'git' | 'problems' | 'run' | 'terminal'

interface CommandPanelProps {
  activeTool: BottomTool
  workbenchRun: WorkbenchRunToolBundle
  workbenchTerminal: WorkbenchTerminalToolBundle
  isCollapsed: boolean
  gitPanel: ReactElement
  problemsPanel: ReactElement
  onToggleCollapsed: () => void
  onCreateTerminalSession: () => void
  onActiveTerminalSessionChange: (sessionId: string) => void
  onTerminalInputChange: (sessionId: string, input: string) => void
  onRunTerminalInput: (sessionId: string) => void
  onStopTerminalSession: (sessionId: string) => void
  onCloseTerminalSession: (sessionId: string) => void
}

export function CommandPanel({
  activeTool,
  workbenchRun: { runOutputLines, commandHistory, runConfigurations, projectFiles },
  workbenchTerminal: { terminalSessions, activeTerminalSessionId },
  isCollapsed,
  gitPanel,
  problemsPanel,
  onToggleCollapsed,
  onCreateTerminalSession,
  onActiveTerminalSessionChange,
  onTerminalInputChange,
  onRunTerminalInput,
  onStopTerminalSession,
  onCloseTerminalSession,
}: CommandPanelProps): ReactElement {
  const { t } = useI18n()
  const timers = useTimerScope('CommandPanel')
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

  const activeToolTitle =
    activeTool === 'problems'
      ? t('workbench.editorProblems')
      : activeTool === 'terminal'
        ? t('workbench.commandTabTerminal')
        : activeTool === 'git'
          ? t('workbench.gitToolWindow')
          : t('workbench.commandTabRuns')

  return (
    <section className={styles.commandPanel} data-collapsed={isCollapsed ? 'true' : 'false'}>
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
              <span className={styles.bottomToolTitle}>{activeToolTitle}</span>
              {activeTool === 'git' ? (
                <div className={styles.bottomToolSessionTabs} role="tablist">
                  <Button
                    variant="ghost"
                    size="block"
                    className={styles.bottomToolSessionTab}
                    data-active="true"
                    title={t('workbench.gitLog')}
                    role="tab"
                    aria-selected
                  >
                    <GitBranchIcon size={13} />
                    <span>{t('workbench.gitLog')}</span>
                  </Button>
                </div>
              ) : null}
            </div>
            <div className={styles.bottomToolActions}>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                title={
                  isCollapsed ? t('workbench.expandToolWindow') : t('workbench.collapseToolWindow')
                }
                aria-label={
                  isCollapsed ? t('workbench.expandToolWindow') : t('workbench.collapseToolWindow')
                }
                onClick={onToggleCollapsed}
              >
                {isCollapsed ? <CaretUpIcon size={14} /> : <CaretDownIcon size={14} />}
              </Button>
            </div>
          </div>
        )}

        {isCollapsed ? null : (
          <>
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

              {activeTool === 'problems' ? (
                <div className={styles.problemsBottomPane}>{problemsPanel}</div>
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
          </>
        )}
      </div>
    </section>
  )
}
