/**
 * @test-meta
 * title: 工具上下文边界锁边界锁
 * summary: 主进程 · 工具边界锁：约束工具上下文边界锁的跨层依赖与违规用法。
 * area: main
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const ToolContextTypesPath = resolve(RootDir, 'src/main/tools/ToolContextTypes.ts')
const WorkspaceCollectionTypesPath = resolve(
  RootDir,
  'src/main/tools/collections/workspace/Types.ts'
)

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

test('workspace tool context boundary uses explicit shared types instead of any escape hatches', () => {
  const sources = [
    readFileSync(ToolContextTypesPath, 'utf-8'),
    readFileSync(WorkspaceCollectionTypesPath, 'utf-8'),
  ]

  for (const source of sources) {
    assert.match(source, /workspaceSwitchSuggestion\?: WorkspaceSwitchSuggestion/)
    assert.match(source, /workspaceAutoApprovalNotice\?: WorkspaceAutoApprovalNotice/)
    assert.doesNotMatch(source, /workspaceSwitchSuggestion\?: any/)
    assert.doesNotMatch(source, /workspaceAutoApprovalNotice\?: any/)
  }

  assert.match(
    sources[1],
    /activeVerificationFailure: Nullable<CodingVerificationFailure>/
  )
  assert.doesNotMatch(sources[1], /activeVerificationFailure: any/)
})
