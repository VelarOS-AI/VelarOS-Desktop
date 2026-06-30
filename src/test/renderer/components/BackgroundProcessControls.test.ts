/**
 * @test-meta
 * title: 后台进程终止控件
 * summary: Renderer · 聊天：命令卡和侧边栏必须通过受控能力终止后台任务，而不是展示裸 kill 命令。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../renderer/src')

function readRendererFile(path: string): string {
  return readFileSync(resolve(RendererRoot, path), 'utf8')
}

test('command tool render shows a session-scoped terminate button for background processes', () => {
  const render = readRendererFile('components/debug/toolRenders/command/CommandToolRender.tsx')
  const details = readRendererFile(
    'components/debug/toolRenders/command/CommandToolRenderDetails.tsx'
  )
  const capabilities = readRendererFile(
    'hooks/chat/toolRender/chatToolRenderCapabilities.shared.ts'
  )

  assert.match(capabilities, /terminateBackgroundTask/u)
  assert.match(render, /terminateBackgroundTask/u)
  assert.match(render, /backgroundProcess\.taskId/u)
  assert.match(details, /onTerminateBackgroundTask/u)
  assert.match(details, /commandTool\.terminateBackground/u)
})

test('sidebar session rows expose one-click termination for the session background tasks', () => {
  const row = readRendererFile('components/shell/sidebar/SidebarSessionRow.tsx')
  const sidebar = readRendererFile('components/shell/Sidebar.tsx')
  const shared = readRendererFile('components/shell/sidebar/sidebarSessionList.shared.ts')

  assert.match(shared, /onTerminateSessionBackgroundTasks/u)
  assert.match(sidebar, /terminateSessionBackgroundTasks/u)
  assert.match(row, /onTerminateSessionBackgroundTasks/u)
  assert.match(row, /sidebar\.terminateBackgroundTasks/u)
})

test('sidebar workspace crew lanes expose broker cancellation controls', () => {
  const sidebar = readRendererFile('components/shell/Sidebar.tsx')

  assert.match(sidebar, /cancelWorkspaceCrewInstance/u)
  assert.match(sidebar, /StopIcon/u)
  assert.match(sidebar, /Stop workspace lane/u)
  assert.match(sidebar, /instanceId:\s*group\.instanceId/u)
  assert.match(sidebar, /sessionId:\s*group\.parentCrewSessionId/u)
  assert.doesNotMatch(sidebar, /onTerminateSessionBackgroundTasks\([^)]*group\.instanceId/u)
})

test('sidebar workspace crew lanes select the scoped crew debug instance', () => {
  const sidebar = readRendererFile('components/shell/Sidebar.tsx')
  const shared = readRendererFile('components/shell/sidebar/sidebarSessionList.shared.ts')
  const app = readRendererFile('App.tsx')

  assert.match(sidebar, /selectWorkspaceCrewDebugScopeForSession/u)
  // member=session：crew debug 选择按 sessionId（不再传 workspaceContextId）。
  assert.match(
    sidebar,
    /selectWorkspaceCrewDebugScopeForSession\(\s*group\.parentCrewSessionId,\s*\{/u
  )
  assert.match(sidebar, /onOpenChatDebugPanel/u)
  assert.match(sidebar, /kind:\s*'instance'/u)
  assert.match(sidebar, /instanceId:\s*group\.instanceId/u)
  assert.match(sidebar, /Inspect workspace lane/u)
  assert.match(shared, /onOpenChatDebugPanel/u)
  assert.match(app, /setChatDebugPanelOpen\(true\)/u)
})

test('chat debug surface wires crew scoped debug export separately from parent debug export', () => {
  const surface = readRendererFile('features/chat/surfaces/ChatDebugPaneSurface.tsx')
  const crewSurface = readRendererFile('features/chat/crew-debug/CrewDebugPaneSurface.tsx')

  assert.match(surface, /buildCrewDebugDownloadPackage/u)
  assert.match(surface, /downloadTextFile/u)
  assert.match(surface, /onDownloadPackage/u)
  assert.match(crewSurface, /data-crew-debug-download/u)
})

test('chat debug surface loads crew run scope through worker thread detail view', () => {
  const surface = readRendererFile('features/chat/surfaces/ChatDebugPaneSurface.tsx')

  assert.match(surface, /WorkerThreadEditorPanel/u)
  assert.match(surface, /resolveCrewRunWorkerThreads/u)
  assert.match(surface, /renderWorkspaceCrewRunDetail/u)
  assert.match(surface, /renderRunDetail/u)
  assert.match(surface, /data-crew-debug-run-worker-threads/u)
  assert.doesNotMatch(surface, /setInterval|useInterval|poll/u)
})

test('background task indicators refresh from IPC change events instead of polling', () => {
  const sidebarHook = readRendererFile('hooks/shell/useSidebarSessionBackgroundTasks.ts')
  const debugHook = readRendererFile('hooks/debug/useDebugBackgroundTasks.ts')
  const rendererIpc = readRendererFile('ipc/index.ts')

  assert.doesNotMatch(sidebarHook, /setInterval|useInterval/u)
  assert.doesNotMatch(debugHook, /setInterval|useInterval/u)
  assert.match(sidebarHook, /onBackgroundTasksChanged/u)
  assert.match(debugHook, /onBackgroundTasksChanged/u)
  assert.match(rendererIpc, /onBackgroundTasksChanged/u)
})

test('sidebar background task indicators use one batched IPC request for visible sessions', () => {
  const sidebarHook = readRendererFile('hooks/shell/useSidebarSessionBackgroundTasks.ts')
  const debugSections = readRendererFile('components/debug/panel/DebugModuleSections.tsx')
  const rendererIpc = readRendererFile('ipc/index.ts')

  assert.match(rendererIpc, /isArray\(sessionIdOrSessionIds\)/u)
  assert.match(sidebarHook, /listBackgroundTasks\(normalizedSessionIds/u)
  assert.doesNotMatch(sidebarHook, /Promise\.all\(\s*normalizedSessionIds\.map/u)
  assert.doesNotMatch(debugSections, /useDebugBackgroundTasks/u)
})
