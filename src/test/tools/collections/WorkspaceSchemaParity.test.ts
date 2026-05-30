import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceKernelToolNames as wsTool } from '@velaros/core/constants/workspaceToolNames'
import {
  createAgentTools,
  editIntentSchema,
  editOperationUnion,
  workspaceToolInputSchemas,
} from '@velaros/workspace'

import { workspaceKernelTools } from '../../../main/tools/collections/workspace/Kernel.tool'
import {
  WorkspaceAmendEditSchema,
  WorkspaceCommitEditSchema,
  WorkspaceEditOperationSchema,
  WorkspacePrepareEditOperationItemSchema,
  WorkspacePrepareEditSchema,
  WorkspaceToolDescriptionDetail,
} from '../../../main/tools/collections/workspace/KernelToolShared'
import { workspaceDesktopInputSchemas } from '../../../main/tools/collections/workspace/workspaceDesktopExtensions'

/** 桌面端最终 schema：inspect/execute 来自 workspaceDesktopExtensions，edit 来自 KernelToolShared（包基础 + 桌面增量）。 */
const expectedDesktopSchemas = {
  ...workspaceDesktopInputSchemas,
  [wsTool.prepareEdit]: WorkspacePrepareEditSchema,
  [wsTool.amendEdit]: WorkspaceAmendEditSchema,
  [wsTool.commitEdit]: WorkspaceCommitEditSchema,
} as const

for (const toolName of Object.values(wsTool)) {
  test(`workspace schema parity: ${toolName} uses declared desktop schema (identity)`, () => {
    const tool = workspaceKernelTools[toolName as keyof typeof workspaceKernelTools]
    const expected = expectedDesktopSchemas[toolName as keyof typeof expectedDesktopSchemas]
    assert.ok(tool, `missing registered tool: ${toolName}`)
    assert.ok(expected, `missing expected desktop schema for: ${toolName}`)
    assert.equal(tool.schema, expected, `${toolName} schema drifted from desktop SSOT`)
  })
}

test('desktop workspace tool descriptions come from @velaros/workspace agent specs', () => {
  const packageToolsByName = new Map(
    createAgentTools(null as never, { detail: WorkspaceToolDescriptionDetail }).map((tool) => [
      tool.name,
      tool,
    ])
  )

  for (const toolName of Object.values(wsTool)) {
    const tool = workspaceKernelTools[toolName as keyof typeof workspaceKernelTools]
    const packageTool = packageToolsByName.get(toolName)
    assert.ok(tool, `missing registered tool: ${toolName}`)
    assert.ok(packageTool, `missing package agent spec for: ${toolName}`)
    assert.equal(tool.description, packageTool.description, `${toolName} description drifted`)
  }
})

test('package workspaceToolInputSchemas covers kernel tool names used by desktop inspect/execute layer', () => {
  for (const name of [
    wsTool.status,
    wsTool.read,
    wsTool.stat,
    wsTool.search,
    wsTool.listFiles,
    wsTool.symbols,
    wsTool.resolveTarget,
    wsTool.buildEvidence,
    wsTool.diff,
    wsTool.applyEdit,
    wsTool.validate,
    wsTool.rollback,
    wsTool.runBatch,
  ]) {
    assert.ok(
      name in workspaceToolInputSchemas,
      `package workspaceToolInputSchemas missing ${name}`
    )
  }
})

test('App edit schemas remain identity-equal to @velaros/workspace single source', () => {
  assert.equal(WorkspaceEditOperationSchema, editOperationUnion)
  assert.equal(WorkspacePrepareEditOperationItemSchema, editIntentSchema)
})
