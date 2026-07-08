import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

test('workbench chat sends the active project root as an execution override', () => {
  const workbenchAgentSurface = readRepoFile(
    'src/renderer/src/features/workbench/hooks/useWorkbenchAgentSurface.ts'
  )
  const chatTypes = readRepoFile('src/renderer/src/hooks/chat/runtime/models/chatTypes.ts')
  const sendMessage = readRepoFile(
    'src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionSendMessage.ts'
  )

  assert.match(chatTypes, /workspaceRootOverride\?:\s*LooseOptional<string>/u)
  assert.match(workbenchAgentSurface, /workspaceRootOverride:\s*normalizedProjectRoot/u)
  assert.match(workbenchAgentSurface, /space:\s*WorkspaceSpaceKind\.Project/u)
  assert.match(workbenchAgentSurface, /pureChatMode:\s*false/u)
  assert.match(
    sendMessage,
    /const effectiveWorkspaceRoot\s*=\s*submission\.workspaceRootOverride\?\.trim\(\)\s*\|\|\s*currentSession\.rootPath/u
  )
  assert.match(sendMessage, /const sessionSpace\s*=\s*submission\.space\s*\?\?/u)
  assert.match(sendMessage, /const pureChatMode\s*=\s*submission\.pureChatMode\s*\?\?/u)
  assert.doesNotMatch(sendMessage, /workspaceRoot:\s*currentSession\.rootPath\s*\|\|\s*undefined/u)
})
