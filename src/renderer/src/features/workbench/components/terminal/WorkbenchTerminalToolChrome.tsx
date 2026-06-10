import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
  useEffect,
  useRef,
} from 'react'
import {
  CaretDownIcon,
  MinusIcon,
  PlusIcon,
  StopIcon,
  XIcon,
} from '@phosphor-icons/react'

import { WorkbenchConsoleOutputLine } from '@/features/workbench/components/terminal/WorkbenchConsoleOutputLine'
import { useWorkbenchTerminalCompletionInteractions } from '@/features/workbench/components/terminal/useWorkbenchTerminalCompletionInteractions'
import type { WorkbenchTerminalSessionView } from '@/features/workbench/hooks/workbenchCommand/workbenchCommandLines'
import type { WorkbenchCommandHistoryItem } from '@/features/workbench/models/commands/workbenchCommandHistory'
import { formatWorkbenchTerminalPrompt } from '@/features/workbench/models/commands/workbenchTerminalPresentation'
import type { WorkbenchRunConfiguration } from '@/features/workbench/models/commands/workbenchRunConfigurations'
import type { WorkbenchProjectContextFile } from '@/features/workbench/models/project/workbenchProjectContextIndex'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface WorkbenchTerminalToolHeaderProps {
  terminalSessions: WorkbenchTerminalSessionView[]
  activeTerminalSessionId: Nullable<string>
  isCollapsed: boolean
  onCreateTerminalSession: () => void
  onActiveTerminalSessionChange: (sessionId: string) => void
  onCloseTerminalSession: (sessionId: string) => void
  onStopTerminalSession: (sessionId: string) => void
  onToggleCollapsed: () => void
}

export function WorkbenchTerminalToolHeader({
  terminalSessions,
  activeTerminalSessionId,
  isCollapsed,
  onCreateTerminalSession,
  onActiveTerminalSessionChange,
  onCloseTerminalSession,
  onStopTerminalSession,
  onToggleCollapsed,
}: WorkbenchTerminalToolHeaderProps): ReactElement {
  const { t } = useI18n()
  const activeTerminalSession =
    terminalSessions.find((session) => session.id === activeTerminalSessionId) ??
    terminalSessions[0]

  return (
    <div className={styles.terminalToolHeader} data-terminal-chrome="true">
      <div className={styles.terminalToolHeaderLeading}>
        <span className={styles.terminalToolHeaderLabel}>{t('workbench.commandTabTerminal')}</span>
        <div className={styles.terminalSessionTabStrip} role="tablist">
          {terminalSessions.map((session) => {
            const isActive = session.id === activeTerminalSession?.id

            return (
              <button
                key={session.id}
                type="button"
                className={styles.terminalSessionTab}
                data-active={isActive ? 'true' : 'false'}
                data-running={session.isRunning ? 'true' : 'false'}
                title={session.title}
                role="tab"
                aria-selected={isActive}
                onClick={() => onActiveTerminalSessionChange(session.id)}
              >
                <span className={styles.terminalSessionTabLabel}>{session.title}</span>
                {!session.isRunning ? (
                  <span className={styles.terminalSessionTabMeta}>{t('workbench.terminalExited')}</span>
                ) : null}
                <span
                  className={styles.terminalSessionTabClose}
                  aria-label={t('common.close')}
                  onClick={(event) => {
                    event.stopPropagation()
                    onCloseTerminalSession(session.id)
                  }}
                >
                  <XIcon size={11} />
                </span>
              </button>
            )
          })}
        </div>
        <div className={styles.terminalToolHeaderTabActions}>
          <IconButton
            type="button"
            variant="ghost"
            size="icon-sm"
            className={styles.terminalToolHeaderIconButton}
            title={t('workbench.terminalNew')}
            label={t('workbench.terminalNew')}
            onClick={onCreateTerminalSession}
          >
            <PlusIcon size={13} />
          </IconButton>
          <IconButton
            type="button"
            variant="ghost"
            size="icon-sm"
            className={styles.terminalToolHeaderIconButton}
            title={t('workbench.terminalNew')}
            label={t('workbench.terminalNew')}
            onClick={onCreateTerminalSession}
          >
            <CaretDownIcon size={12} />
          </IconButton>
        </div>
      </div>
      <div className={styles.terminalToolHeaderTrailing}>
        {activeTerminalSession?.isRunning ? (
          <IconButton
            type="button"
            variant="ghost"
            size="icon-sm"
            className={styles.terminalToolHeaderIconButton}
            title={t('workbench.terminalStop')}
            label={t('workbench.terminalStop')}
            onClick={() => onStopTerminalSession(activeTerminalSession.id)}
          >
            <StopIcon size={14} />
          </IconButton>
        ) : null}
        <IconButton
          type="button"
          variant="ghost"
          size="icon-sm"
          className={styles.terminalToolHeaderIconButton}
          title={
            isCollapsed ? t('workbench.expandToolWindow') : t('workbench.collapseToolWindow')
          }
          label={
            isCollapsed ? t('workbench.expandToolWindow') : t('workbench.collapseToolWindow')
          }
          onClick={onToggleCollapsed}
        >
          <MinusIcon size={14} />
        </IconButton>
      </div>
    </div>
  )
}

