import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown'
import { type ReactElement, useRef, useState } from 'react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'

import { SessionMenuItems, useArchiveWorkspace } from '@/components/shell/sidebar/SessionMenuItems'
import { useChatAppShell } from '@/hooks/chat/runtime/hooks/useChat'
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
  const trigger = useRef<Nullable<HTMLButtonElement>>(null)
  const menu = useRef<Nullable<HTMLDivElement>>(null)
  const leavingWithTab = useRef(false)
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
          ref={trigger}
          className={styles.title}
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={actions.pendingOperationIds.has(id)}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown') return
            event.preventDefault()
            setOpen(true)
          }}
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
        ref={menu}
        className={sidebar.sessionContextMenu}
        onOpenAutoFocus={() => {
          leavingWithTab.current = false
          menu.current
            ?.querySelector<HTMLElement>('[role="menuitem"]')
            ?.focus({ preventScroll: true })
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Tab') return
          // 让原生 Tab 从标题继续，避免浮层卸载后焦点回跳。
          leavingWithTab.current = true
          trigger.current?.focus({ preventScroll: true })
          setOpen(false)
        }}
        onCloseAutoFocus={(event) => {
          if (edit.editingSessionId || leavingWithTab.current) event.preventDefault()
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
