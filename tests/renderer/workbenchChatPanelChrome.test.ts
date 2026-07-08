import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

test('workbench AI panel exposes session controls in its top bar', () => {
  const source = readRepoFile(
    'src/renderer/src/features/workbench/components/chat/WorkbenchChatPanel.tsx'
  )
  const styles = readRepoFile(
    'src/renderer/src/styles/features/workbench/WorkbenchPage.module.css'
  )
  const sidebar = readRepoFile('src/renderer/src/components/shell/Sidebar.tsx')
  const chatTypes = readRepoFile('src/renderer/src/hooks/chat/runtime/models/chatTypes.ts')
  const folderDiskIo = readRepoFile(
    'src/renderer/src/hooks/chat/state/session/chatSessionDiskIO.ts'
  )
  const folderPersistence = readRepoFile(
    'src/renderer/src/hooks/chat/state/session/chatSessionPersistence.ts'
  )
  const messageBubbleStyles = readRepoFile(
    'src/renderer/src/styles/components/chat/conversation/bubbles/MessageBubble.module.css'
  )

  assert.match(source, /useChatSessionList/u)
  assert.match(source, /BusinessCascadingMenu/u)
  assert.match(source, /createWorkbenchChatSurfaceScope/u)
  assert.match(source, /isWorkbenchChatSessionGroup/u)
  assert.match(source, /conversationVersion/u)
  assert.match(source, /scopedConversationRefreshKey/u)
  assert.match(source, /conversationRefreshKey=\{scopedConversationRefreshKey\}/u)
  assert.match(source, /onOpenWorkspacePath=\{onOpenWorkspacePath\}/u)
  assert.match(source, /styles\.workbenchChatTopBar/u)
  assert.match(source, /styles\.workbenchChatSessionMenuButton/u)
  assert.match(source, /styles\.workbenchChatSessionMenuPanel/u)
  assert.match(source, /startNewChat\(\{\s*projectRef: normalizedProjectRoot,/u)
  assert.match(source, /surfaceScope: createWorkbenchChatSurfaceScope\(normalizedProjectRoot\)/u)
  assert.match(source, /onSelectGroup\(group\)/u)
  assert.match(source, /selectSession\(group\.folderId, targetMember\.memberSessionId\)/u)
  assert.match(source, /deleteSession\(activeGroup\.folderId\)/u)
  assert.doesNotMatch(source, /<select/u)
  assert.match(source, /aria-label=\{t\('workbench\.aiChatToolWindow'\)\}/u)
  assert.match(styles, /\.workbenchChatTopBar/u)
  assert.match(styles, /\.workbenchChatSessionMenuButton/u)
  assert.match(styles, /\.workbenchChatSessionMenuPanel/u)
  assert.match(styles, /\.workbenchChatIconButton/u)
  assert.match(sidebar, /group\.kind === sessionPane\.mode && !group\.surfaceScope/u)
  assert.match(sidebar, /const paneSessionMemberIds = new Set/u)
  assert.match(sidebar, /sessions: paneSessions/u)
  assert.doesNotMatch(sidebar, /sessions: sessionPane\.sessions/u)
  assert.match(chatTypes, /surfaceScope: Nullable<ChatFolderSurfaceScope>/u)
  assert.match(folderDiskIo, /surfaceScope: folder\.surfaceScope/u)
  assert.match(folderPersistence, /surfaceScope: entry\.surfaceScope/u)
  assert.match(
    messageBubbleStyles,
    /\.thinkingBlock \.toolActivityToggle[\s\S]*color: var\(--foreground-tertiary\)/u
  )
  assert.match(
    messageBubbleStyles,
    /\.thinkingBlock \.toolActivityToggleRunning[\s\S]*color: var\(--foreground-secondary\)/u
  )
  assert.match(
    messageBubbleStyles,
    /\.thinkingPlainText[\s\S]*color: var\(--foreground-tertiary\)/u
  )
})
