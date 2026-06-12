import { lazy, type ReactElement, Suspense, useState } from 'react'
import { ClockCounterClockwiseIcon, TreeStructureIcon } from '@phosphor-icons/react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import {
  activeCheckpointIndex,
  isTimeTraveling,
} from '@hooks/chat/state/session/conversationCheckpoints.pure'
import {
  resolveHistoryControlCapabilities,
  shouldShowBranchControl,
} from '@utils/chat/chatBranchControl.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/ChatBranchControl.module.css'

export { shouldShowBranchControl }

const cx = StyleUtils.bindCx(styles)
const LazyChatBranchControlPanel = lazy(async () =>
  import('./ChatBranchControlPanel').then((module) => ({
    default: module.ChatBranchControlPanel,
  }))
)

interface ChatBranchControlProps {
  variant?: 'composer' | 'topbar'
}

interface BranchControlAnchorProps {
  anchorLabel: string
  currentSession: ReturnType<typeof useChat>['currentSession']
  onClick: () => void
  showBranchTree: boolean
  variant: 'composer' | 'topbar'
}

function getBranchControlAnchorLabel(
  currentSession: ReturnType<typeof useChat>['currentSession'],
  t: ReturnType<typeof useI18n>['t'],
  showBranchTree: boolean
): string {
  const baseLabel = showBranchTree
    ? t('chat.branchControlTitle')
    : t('chat.checkpointHistory', {
        total: String(currentSession.checkpoints.checkpoints.length),
      })

  if (!isTimeTraveling(currentSession.checkpoints)) return baseLabel

  return `${baseLabel} · ${t('chat.checkpointTraveling', {
    position: String(activeCheckpointIndex(currentSession.checkpoints) + 1),
    total: String(currentSession.checkpoints.checkpoints.length),
  })}`
}

function BranchControlAnchor({
  anchorLabel,
  currentSession,
  onClick,
  showBranchTree,
  variant,
}: BranchControlAnchorProps): ReactElement {
  const Icon = showBranchTree ? TreeStructureIcon : ClockCounterClockwiseIcon

  return (
    <IconButton
      label={anchorLabel}
      size={variant === 'topbar' ? 'icon-sm' : 'icon'}
      className={cx(
        'anchor',
        variant === 'topbar' && 'anchorTopBar',
        isTimeTraveling(currentSession.checkpoints) && 'anchorTraveling'
      )}
      onClick={onClick}
    >
      <Icon size={16} weight="bold" className={styles.anchorIcon} />
    </IconButton>
  )
}

export function ChatBranchControl({
  variant = 'composer',
}: ChatBranchControlProps = {}): Nullable<ReactElement> {
  const { t } = useI18n()
  const { currentSession } = useChat()
  const [panelRequested, setPanelRequested] = useState(false)
  const historyCapabilities = resolveHistoryControlCapabilities(currentSession)

  if (!shouldShowBranchControl(currentSession)) return null

  const anchorLabel = getBranchControlAnchorLabel(
    currentSession,
    t,
    historyCapabilities.showBranchTree
  )

  if (!panelRequested) return (
      <BranchControlAnchor
        anchorLabel={anchorLabel}
        currentSession={currentSession}
        showBranchTree={historyCapabilities.showBranchTree}
        variant={variant}
        onClick={() => setPanelRequested(true)}
      />
    )

  return (
    <Suspense
      fallback={(
        <BranchControlAnchor
          anchorLabel={anchorLabel}
          currentSession={currentSession}
          showBranchTree={historyCapabilities.showBranchTree}
          variant={variant}
          onClick={() => setPanelRequested(true)}
        />
      )}
    >
      <LazyChatBranchControlPanel initialOpen variant={variant} />
    </Suspense>
  )
}
