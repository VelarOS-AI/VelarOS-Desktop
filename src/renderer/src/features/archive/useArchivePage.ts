import { useRef, useState } from 'react'

import { Log } from '@velaros-ai/velaros/core'

import { useChatSessionList } from '@/hooks/chat/runtime/hooks/useChat'
import type { ChatSessionListItem } from '@/hooks/chat/runtime/hooks/useChat/chatContext'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'

type Conversation = { kind: 'session' | 'member'; id: string; title: string }
type Folder = { kind: 'folder'; id: string; title: string; members: Conversation[] }
export type ArchiveItem = Conversation | Folder

type Operation = 'delete' | 'restore'
const keyOf = (item: ArchiveItem): string => `${item.kind}:${item.id}`

export function useArchivePage() {
  const list = useChatSessionList()
  const { locale, t, messageLatest } = useStableGlobalMessageTranslate()
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set())
  const [confirmation, setConfirmation] = useState<readonly ArchiveItem[]>([])
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const needle = query.trim().toLocaleLowerCase(locale)
  const matches = ({ title }: { title: string }) => title.toLocaleLowerCase(locale).includes(needle)
  const conversation = (
    session: ChatSessionListItem,
    kind: Conversation['kind']
  ): Conversation => ({
    id: session.id,
    kind,
    title: session.title || t('sidebar.newChat'),
  })
  const folders: Folder[] = list.archivedFolderGroups
    .map((folder) => ({
      kind: 'folder' as const,
      id: folder.folderId,
      title: folder.title,
      members: folder.members.map((member) => conversation(member, 'member')),
    }))
    .filter((folder) => matches(folder) || folder.members.some(matches))
  const sessions = list.archivedSessions
    .map((session) => conversation(session, 'session'))
    .filter(matches)
  const visible = [
    ...folders,
    ...folders.flatMap((folder) => (expanded.has(folder.id) ? folder.members : [])),
    ...sessions,
  ]
  const isSelected = (item: ArchiveItem) => selection.has(keyOf(item))
  const selected = visible.filter(isSelected)
  const confirmedKeys = new Set(confirmation.map(keyOf))
  const pendingDelete = visible.filter((item) => confirmedKeys.has(keyOf(item)))
  const isPending = (item: ArchiveItem) =>
    list.pendingOperationIds.has(item.id) ||
    (item.kind === 'folder' &&
      item.members.some((member) => list.pendingOperationIds.has(member.id)))

  function select(items: readonly ArchiveItem[], checked: boolean): void {
    setSelection((current) => {
      const next = new Set(current)
      for (const item of items) {
        if (checked) next.add(keyOf(item))
        else next.delete(keyOf(item))
        if (item.kind === 'folder') for (const member of item.members) next.delete(keyOf(member))
      }
      return next
    })
  }
  function toggleFolder(folder: Folder): void {
    const next = new Set(expanded)
    if (next.delete(folder.id)) select(folder.members, false)
    else next.add(folder.id)
    setExpanded(next)
  }
  function apply(item: ArchiveItem, operation: Operation): Promise<void> {
    if (item.kind === 'folder')
      return operation === 'delete' ? list.deleteSession(item.id) : list.unarchiveSession(item.id)
    if (operation === 'delete') return list.deleteWorkspace(item.id)
    return item.kind === 'member'
      ? list.unarchiveWorkspaceOnlyFromArchivedFolder(item.id)
      : list.unarchiveWorkspace(item.id)
  }
  async function run(items: readonly ArchiveItem[], operation: Operation): Promise<void> {
    if (running.current || !items.length || items.some(isPending)) return
    running.current = true
    setBusy(true)
    const completed: ArchiveItem[] = []
    const failed: ArchiveItem[] = []
    let reason: unknown
    try {
      for (const item of items) {
        try {
          await apply(item, operation)
          completed.push(item)
        } catch (error) {
          failed.push(item)
          reason = error
          Log.tag('Archive').caught('操作归档失败', error)
        }
      }
      select(completed, false)
      if (operation === 'delete') setConfirmation(failed)
      if (failed.length)
        messageLatest.current.error({
          title: t(
            operation === 'delete' ? 'archive.deleteErrorTitle' : 'archive.restoreErrorTitle'
          ),
          description: translateAppErrorMessage(locale, reason),
        })
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return {
    t,
    query,
    folders,
    sessions,
    expanded,
    toggleFolder,
    isSelected,
    selected,
    select,
    busy,
    isPending,
    run,
    pendingDelete,
    setConfirmation,
    hasArchived: Boolean(list.archivedFolderGroups.length || list.archivedSessions.length),
    search(value: string) {
      setQuery(value)
      setSelection(new Set())
    },
    clearSelection() {
      setSelection(new Set())
    },
  }
}
