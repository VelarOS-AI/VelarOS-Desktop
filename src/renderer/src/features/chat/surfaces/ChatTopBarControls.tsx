import { RobotIcon } from '@phosphor-icons/react/dist/csr/Robot'
import { SidebarSimpleIcon } from '@phosphor-icons/react/dist/csr/SidebarSimple'
import { TerminalWindowIcon } from '@phosphor-icons/react/dist/csr/TerminalWindow'
import { WrenchIcon } from '@phosphor-icons/react/dist/csr/Wrench'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import { ChromeBrowserIcon } from '@/components/ChromeBrowserIcon'
import type { useExecutionResources } from '@/features/people/useExecutionResources'
import type { WorkbenchSidePanelControl } from '@/features/workbench/workbenchSidePanel'
import { useRendererPreferences } from '@/hooks/app/provider/AppConfigProvider'
import { useChatAppShell } from '@/hooks/chat/runtime/hooks/useChat'
import { getDisplayedChatSession, useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { useI18n } from '@/i18n/core/I18nContext'

import {
  toggleChatCommandConsole,
  useChatCommandConsoleAwaitingInput,
  useChatCommandConsoleOpen,
} from './chatCommandConsoleOpenStore'
import { WorkspaceNotebook } from './WorkspaceNotebook'

import styles from '@/styles/features/chat/ChatTopBarControls.module.css'

interface ChatTopBarControlsProps {
  resources: Pick<ReturnType<typeof useExecutionResources>, 'busy' | 'toggleBrowser'>
  sidePanel: WorkbenchSidePanelControl
  debugOpen: boolean
  onToggleDebugPane(open: boolean): void
}

export function ChatTopBarControls({
  resources,
  sidePanel,
  debugOpen,
  onToggleDebugPane,
}: ChatTopBarControlsProps): ReactElement {
  const { t } = useI18n()
  const { session } = useChatAppShell()
  const hasWorkers = useChatStore(
    (state) => getDisplayedChatSession(state).workerThreads.length > 0
  )
  const { debugFeaturesEnabled } = useRendererPreferences()
  const consoleOpen = useChatCommandConsoleOpen()
  const awaitingInput = useChatCommandConsoleAwaitingInput()
  const filesOpen = sidePanel.active === 'files'
  const workersOpen = sidePanel.active === 'workers'
  const filesLabel = t(filesOpen ? 'workbench.hideFiles' : 'workbench.showFiles')
  const workersLabel = t(workersOpen ? 'workbench.hideWorkers' : 'workbench.showWorkers')
  const consoleLabel = t('commandConsole.title')

  return (
    <div className={styles.controls} data-tour-id="workbench-actions">
      {session.hasStartedChatSession && (
        <div hidden>
          <WorkspaceNotebook sessionId={session.currentSessionId} />
        </div>
      )}
      <IconButton
        size="icon-sm"
        variant="ghost"
        label={t('workbench.browser')}
        title={t('workbench.browser')}
        disabled={resources.busy}
        onClick={() => void resources.toggleBrowser()}
      >
        <ChromeBrowserIcon size={18} />
      </IconButton>
      <IconButton
        size="icon-sm"
        variant="ghost"
        className={styles.consoleButton}
        label={consoleLabel}
        title={
          awaitingInput > 0
            ? t('commandConsole.awaitingInput', { count: awaitingInput })
            : consoleLabel
        }
        aria-pressed={consoleOpen}
        data-active={consoleOpen}
        data-attention={awaitingInput > 0}
        onClick={toggleChatCommandConsole}
      >
        <TerminalWindowIcon size={18} />
      </IconButton>
      {debugFeaturesEnabled && (
        <IconButton
          size="icon-sm"
          variant="ghost"
          label={t('debug.panelLabel')}
          title={t('debug.panelLabel')}
          aria-pressed={debugOpen}
          data-active={debugOpen}
          onClick={() => onToggleDebugPane(!debugOpen)}
        >
          <WrenchIcon size={18} />
        </IconButton>
      )}
      {hasWorkers && (
        <IconButton
          size="icon-sm"
          variant="ghost"
          label={workersLabel}
          title={workersLabel}
          aria-pressed={workersOpen}
          data-active={workersOpen}
          onClick={() => sidePanel.onChange(workersOpen ? null : 'workers')}
        >
          <RobotIcon size={18} />
        </IconButton>
      )}
      <IconButton
        size="icon-sm"
        variant="ghost"
        label={filesLabel}
        title={filesLabel}
        aria-pressed={filesOpen}
        data-active={filesOpen}
        onClick={() => sidePanel.onChange(filesOpen ? null : 'files')}
      >
        <SidebarSimpleIcon className={styles.filePanelIcon} size={18} />
      </IconButton>
    </div>
  )
}
