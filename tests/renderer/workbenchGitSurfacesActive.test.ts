import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

import { resolveWorkbenchGitSurfacesActive } from '../../src/renderer/src/features/workbench/models/git/workbenchGitSurfaceActivation.ts'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

test('workbench commit tool window activates full Git summaries', () => {
  assert.equal(
    resolveWorkbenchGitSurfacesActive({
      activeBottomTool: 'run',
      activeLeftTool: 'commit',
      activeWorkbenchChatSessionId: null,
      isCommandPanelCollapsed: true,
    }),
    true
  )
})

test('workbench bottom Git panel and chat also activate full Git summaries', () => {
  assert.equal(
    resolveWorkbenchGitSurfacesActive({
      activeBottomTool: 'git',
      activeLeftTool: 'project',
      activeWorkbenchChatSessionId: null,
      isCommandPanelCollapsed: false,
    }),
    true
  )
  assert.equal(
    resolveWorkbenchGitSurfacesActive({
      activeBottomTool: 'run',
      activeLeftTool: 'project',
      activeWorkbenchChatSessionId: 'chat-session',
      isCommandPanelCollapsed: true,
    }),
    true
  )
})

test('workbench project/file surface does not request full Git summaries by default', () => {
  assert.equal(
    resolveWorkbenchGitSurfacesActive({
      activeBottomTool: 'run',
      activeLeftTool: 'project',
      activeWorkbenchChatSessionId: null,
      isCommandPanelCollapsed: true,
    }),
    false
  )
})

test('workbench refreshes Git after project workspace binding completes', () => {
  const projectController = readRepoFile(
    'src/renderer/src/features/workbench/hooks/useWorkbenchProjectController.ts'
  )
  const workbenchController = readRepoFile(
    'src/renderer/src/features/workbench/hooks/useWorkbenchController.ts'
  )
  const pageModel = readRepoFile(
    'src/renderer/src/features/workbench/hooks/useStandaloneWorkbenchPageModel.tsx'
  )
  const gitState = readRepoFile('src/renderer/src/features/workbench/hooks/useWorkbenchGitState.ts')

  assert.match(projectController, /workspaceBindingVersion/u)
  assert.match(projectController, /setWorkspaceBindingVersion\(\(version\) => version \+ 1\)/u)
  assert.match(workbenchController, /workspaceBindingVersion: project\.workspaceBindingVersion/u)
  assert.match(pageModel, /workspaceBindingVersion: workbench\.workspaceBindingVersion/u)
  assert.match(gitState, /workspaceBindingVersion/u)
  assert.match(gitState, /reason: 'workspace-bound', force: true/u)
})
