/**
 * @test-meta
 * title: 工作区模式一致性
 * summary: 工具 · 集合工具集合：工作区模式一致性的模式定义、执行与返回格式。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'
import { z } from 'zod'

import { WorkspaceKernelToolNames as wsTool } from '@velaros/core/constants/workspaceToolNames'
import {
  createAgentTools,
  editIntentSchema,
  editOperationUnion,
  workspaceToolInputSchemas,
} from '@velaros/workspace'

import { workspaceKernelTools } from '../../../main/tools/collections/workspace/Kernel.tool'
import {
  WorkspaceCommitEditSchema,
  WorkspaceEditOperationSchema,
  WorkspacePrepareEditOperationItemSchema,
  WorkspaceToolDescriptionDetail,
} from '../../../main/tools/collections/workspace/KernelToolShared'
import { workspaceDesktopInputSchemas } from '../../../main/tools/collections/workspace/workspaceDesktopExtensions'
import {
  defineDesktopWorkspaceTool,
  getWorkspaceAgentToolSpec,
} from '../../../main/tools/collections/workspace/workspaceKernelToolAdapter'

/** 桌面端最终 schema：inspect/execute 来自 workspaceDesktopExtensions，edit 来自 KernelToolShared（包基础 + 桌面增量）。 */
const expectedDesktopSchemas = {
  ...workspaceDesktopInputSchemas,
  [wsTool.edit]: WorkspaceCommitEditSchema,
} as const

const DesktopWorkspaceDescriptionOverrides = new Set<string>([
  wsTool.read,
  wsTool.search,
  wsTool.listFiles,
  wsTool.edit,
])

// 名字常量保留(package/内核层仍用)但已不再注册成 desktop 工具的：commitEdit(并入 ws_edit)、
// status/resolveTarget/buildEvidence(零使用的内核状态与 EvidencePack 仪式，已从模型暴露面删除)。
const UnregisteredDesktopWorkspaceTools = new Set([
  wsTool.runCommand,
  wsTool.commitEdit,
  wsTool.status,
  wsTool.resolveTarget,
  wsTool.buildEvidence,
  // run_batch 已删（DAG 编排复杂又不灵活，原子多文件改动走 ws_edit 一次多操作）。
  wsTool.runBatch,
  // prepare/amend/apply/validate(两步预备→提交仪式 + 无实义校验)已删，价值并入 ws_edit 的原子 operations。
  wsTool.prepareEdit,
  wsTool.amendEdit,
  wsTool.applyEdit,
  wsTool.validate,
])
const KernelWorkspaceToolNames = Object.values(wsTool).filter(
  (toolName) => !UnregisteredDesktopWorkspaceTools.has(toolName)
)
const KernelWorkspacePackageToolNames = KernelWorkspaceToolNames.filter(
  (toolName) => toolName !== wsTool.edit
)

for (const toolName of KernelWorkspaceToolNames) {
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

  for (const toolName of KernelWorkspacePackageToolNames) {
    const tool = workspaceKernelTools[toolName as keyof typeof workspaceKernelTools]
    const packageTool = packageToolsByName.get(toolName)
    assert.ok(tool, `missing registered tool: ${toolName}`)
    assert.ok(packageTool, `missing package agent spec for: ${toolName}`)
    if (DesktopWorkspaceDescriptionOverrides.has(toolName)) {
      assert.notEqual(
        tool.description,
        packageTool.description,
        `${toolName} should keep its desktop-specific description override`
      )
      continue
    }
    assert.equal(tool.description, packageTool.description, `${toolName} description drifted`)
  }
})

test('desktop workspace adapter defaults to package description while preserving desktop overlay fields', () => {
  const packageSpec = getWorkspaceAgentToolSpec(wsTool.status)
  const overlaySchema = z.strictObject({ cwd: z.string().optional() })
  const overlayCapabilities = {
    effectKind: 'read',
    readScopes: ['workspace'],
    concurrency: 'safe',
  } as const

  const tool = defineDesktopWorkspaceTool(wsTool.status, {
    schema: overlaySchema,
    permissions: ['fs:read'],
    capabilities: overlayCapabilities,
    isConcurrencySafe: () => true,
    middleware: { action: wsTool.status, kernel: false },
    execute: async () => ({ ok: true }),
  })

  assert.equal(tool.description, packageSpec.description)
  assert.equal(tool.schema, overlaySchema)
  assert.deepEqual(tool.permissions, ['fs:read'])
  assert.equal(tool.capabilities, overlayCapabilities)
  assert.equal(tool.isConcurrencySafe?.({}), true)
})

test('desktop workspace adapter allows narrow desktop-only description patches', () => {
  const packageSpec = getWorkspaceAgentToolSpec(wsTool.read)
  const overlaySchema = z.strictObject({
    path: z.union([z.array(z.string()), z.string()]),
    maxChars: z.number().int().positive(),
  })

  const tool = defineDesktopWorkspaceTool(wsTool.read, {
    descriptionPatch: (spec) => ({
      examples: [{ path: 'src/app.ts', maxChars: 1000 }],
      notes: [...spec.descriptionSpec.notes, '桌面补充：会根据 cwd 进入当前项目。'],
    }),
    schema: overlaySchema,
    permissions: ['fs:read'],
    middleware: { action: wsTool.read, kernel: false },
    execute: async () => ({ ok: true }),
  })

  assert.equal(packageSpec.description.length > 0, true)
  assert.equal(tool.description.startsWith('描述：'), true)
  assert.match(tool.description, /桌面补充/)
  assert.equal(tool.schema, overlaySchema)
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
