import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const ToolContextTypesPath = resolve(RootDir, 'src/main/tools/ToolContextTypes.ts')

const ExtractedTypeFiles = [
  'src/main/tools/context/ActiveContextTypes.ts',
  'src/main/tools/context/CodingSessionTypes.ts',
  'src/main/tools/context/ConversationContextTypes.ts',
  'src/main/tools/context/GovernanceContextTypes.ts',
  'src/main/tools/context/KnowledgeContextTypes.ts',
  'src/main/tools/context/MemoryContextTypes.ts',
  'src/main/tools/context/RoleContextTypes.ts',
  'src/main/tools/context/RuntimeContextTypes.ts',
  'src/main/tools/context/SystemContextTypes.ts',
]

const ExtractedInterfaces = [
  'ToolActiveContextApi',
  'ToolCodingSessionApi',
  'ToolConversationContextApi',
  'ToolGovernanceApi',
  'ToolKnowledgeApi',
  'ToolMemoryApi',
  'ToolRoleApi',
  'ToolRuntimeApi',
  'ToolSystemApi',
]

test('ToolContextTypes re-exports focused non-workspace capability type files', () => {
  const source = readFileSync(ToolContextTypesPath, 'utf-8')

  for (const relativePath of ExtractedTypeFiles) {
    assert.equal(existsSync(resolve(RootDir, relativePath)), true, `${relativePath} should exist`)
  }

  for (const interfaceName of ExtractedInterfaces) {
    assert.equal(
      source.includes(`export interface ${interfaceName}`),
      false,
      `${interfaceName} should live in a focused context type file`
    )
  }
})
