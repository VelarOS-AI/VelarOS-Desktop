import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { lazy, Suspense, type ReactElement, useState } from 'react'
import { TreeStructureIcon } from '@phosphor-icons/react'

import {
  activeCheckpointIndex,
  isTimeTraveling,
} from '@hooks/chat/state/session/conversationCheckpoints.pure'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import { shouldShowBranchControl } from '@utils/chat/chatBranchControl.utils'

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
  variant: 'composer' | 'topbar'
}

function getBranchControlAnchorLabel(
  currentSession: ReturnType<typeof useChat>['currentSession'],
  t: ReturnType<typeof useI18n>['t']
): string {
  if (!isTimeTraveling(currentSession.checkpoints)) return t('chat.branchControlTitle')

  return `${t('chat.branchControlTitle')} · ${t('chat.checkpointTraveling', {
    position: String(activeCheckpointIndex(currentSession.checkpoints) + 1),
    total: String(currentSession.checkpoints.checkpoints.length),
  })}`
}

function BranchControlAnchor({
  anchorLabel,
  currentSession,
  onClick,
  variant,
}: BranchControlAnchorProps): ReactElement {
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
      <TreeStructureIcon size={16} weight="bold" className={styles.anchorIcon} />
    </IconButton>
  )
}

export function ChatBranchControl({
  variant = 'composer',
}: ChatBranchControlProps = {}): Nullable<ReactElement> {
  const { t } = useI18n()
  const { currentSession } = useChat()
  const [panelRequested, setPanelRequested] = useState(false)

  if (!shouldShowBranchControl(currentSession)) return null

  const anchorLabel = getBranchControlAnchorLabel(currentSession, t)

  if (!panelRequested) {
    return (
      <BranchControlAnchor
        anchorLabel={anchorLabel}
        currentSession={currentSession}
        variant={variant}
        onClick={() => setPanelRequested(true)}
      />
    )
  }

  return (
    <Suspense
      fallback={(
        <BranchControlAnchor
          anchorLabel={anchorLabel}
          currentSession={currentSession}
          variant={variant}
          onClick={() => setPanelRequested(true)}
        />
      )}
    >
      <LazyChatBranchControlPanel initialOpen variant={variant} />
    </Suspense>
  )
}
