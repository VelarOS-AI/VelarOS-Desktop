import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown'
import { type ReactElement, useState } from 'react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'

import { SessionMenuItems, useArchiveWorkspace } from '@/components/shell/sidebar/SessionMenuItems'
import { useChatAppShell } from '@/hooks/chat/runtime/hooks/useChat'
import { useSessionMarqueeTitle } from '@/hooks/chat/runtime/hooks/useSessionMarqueeTitle'
import { resolveSessionStoragePath } from '@/hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { getDisplayedChatSession, useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { useSidebarSessionState } from '@/hooks/useSidebarSessionState'
import { useI18n } from '@/i18n/core/I18nContext'

import sidebar from '@/styles/components/shell/Sidebar.module.css'
import styles from '@/styles/components/shell/TopBar.module.css'

export function ChatSessionTitle(): Nullable<ReactElement> {
  const { t } = useI18n()
  const { session, actions } = useChatAppShell()
  const id = session.currentSessionId
  const title = useChatStore((state) => getDisplayedChatSession(state).title.trim())
  const isMemberPinned = useChatStore((state) => getDisplayedChatSession(state).isMemberPinned)
  const [open, setOpen] = useState(false)
  const [hover, setHover] = useState(false)
  const fullTitle = useSessionMarqueeTitle(id, title, hover && !open)
  const archive = useArchiveWorkspace(id, actions.archiveWorkspace)
  const edit = useSidebarSessionState({
    canRenameSession: (target) => target === id && session.hasConversation,
    renameSession: actions.renameSession,
  })
  if (!title) return null
  if (edit.editingSessionId === id) {
    return (
      <Input
        autoFocus
        size="sm"
        aria-label={t('sidebar.rename')}
        className={styles.titleInput}
        value={edit.editingTitle}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => edit.setEditingTitle(event.target.value)}
        onBlur={edit.commitRename}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
          if (event.key === 'Escape') edit.cancelRename()
          else if (event.key === 'Enter') edit.commitRename()
          else return
          event.preventDefault()
        }}
      />
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <Button
          variant="ghost"
          size="sm"
          className={styles.title}
          title={fullTitle ?? title}
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={actions.pendingOperationIds.has(id)}
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
          onClick={() => setOpen(!open)}
        >
          <span>{title}</span>
          <CaretDownIcon size={13} aria-hidden />
        </Button>
      </PopoverAnchor>
      <PopoverContent
        side="bottom"
        align="center"
        sideOffset={5}
        className={sidebar.sessionContextMenu}
        onCloseAutoFocus={(event) => {
          if (edit.editingSessionId) event.preventDefault()
        }}
      >
        <SessionMenuItems
          session={{ id, isMemberPinned }}
          onClose={() => setOpen(false)}
          onRename={() => edit.beginRename(id, title)}
          onPin={actions.setSidebarFolderMemberPinned}
          resolveLink={resolveSessionStoragePath}
          onArchive={archive}
        />
      </PopoverContent>
    </Popover>
  )
}
