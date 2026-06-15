/**
 * @test-meta
 * title: 界面
 * summary: 渲染层 · 功能：验证界面的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { test } from 'bun:test'

const MemoryGraphChatSource = readFileSync(
  'src/renderer/src/features/memory/graph/useMemoryGraphChat.ts',
  'utf8'
)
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
const PageDefinitionsSource = readFileSync(
  'src/renderer/src/pages/registry/pageDefinitions.tsx',
  'utf8'
)
const DevWorkbenchDefinitionSource =
  PageDefinitionsSource.match(/definePage\(\{\n {4}id: 'devWorkbench'[\s\S]*?\n {2}\}\),/)
    ?.[0] ?? ''

test('memory graph chat uses the memory-manager agent surface profile', () => {
  assert.match(MemoryGraphChatSource, /agentSurfaceId: 'memory-manager'/)
  assert.match(MemoryGraphChatSource, /developerContext: 'memory-manager'/)
})

test('memory manager surface is pinned to the memory-manager profile', () => {
  assert.match(MemoryManagerSurfaceSource, /agentSurfaceId: 'memory-manager'/)
  assert.match(MemoryManagerSurfaceSource, /developerContext: 'memory-manager'/)
})

test('agent surface session does not depend on the chat page aggregate hook', () => {
  assert.doesNotMatch(AgentSurfaceSessionSource, /useChatPageSurface/)
  assert.doesNotMatch(AgentSurfaceSessionSource, /useChatPageChatContextSlice/)
})

test('agent surface composer receives the shared pure chat mode control', () => {
  assert.match(
    AgentSurfaceSessionSource,
    /setSessionPureChatMode: chat\.chatRuntime\.setSessionPureChatMode/
  )
})

test('workbench assistant uses the isolated workbench agent surface', () => {
  assert.match(WorkbenchChatPanelSource, /useWorkbenchAgentSurface/)
  assert.doesNotMatch(WorkbenchChatPanelSource, /useChatPageSurface/)
  assert.match(WorkbenchAgentSurfaceSource, /agentSurfaceId: 'workbench-ai'/)
})

test('dev console route is folded into the shared chat page surface', () => {
  assert.doesNotMatch(PageDefinitionsSource, /LazyDevWorkbenchPage/)
  assert.match(DevWorkbenchDefinitionSource, /agentSurfaceId="dev-workbench"/)
  assert.match(DevWorkbenchDefinitionSource, /developerContext="dev-workbench"/)
  assert.match(DevWorkbenchDefinitionSource, /showInSidebar: true/)
})
