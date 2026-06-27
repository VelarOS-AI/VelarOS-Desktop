/**
 * @test-meta
 * title: Kernel Tool Materialization
 * summary: 主进程 · 智能体：验证工具结果 materializer 同时产出显示面与模型面。
 * area: main
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import {
  ContextPayloadKernelToolOutputStore,
  InMemoryContextPayloadStore,
  KernelToolResultMaterializer,
} from '@velaros/agent-runtime'
import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'

async function withTempProject<T>(action: (rootPath: string) => Promise<T>): Promise<T> {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-local-instructions-'))
  try {
    return await action(rootPath)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
}

test('KernelToolResultMaterializer keeps display output full while projecting model output', async () => {
  const outputStore = new ContextPayloadKernelToolOutputStore(new InMemoryContextPayloadStore(), {
    projectionChars: 6,
  })
  const materializer = new KernelToolResultMaterializer({ outputStore })

  const materialized = await materializer.materialize({
    sessionId: 'session-1',
    toolCallId: 'tool-1',
    toolName: 'read_file',
    args: { path: 'big.txt' },
    result: 'abcdefghijklmnopqrstuvwxyz',
  })

  assert.equal(materialized.displayResult, 'abcdefghijklmnopqrstuvwxyz')
  assert.deepEqual(materialized.modelResult, {
    __kernelRef: 'tool-output',
    outputId: materialized.storedOutput!.outputId,
    payloadRef: materialized.storedOutput!.payloadRef,
    hash: materialized.storedOutput!.hash,
    toolCallId: 'tool-1',
    toolName: 'read_file',
    chars: 26,
    preview: 'ab...z',
    retrieval: {
      tool: 'recall_context',
      args: {
        ref: materialized.storedOutput!.payloadRef,
        refKind: 'payload-ref',
        reason: 'need full read_file tool output',
      },
    },
  })
  assert.deepEqual(materialized.effects, {})
  assert.deepEqual(materialized.notices, [])
})

test('KernelToolResultMaterializer keeps output inline (no page-out) when keepOutputInline is set', async () => {
  const outputStore = new ContextPayloadKernelToolOutputStore(new InMemoryContextPayloadStore(), {
    projectionChars: 6,
  })
  const materializer = new KernelToolResultMaterializer({ outputStore })

  const materialized = await materializer.materialize({
    sessionId: 'session-1',
    toolCallId: 'tool-1',
    toolName: 'tool_map',
    args: {},
    result: 'abcdefghijklmnopqrstuvwxyz',
    // 发现/索引类工具：即便超出 projectionChars 也不卸载，模型直接拿到完整输出。
    keepOutputInline: true,
  })

  assert.equal(materialized.displayResult, 'abcdefghijklmnopqrstuvwxyz')
  assert.equal(materialized.modelResult, 'abcdefghijklmnopqrstuvwxyz')
  assert.equal(materialized.storedOutput, null)
})

test('KernelToolResultMaterializer stores oversized error output while keeping display output full', async () => {
  const payloadStore = new InMemoryContextPayloadStore()
  const outputStore = new ContextPayloadKernelToolOutputStore(payloadStore, {
    projectionChars: 10,
  })
  const materializer = new KernelToolResultMaterializer({ outputStore })
  const errorResult = {
    error: 'tool_execution_failed',
    reason: `permission denied ${'权限不足'.repeat(500)}`,
    toolName: 'bash',
  }

  const materialized = await materializer.materialize({
    sessionId: 'session-1',
    toolCallId: 'tool-error',
    toolName: 'bash',
    args: { command: 'rm protected' },
    result: errorResult,
    error: 'permission denied',
  })
  const modelResult = materialized.modelResult as {
    __kernelRef?: string
    outputId?: string
    payloadRef?: string
    hash?: string
    toolCallId?: string
    toolName?: string
    chars?: number
    preview?: string
  }

  assert.deepEqual(materialized.displayResult, errorResult)
  assert.equal(modelResult.__kernelRef, 'tool-output')
  assert.equal(modelResult.outputId, materialized.storedOutput!.outputId)
  assert.equal(modelResult.payloadRef, materialized.storedOutput!.payloadRef)
  assert.equal(modelResult.hash, materialized.storedOutput!.hash)
  assert.equal(modelResult.toolCallId, 'tool-error')
  assert.equal(modelResult.toolName, 'bash')
  assert.equal(modelResult.chars, materialized.storedOutput!.chars)
  assert.match(modelResult.preview ?? '', /\.\.\./)
  assert.ok((modelResult.preview ?? '').length <= 10)
  assert.ok(JSON.stringify(materialized.modelResult).length < JSON.stringify(errorResult).length)
  assert.deepEqual(materialized.storedOutput?.output, errorResult)
  assert.deepEqual(
    (await payloadStore.listForSession('session-1')).map((record) => ({
      toolCallId: record.toolCallId,
      toolName: record.toolName,
      serializedResult: record.serializedResult,
    })),
    [
      {
        toolCallId: 'tool-error',
        toolName: 'bash',
        serializedResult: JSON.stringify(errorResult),
      },
    ]
  )
})

test('KernelToolResultMaterializer strips notices from display and model results', async () => {
  const materializer = new KernelToolResultMaterializer()

  const materialized = await materializer.materialize({
    sessionId: 'session-1',
    toolCallId: 'tool-1',
    toolName: 'show_user_action_cards',
    args: {},
    result: {
      ok: true,
      userActionCards: [{ id: 'card-1', blocking: false }],
    },
  })

  assert.deepEqual(materialized.displayResult, { ok: true })
  assert.deepEqual(materialized.modelResult, { ok: true })
  assert.equal(materialized.notices.length, 1)
})

test('KernelToolResultMaterializer attaches local workspace instructions to ws_read model output only', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src', 'feature'), { recursive: true })
    await writeFile(join(rootPath, 'AGENTS.md'), 'Root rules are already in the system prompt.')
    await writeFile(join(rootPath, 'src', 'feature', 'AGENTS.md'), 'Prefer feature-local helpers.')
    await writeFile(join(rootPath, 'src', 'feature', 'component.ts'), 'export const value = 1\n')
    const readResult = {
      rootPath,
      count: 1,
      files: [
        {
          snapshot: {
            path: 'src/feature/component.ts',
            revision: 'rev-1',
          },
          content: 'export const value = 1\n',
        },
      ],
    }
    const materializer = new KernelToolResultMaterializer()

    const materialized = await materializer.materialize({
      sessionId: 'session-local-instructions',
      toolCallId: 'tool-read-local-instructions',
      toolName: WorkspaceKernelToolNames.read,
      args: { paths: ['src/feature/component.ts'], maxChars: 1000 },
      result: readResult,
    })

    assert.deepEqual(materialized.displayResult, readResult)
    assert.equal(Object.hasOwn(materialized.displayResult as Record<string, unknown>, 'localInstructions'), false)

    const modelResult = materialized.modelResult as {
      localInstructions?: Array<{ path: string; appliesTo: string[]; content: string }>
    }
    assert.deepEqual(modelResult.localInstructions, [
      {
        path: 'src/feature/AGENTS.md',
        appliesTo: ['src/feature/component.ts'],
        content: 'Prefer feature-local helpers.',
      },
    ])
  })
})

test('KernelToolResultMaterializer expands local instruction imports and local overrides', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src', 'feature', 'docs'), { recursive: true })
    await writeFile(
      join(rootPath, 'src', 'feature', 'AGENTS.md'),
      ['Feature rule.', '@docs/shared.md'].join('\n')
    )
    await writeFile(join(rootPath, 'src', 'feature', 'REASONIX.md'), 'Reasonix feature memory.')
    await writeFile(join(rootPath, 'src', 'feature', 'AGENTS.local.md'), 'Personal feature rule.')
    await writeFile(join(rootPath, 'src', 'feature', 'docs', 'shared.md'), 'Imported helper rule.')
    const materializer = new KernelToolResultMaterializer()

    const materialized = await materializer.materialize({
      sessionId: 'session-local-instruction-imports',
      toolCallId: 'tool-read-local-instruction-imports',
      toolName: WorkspaceKernelToolNames.read,
      args: { paths: ['src/feature/component.ts'], maxChars: 1000 },
      result: {
        rootPath,
        count: 1,
        files: [
          {
            snapshot: { path: 'src/feature/component.ts', revision: 'rev-1' },
            content: 'export const value = 1\n',
          },
        ],
      },
    })

    const modelResult = materialized.modelResult as {
      localInstructions?: Array<{ path: string; content: string }>
    }
    assert.deepEqual(
      modelResult.localInstructions?.map((instruction) => instruction.path),
      [
        'src/feature/AGENTS.md',
        'src/feature/REASONIX.md',
        'src/feature/AGENTS.local.md',
      ]
    )
    assert.match(modelResult.localInstructions?.[0]?.content ?? '', /Feature rule/)
    assert.match(modelResult.localInstructions?.[0]?.content ?? '', /Imported helper rule/)
    assert.match(modelResult.localInstructions?.[1]?.content ?? '', /Reasonix feature memory/)
    assert.match(modelResult.localInstructions?.[2]?.content ?? '', /Personal feature rule/)
  })
})

test('KernelToolResultMaterializer does not repeat already claimed local workspace instructions', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src', 'feature'), { recursive: true })
    await writeFile(join(rootPath, 'src', 'feature', 'AGENTS.md'), 'Use the local feature contract.')
    const materializer = new KernelToolResultMaterializer()

    const first = await materializer.materialize({
      sessionId: 'session-local-instructions',
      toolCallId: 'tool-read-first',
      toolName: WorkspaceKernelToolNames.read,
      args: { paths: ['src/feature/a.ts'], maxChars: 1000 },
      result: {
        rootPath,
        count: 1,
        files: [{ snapshot: { path: 'src/feature/a.ts', revision: 'rev-a' }, content: 'a\n' }],
      },
    })
    const second = await materializer.materialize({
      sessionId: 'session-local-instructions',
      toolCallId: 'tool-read-second',
      toolName: WorkspaceKernelToolNames.read,
      args: { paths: ['src/feature/b.ts'], maxChars: 1000 },
      result: {
        rootPath,
        count: 1,
        files: [{ snapshot: { path: 'src/feature/b.ts', revision: 'rev-b' }, content: 'b\n' }],
      },
    })

    assert.equal(
      (first.modelResult as { localInstructions?: unknown[] }).localInstructions?.length,
      1
    )
    assert.equal(
      (second.modelResult as { localInstructions?: unknown[] }).localInstructions,
      undefined
    )
  })
})

test('KernelToolResultMaterializer reattaches local workspace instructions for a new claim scope', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src', 'feature'), { recursive: true })
    await writeFile(join(rootPath, 'src', 'feature', 'AGENTS.md'), 'Use the local feature contract.')
    const materializer = new KernelToolResultMaterializer()

    const readResult = (path: string, revision: string) => ({
      rootPath,
      count: 1,
      files: [{ snapshot: { path, revision }, content: `${revision}\n` }],
    })
    const first = await materializer.materialize({
      sessionId: 'session-local-instructions-scope',
      localInstructionClaimScope: 'turn-1',
      toolCallId: 'tool-read-first-scope',
      toolName: WorkspaceKernelToolNames.read,
      args: { paths: ['src/feature/a.ts'], maxChars: 1000 },
      result: readResult('src/feature/a.ts', 'rev-a'),
    })
    const secondSameScope = await materializer.materialize({
      sessionId: 'session-local-instructions-scope',
      localInstructionClaimScope: 'turn-1',
      toolCallId: 'tool-read-second-scope',
      toolName: WorkspaceKernelToolNames.read,
      args: { paths: ['src/feature/b.ts'], maxChars: 1000 },
      result: readResult('src/feature/b.ts', 'rev-b'),
    })
    const thirdNewScope = await materializer.materialize({
      sessionId: 'session-local-instructions-scope',
      localInstructionClaimScope: 'turn-2',
      toolCallId: 'tool-read-third-scope',
      toolName: WorkspaceKernelToolNames.read,
      args: { paths: ['src/feature/c.ts'], maxChars: 1000 },
      result: readResult('src/feature/c.ts', 'rev-c'),
    })

    assert.equal(
      (first.modelResult as { localInstructions?: unknown[] }).localInstructions?.length,
      1
    )
    assert.equal(
      (secondSameScope.modelResult as { localInstructions?: unknown[] }).localInstructions,
      undefined
    )
    assert.equal(
      (thirdNewScope.modelResult as { localInstructions?: unknown[] }).localInstructions?.length,
      1
    )
  })
})

test('KernelToolResultMaterializer marks oversized local workspace instructions as truncated', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src', 'feature'), { recursive: true })
    await writeFile(join(rootPath, 'src', 'feature', 'AGENTS.md'), `A${'x'.repeat(7_000)}`)
    const materializer = new KernelToolResultMaterializer()

    const materialized = await materializer.materialize({
      sessionId: 'session-local-instructions-large',
      toolCallId: 'tool-read-large-local-instructions',
      toolName: WorkspaceKernelToolNames.read,
      args: { paths: ['src/feature/large.ts'], maxChars: 1000 },
      result: {
        rootPath,
        count: 1,
        files: [
          {
            snapshot: { path: 'src/feature/large.ts', revision: 'rev-large' },
            content: 'large\n',
          },
        ],
      },
    })

    const [instruction] =
      (materialized.modelResult as {
        localInstructions?: Array<{ content: string; truncated?: boolean }>
      }).localInstructions ?? []
    assert.equal(instruction?.content.length, 6_000)
    assert.equal(instruction?.truncated, true)
  })
})
