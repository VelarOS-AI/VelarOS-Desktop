import { type ReactElement } from 'react'

import {
  TopBarControlActionGroup,
  TopBarControlFrame,
  TopBarControlMain,
} from '@components/business/topbar/TopBarControlFrame'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import { getBranchDisplayName } from '@hooks/chat/state/session/sessionBranches.pure'
import { resolveHistoryControlCapabilities } from '@utils/chat/chatBranchControl.utils'
import { useI18n } from '@/i18n'

import { ChatBranchControl } from './ChatBranchControl'

import styles from '@/styles/components/chat/ChatSessionBranchTopBarControl.module.css'

export function ChatSessionBranchTopBarControl(): Nullable<ReactElement> {
  const { t } = useI18n()
  const { currentSession } = useChat()
  const historyCapabilities = resolveHistoryControlCapabilities(currentSession)
  if (!historyCapabilities.showControl) return null

  const activeBranch = currentSession.branches.find(
    (branch) => branch.id === currentSession.activeBranchId
  )
  const activeBranchName = activeBranch
    ? getBranchDisplayName(activeBranch)
    : currentSession.activeBranchId
  const title = historyCapabilities.showBranchTree
    ? activeBranchName
    : t('chat.checkpointHistory', {
        total: String(currentSession.checkpoints.checkpoints.length),
      })

  return (
    <TopBarControlFrame className={styles.root} title={title}>
      <TopBarControlMain className={styles.nameSlot}>
        <span className={styles.name}>{title}</span>
      </TopBarControlMain>
      <TopBarControlActionGroup className={styles.actionSlot}>
        <ChatBranchControl variant="topbar" />
      </TopBarControlActionGroup>
    </TopBarControlFrame>
  )
}
