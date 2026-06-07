import { type ReactElement } from 'react'

import {
  TopBarControlActionGroup,
  TopBarControlFrame,
  TopBarControlMain,
} from '@components/business/topbar/TopBarControlFrame'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import { getBranchDisplayName } from '@hooks/chat/state/session/sessionBranches.pure'

import { ChatBranchControl, shouldShowBranchControl } from './ChatBranchControl'

import styles from '@/styles/components/chat/ChatSessionBranchTopBarControl.module.css'

export function ChatSessionBranchTopBarControl(): ReactElement {
  const { currentSession } = useChat()
  const activeBranch = currentSession.branches.find(
    (branch) => branch.id === currentSession.activeBranchId
  )
  const activeBranchName = activeBranch
    ? getBranchDisplayName(activeBranch)
    : currentSession.activeBranchId
  const showBranchAction = shouldShowBranchControl(currentSession)

  return (
    <TopBarControlFrame className={styles.root} title={activeBranchName}>
      <TopBarControlMain className={styles.nameSlot}>
        <span className={styles.name}>{activeBranchName}</span>
      </TopBarControlMain>
      {showBranchAction ? (
        <TopBarControlActionGroup className={styles.actionSlot}>
          <ChatBranchControl variant="topbar" />
        </TopBarControlActionGroup>
      ) : null}
    </TopBarControlFrame>
  )
}
