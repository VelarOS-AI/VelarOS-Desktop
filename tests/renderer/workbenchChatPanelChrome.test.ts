import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

function readCssBlock(source: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = new RegExp(`${escapedSelector}\\s*\\{[^}]*\\}`, 'u').exec(source)
  assert.ok(match, `missing CSS block for ${selector}`)
  return match[0]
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
  const menuButtonHoverStyles = readCssBlock(
    styles,
    ".workbenchChatSessionMenuButton:is(:hover, :focus-visible, [data-open='true'])"
  )
  const menuPanelStyles = readCssBlock(styles, '.workbenchChatSessionMenuPanel')
  const menuListStyles = readCssBlock(styles, '.workbenchChatSessionMenuList')
  const menuItemStyles = readCssBlock(styles, '.workbenchChatSessionMenuItem')
  const activeMenuItemStyles = readCssBlock(
    styles,
    ".workbenchChatSessionMenuItem[data-active='true']"
  )
  const iconButtonHoverStyles = readCssBlock(
    styles,
    ".workbenchChatIconButton:is(:hover, :focus-visible, [data-active='true'])"
  )

  assert.match(source, /useChatSessionList/u)
  assert.match(source, /useRef/u)
  assert.match(source, /BusinessCascadingMenu/u)
  assert.match(source, /createWorkbenchChatSurfaceScope/u)
  assert.match(source, /isWorkbenchChatSessionGroup/u)
  assert.match(source, /pendingStartFolderIdRef/u)
  assert.match(source, /if\s*\(pendingStartFolderIdRef\.current\)\s*return null/u)
  assert.match(source, /const createdFolderId = startNewChat/u)
  assert.match(source, /pendingStartFolderIdRef\.current = createdFolderId/u)
  assert.match(source, /if\s*\(pendingStartFolderIdRef\.current === activeGroupId\)/u)
  assert.match(source, /disabled=\{isStartNewChatDisabled\}/u)
  assert.match(source, /conversationVersion/u)
  assert.match(source, /scopedConversationRefreshKey/u)
  assert.match(source, /conversationRefreshKey=\{scopedConversationRefreshKey\}/u)
  assert.match(source, /onOpenWorkspacePath=\{onOpenWorkspacePath\}/u)
  assert.match(source, /styles\.workbenchChatTopBar/u)
  assert.match(source, /styles\.workbenchChatSessionMenuButton/u)
  assert.match(source, /hoverBackground=\{false\}/u)
  assert.match(
    source,
    /<ChatCircleTextIcon[\s\S]*className=\{styles\.workbenchChatSessionCurrentTitle\}/u
  )
  assert.match(source, /return group\.title\.trim\(\) \|\| fallbackTitle/u)
  assert.doesNotMatch(source, /workspaceTitle/u)
  assert.doesNotMatch(source, /resolveWorkbenchChatSessionDetail/u)
  assert.doesNotMatch(source, /workbenchChatSessionMenuDetail/u)
  assert.doesNotMatch(
    source,
    /<Text truncate className=\{styles\.workbenchChatSessionCurrentTitle\}/u
  )
  assert.match(source, /widthStrategy="content"/u)
  assert.doesNotMatch(source, /widthStrategy="anchor"/u)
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
  assert.match(menuButtonHoverStyles, /background:\s*var\(--workbench-hover\)/u)
  assert.match(styles, /\.workbenchChatSessionMenuPanel/u)
  assert.match(menuPanelStyles, /width:\s*min\(260px,\s*calc\(100vw - 32px\)\)/u)
  assert.match(menuPanelStyles, /padding:\s*4px/u)
  assert.match(menuListStyles, /@apply[^;]*w-full/u)
  assert.match(menuItemStyles, /@apply[^;]*w-full/u)
  assert.match(menuItemStyles, /min-height:\s*32px/u)
  assert.match(menuItemStyles, /padding:\s*5px 8px/u)
  assert.doesNotMatch(activeMenuItemStyles, /background:/u)
  assert.doesNotMatch(styles, /\.workbenchChatSessionMenuDetail/u)
  assert.match(styles, /\.workbenchChatIconButton/u)
  assert.match(iconButtonHoverStyles, /background:\s*var\(--workbench-hover\)/u)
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
