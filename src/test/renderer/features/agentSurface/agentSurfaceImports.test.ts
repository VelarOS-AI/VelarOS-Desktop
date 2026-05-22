import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { test } from 'bun:test'

const MemoryPageSource = readFileSync('src/renderer/src/pages/MemoryPage.tsx', 'utf8')
const MemoryManagerSurfaceSource = readFileSync(
  'src/renderer/src/features/agentSurface/hooks/useMemoryManagerAgentSurface.ts',
  'utf8'
)
const AgentSurfaceSessionSource = readFileSync(
  'src/renderer/src/features/agentSurface/hooks/useAgentSurfaceSession.ts',
  'utf8'
)
const WorkbenchChatPanelSource = readFileSync(
  'src/renderer/src/features/workbench/components/chat/WorkbenchChatPanel.tsx',
  'utf8'
)
const WorkbenchAgentSurfaceSource = readFileSync(
  'src/renderer/src/features/workbench/hooks/useWorkbenchAgentSurface.ts',
  'utf8'
)
const DevConsolePageModelSource = readFileSync(
  'src/renderer/src/features/devConsole/hooks/useDevConsolePageModel.tsx',
  'utf8'
)

test('memory manager assistant uses the isolated agent surface hook', () => {
  assert.match(MemoryPageSource, /useMemoryManagerAgentSurface/)
  assert.doesNotMatch(MemoryPageSource, /useChatPageSurface/)
})

test('memory manager surface is pinned to the memory-manager profile', () => {
  assert.match(MemoryManagerSurfaceSource, /agentSurfaceId: 'memory-manager'/)
  assert.match(MemoryManagerSurfaceSource, /developerContext: 'memory-manager'/)
})

test('agent surface session does not depend on the chat page aggregate hook', () => {
  assert.doesNotMatch(AgentSurfaceSessionSource, /useChatPageSurface/)
  assert.doesNotMatch(AgentSurfaceSessionSource, /useChatPageChatContextSlice/)
})

test('workbench assistant uses the isolated workbench agent surface', () => {
  assert.match(WorkbenchChatPanelSource, /useWorkbenchAgentSurface/)
  assert.doesNotMatch(WorkbenchChatPanelSource, /useChatPageSurface/)
  assert.match(WorkbenchAgentSurfaceSource, /agentSurfaceId: 'workbench-ai'/)
})

test('dev console uses agent surface adapters instead of chat page private wiring', () => {
  assert.match(DevConsolePageModelSource, /useAgentSurfaceComposer/)
  assert.match(DevConsolePageModelSource, /useAgentSurfaceWorkspaceBrowser/)
  assert.match(DevConsolePageModelSource, /agentSurfaceWorkspaceRefreshKey/)
  assert.doesNotMatch(DevConsolePageModelSource, /useChatPageComposerSurface/)
  assert.doesNotMatch(DevConsolePageModelSource, /useChatPageWorkspaceBrowserSlice/)
  assert.doesNotMatch(DevConsolePageModelSource, /chatPageWorkspaceRefreshKey/)
})
