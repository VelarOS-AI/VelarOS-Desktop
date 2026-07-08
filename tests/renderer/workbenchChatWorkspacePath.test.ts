import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveWorkbenchChatWorkspacePath } from '../../src/renderer/src/features/workbench/models/chat/workbenchChatWorkspacePath.ts'

test('workbench chat workspace links resolve into project-relative paths', () => {
  const projectRoot = '/Users/mac/WebstormProjects/cc-haha'

  assert.equal(
    resolveWorkbenchChatWorkspacePath(
      '/Users/mac/WebstormProjects/cc-haha/desktop/src/index.ts',
      projectRoot
    ),
    'desktop/src/index.ts'
  )
  assert.equal(
    resolveWorkbenchChatWorkspacePath('./desktop/src/index.ts', projectRoot),
    'desktop/src/index.ts'
  )
  assert.equal(
    resolveWorkbenchChatWorkspacePath('desktop/src/index.ts', projectRoot),
    'desktop/src/index.ts'
  )
  assert.equal(resolveWorkbenchChatWorkspacePath(projectRoot, projectRoot), '.')
  assert.equal(
    resolveWorkbenchChatWorkspacePath(
      '/Users/mac/WebstormProjects/AgentTest/apps/web/src/index.ts',
      projectRoot
    ),
    null
  )
})
