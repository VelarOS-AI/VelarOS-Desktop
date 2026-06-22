/**
 * @test-meta
 * title: 侧边栏会话搜索 workspace context 跳转
 * summary: Renderer · 侧边栏：远程会话搜索命中 inactive workspace context 时，选择结果会切到对应 context。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

const SearchDialogSourcePath = resolve(
  'src/renderer/src/components/shell/sidebar/SidebarSessionSearchDialog.tsx'
)
const SessionActionsSourcePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatSessionActions.ts'
)
const SidebarSharedSourcePath = resolve(
  'src/renderer/src/components/shell/sidebar/sidebarSessionList.shared.ts'
)

test('sidebar search result selection passes workspace context id to session selection', () => {
  const searchDialogSource = readFileSync(SearchDialogSourcePath, 'utf8')
  const sessionActionsSource = readFileSync(SessionActionsSourcePath, 'utf8')
  const sidebarSharedSource = readFileSync(SidebarSharedSourcePath, 'utf8')

  assert.match(
    searchDialogSource,
    /const workspaceContextId = view\.group\.matches\[0\]\?\.workspaceContextId/u
  )
  assert.match(searchDialogSource, /handleSelectSession\(view\.session,\s*workspaceContextId\)/u)
  assert.match(searchDialogSource, /onSelectSession\(view\.group\.sessionId,\s*workspaceContextId\)/u)
  assert.match(sidebarSharedSource, /onSelectSession: \(sessionId: string,\s*workspaceContextId\?:/u)
  assert.match(sessionActionsSource, /selectSession = useCallback\(\s*\(\s*sessionId: string,\s*workspaceContextId\?:/u)
  assert.match(sessionActionsSource, /selectSessionWorkspaceContext\(session,\s*normalizedWorkspaceContextId\)/u)
})