interface WorkbenchTerminalToolPaneProps {
  terminalSessions: WorkbenchTerminalSessionView[]
  activeTerminalSessionId: Nullable<string>
  commandHistory: readonly WorkbenchCommandHistoryItem[]
  projectFiles: readonly WorkbenchProjectContextFile[]
  runConfigurations: readonly WorkbenchRunConfiguration[]
  outputRef: RefObject<HTMLDivElement | null>
  onTerminalInputChange: (sessionId: string, input: string) => void
  onRunTerminalInput: (sessionId: string) => void
}

export function WorkbenchTerminalToolPane({
  terminalSessions,
  activeTerminalSessionId,
  commandHistory,
  projectFiles,
  runConfigurations,
  outputRef,
  onTerminalInputChange,
  onRunTerminalInput,
}: WorkbenchTerminalToolPaneProps): ReactElement {
  const { t } = useI18n()
  const inputRef = useRef<HTMLInputElement>(null)
  const { activeTerminalSession, handleTerminalKeyDown } = useWorkbenchTerminalCompletionInteractions({
    terminalSessions,
    activeTerminalSessionId,
    commandHistory,
    projectFiles,
    runConfigurations,
    onTerminalInputChange,
    onRunTerminalInput,
  })

  useEffect(() => {
    inputRef.current?.focus()
  }, [activeTerminalSession?.id])

  function submitTerminalInput(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (!activeTerminalSession) return

    onRunTerminalInput(activeTerminalSession.id)
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    handleTerminalKeyDown(event)
  }

  if (!activeTerminalSession) {
    return (
      <Paragraph spacing="none" className={styles.commandEmpty}>
        {t('workbench.terminalEmpty')}
      </Paragraph>
    )
  }

  const prompt = formatWorkbenchTerminalPrompt(activeTerminalSession)

  return (
    <div className={styles.terminalToolPane}>
      <ScrollArea ref={outputRef} className={styles.terminalOutputScroll}>
        <div className={styles.terminalOutput}>
          {activeTerminalSession.lines.map((line) => (
            <WorkbenchConsoleOutputLine
              key={line.id}
              text={line.text}
              stream={line.stream}
              className={styles.terminalOutputLine}
            />
          ))}
          {activeTerminalSession.isRunning ? (
            <form className={styles.terminalPromptRow} onSubmit={submitTerminalInput}>
              <span className={styles.terminalPromptLabel}>{prompt}</span>
              <input
                ref={inputRef}
                className={styles.terminalPromptInput}
                value={activeTerminalSession.input}
                aria-label={t('workbench.terminalPlaceholder')}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                onChange={(event) =>
                  onTerminalInputChange(activeTerminalSession.id, event.target.value)
                }
                onKeyDown={handleInputKeyDown}
              />
            </form>
          ) : null}
        </div>
      </ScrollArea>
    </div>
  )
}
