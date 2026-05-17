import { type KeyboardEvent, type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import {
  CaretDownIcon,
  CaretUpIcon,
  GitBranchIcon,
  PlayIcon,
  PlusIcon,
  StopIcon,
  TerminalWindowIcon,
  XIcon,
} from '@phosphor-icons/react'

import { Button, IconButton, Input, Paragraph, ScrollArea, Text } from '@velaros/ui-foundation'

import { useTimerScope } from '@hooks/generic'
import type {
  WorkbenchRunOutputLine,
  WorkbenchTerminalSessionView,
} from '@/features/workbench/hooks/useWorkbenchCommandController'
import type { WorkbenchCommandHistoryItem } from '@/features/workbench/models/commands/workbenchCommandHistory'
import type { WorkbenchRunConfiguration } from '@/features/workbench/models/commands/workbenchRunConfigurations'
import {
  applyWorkbenchTerminalCompletion,
  buildWorkbenchTerminalCompletionSuggestions,
} from '@/features/workbench/models/commands/workbenchTerminalCompletion'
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
  const [terminalInputFocused, setTerminalInputFocused] = useState(false)
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(0)
  const activeTerminalSession =
    (<T,>(value: T) => (isPresent(value) ? value : null))(terminalSessions.find((session) => session.id === activeTerminalSessionId) ??
    terminalSessions[0])
  const terminalSuggestions = useMemo(
    () =>
      activeTerminalSession
        ? buildWorkbenchTerminalCompletionSuggestions({
            commandHistory,
            files: projectFiles,
            input: activeTerminalSession.input,
            runConfigurations,
          })
        : [],
    [activeTerminalSession, commandHistory, projectFiles, runConfigurations]
  )
  useEffect(() => {
    setActiveSuggestionIndex(0)
  }, [activeTerminalSession?.input, activeTerminalSession?.id])

  useEffect(() => {
    if (activeTool !== 'run') {
      return
    }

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
    if (activeTool !== 'terminal') {
      return
    }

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

  function chooseTerminalSuggestion(index: number): void {
    if (!activeTerminalSession || !terminalSuggestions.length) {
      return
    }

    const suggestion = terminalSuggestions[index] ?? terminalSuggestions[0]
    if (!suggestion) {
      return
    }

    onTerminalInputChange(
      activeTerminalSession.id,
      applyWorkbenchTerminalCompletion(activeTerminalSession.input, suggestion)
    )
  }

  function handleTerminalKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (!activeTerminalSession) {
      return
    }

    if (event.key === 'Tab') {
      if (terminalSuggestions.length) {
        event.preventDefault()
        chooseTerminalSuggestion(activeSuggestionIndex)
      }
      return
    }

    if (event.key === 'ArrowDown' && terminalSuggestions.length) {
      event.preventDefault()
      setActiveSuggestionIndex((index) => (index + 1) % terminalSuggestions.length)
      return
    }

    if (event.key === 'ArrowUp' && terminalSuggestions.length) {
      event.preventDefault()
      setActiveSuggestionIndex(
        (index) => (index - 1 + terminalSuggestions.length) % terminalSuggestions.length
      )
      return
    }

    if (event.key === 'Enter') {
      event.preventDefault()
      onRunTerminalInput(activeTerminalSession.id)
    }
  }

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
          <div className={styles.bottomToolHeader}>
            <div className={styles.bottomToolTitleGroup}>
              <Text className={styles.bottomToolTitle}>{activeToolTitle}</Text>
              {activeTool === 'terminal' ? (
                <IconButton
                  label={t('workbench.terminalNew')}
                  title={t('workbench.terminalNew')}
                  type="button"
                  size="icon-sm"
                  className={styles.bottomToolTitleIconButton}
                  onClick={onCreateTerminalSession}
                >
                  <PlusIcon size={13} />
                </IconButton>
              ) : null}
              {activeTool === 'terminal' ? (
                <div className={styles.bottomToolSessionTabs} role="tablist">
                  {terminalSessions.map((session) => (
                    <Button
                      key={session.id}
                      type="button"
                      variant="ghost"
                      size="block"
                      className={styles.bottomToolSessionTab}
                      data-active={session.id === activeTerminalSession?.id ? 'true' : 'false'}
                      title={session.title}
                      onClick={() => onActiveTerminalSessionChange(session.id)}
                    >
                      <TerminalWindowIcon size={13} />
                      <Text truncate>{session.title}</Text>
                      {!session.isRunning ? <small>{t('workbench.terminalExited')}</small> : null}
                      <XIcon
                        size={12}
                        onClick={(event) => {
                          event.stopPropagation()
                          onCloseTerminalSession(session.id)
                        }}
                      />
                    </Button>
                  ))}
                </div>
              ) : activeTool === 'git' ? (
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
              {activeTool === 'terminal' ? (
                <>
                  {activeTerminalSession?.isRunning ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => onStopTerminalSession(activeTerminalSession.id)}
                    >
                      <StopIcon size={14} />
                      {t('workbench.terminalStop')}
                    </Button>
                  ) : null}
                </>
              ) : null}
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

          {isCollapsed ? null : (
            <div className={styles.bottomToolBody}>
              {activeTool === 'run' ? (
                <div className={styles.runToolPane}>
                  <ScrollArea ref={runOutputRef} className={styles.commandOutputScroll}>
                    {runOutputLines.length ? (
                      <div className={styles.commandOutput}>
                        {runOutputLines.map((line) => (
                          <pre
                            key={line.id}
                            className={
                              line.stream === 'stderr'
                                ? styles.commandStderr
                                : line.stream === 'system'
                                  ? styles.commandSystem
                                  : styles.commandStdout
                            }
                          >
                            {line.text}
                          </pre>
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
                <div className={styles.terminalToolPane}>
                  {activeTerminalSession ? (
                    <>
                      <ScrollArea ref={terminalOutputRef} className={styles.terminalOutputScroll}>
                        <div className={styles.terminalOutput}>
                          {activeTerminalSession.lines.map((line) => (
                            <pre key={line.id} data-stream={line.stream}>
                              {line.text}
                            </pre>
                          ))}
                        </div>
                      </ScrollArea>
                      <form
                        className={styles.terminalInputForm}
                        onSubmit={(event) => {
                          event.preventDefault()
                          onRunTerminalInput(activeTerminalSession.id)
                        }}
                      >
                        <span className={styles.commandPromptMark} aria-hidden="true">
                          $
                        </span>
                        <Input
                          variant="ghost"
                          size="sm"
                          value={activeTerminalSession.input}
                          disabled={!activeTerminalSession.isRunning}
                          placeholder={t('workbench.terminalPlaceholder')}
                          onBlur={() => setTerminalInputFocused(false)}
                          onFocus={() => setTerminalInputFocused(true)}
                          onChange={(event) =>
                            onTerminalInputChange(activeTerminalSession.id, event.target.value)
                          }
                          onKeyDown={handleTerminalKeyDown}
                        />
                        <Button
                          type="submit"
                          variant="ghost"
                          size="icon-sm"
                          disabled={
                            !activeTerminalSession.isRunning || !activeTerminalSession.input.trim()
                          }
                        >
                          <PlayIcon size={13} weight="regular" />
                        </Button>
                        {terminalInputFocused && terminalSuggestions.length ? (
                          <div className={styles.terminalSuggestionMenu}>
                            {terminalSuggestions.map((suggestion, index) => (
                              <Button
                                key={`${suggestion.replacementStart}:${suggestion.value}`}
                                type="button"
                                variant="ghost"
                                size="block"
                                data-active={index === activeSuggestionIndex ? 'true' : 'false'}
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => chooseTerminalSuggestion(index)}
                              >
                                <Text truncate>{suggestion.label}</Text>
                                <small>{suggestion.detail}</small>
                              </Button>
                            ))}
                          </div>
                        ) : null}
                      </form>
                    </>
                  ) : (
                    <Paragraph spacing="none" className={styles.commandEmpty}>
                      {t('workbench.terminalEmpty')}
                    </Paragraph>
                  )}
                </div>
              ) : null}

              {activeTool === 'git' ? <div className={styles.gitBottomPane}>{gitPanel}</div> : null}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
