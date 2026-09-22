import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { resolveToolInputReuse } from '@velaros-ai/agent/tool-contract'
import { createProjectKernel } from '@velaros-ai/project'
import {
  createProjectCodeAnalysisTools,
  finalizeProjectModelResult,
  projectTools,
  registerProjectFileContext,
} from '@velaros-ai/project/agent'
import { z } from 'zod'

import { ChatContextPayloadStoreAdapter } from '../../../../../src/main/storage/chat/ContextPayloadStoreAdapter'
import { ChatPayloadStore } from '../../../../../src/main/storage/chat/PayloadStore'
import { storagePathService } from '../../../../../src/main/storage/core/PathService'
import type { ToolContext } from '../../../../../src/main/tools/ToolContextTypes'
import { ToolRegistry } from '../../../../../src/main/tools/ToolRegistry'

const SessionId = 'project-tool-lifecycle'

function toolContext(ports: Record<string, unknown>): ToolContext {
  return { abortSignal: new AbortController().signal, ...ports } as ToolContext
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'desktop-project-tool-'))
  const dataRoot = await mkdtemp(join(tmpdir(), 'desktop-project-payload-'))
  const previousDataRoot = Reflect.get(storagePathService, 'resolvedDataRootDir')
  Reflect.set(storagePathService, 'resolvedDataRootDir', dataRoot)
  const kernel = await createProjectKernel({ root })
  const registry = new ToolRegistry()
  for (const [name, tool] of Object.entries(projectTools)) {
    registry.register(name, tool, tool.category)
  }
  // Reopen the backing payload store while keeping this execution branch alive.
  const codingSession = {}
  let payloads = new ChatPayloadStore()
  const contextPayloadStore = new ChatContextPayloadStoreAdapter({
    loadSessionPayloads: (sessionId) => payloads.loadSessionPayloads(sessionId),
    loadToolPayload: (sessionId, ref) => payloads.loadToolPayload(sessionId, ref),
    mutateSessionPayloads: (sessionId, mutate) => payloads.mutateSessionPayloads(sessionId, mutate),
  })
  const makeContext = () => {
    const context = toolContext({
      sessionId: SessionId,
      contextPayloadStore,
      codingSession,
      abortSignal: new AbortController().signal,
      project: {
        getRootPath: () => root,
        kernel: async () => kernel,
        runInDirectory: async (_path: string, action: () => Promise<unknown>) => action(),
        runWithApproval: async (action: () => Promise<unknown>) => action(),
        prepareMutation: async () => ({ approved: true, rootPath: root }),
        queryCode: async () => ({}),
        codeAnalysisAvailable: () => true,
      },
    })
    registerProjectFileContext(context)
    return { payloads, context }
  }
  let active = makeContext()
  let callIndex = 0
  const call = async (name: string, input: Record<string, unknown>) => {
    const context = { ...active.context, toolCallId: `project-call-${++callIndex}` }
    const tool = registry.get(name)!
    return finalizeProjectModelResult(
      context,
      await tool.execute(tool.schema.parse(input), context)
    )
  }
  const saveRendererAndReopenStorage = async () => {
    await active.payloads.saveSessionPayloads(
      {
        sessionId: SessionId,
        userMessages: {},
        assistantMessages: {
          continuing: { role: 'assistant', textBlocks: ['Continue the task'], toolCalls: [] },
        },
        toolResults: {},
      },
      { preserveContentAddressedToolResults: true }
    )
    payloads = new ChatPayloadStore()
    active = makeContext()
  }
  return {
    root,
    registry,
    call,
    saveRendererAndReopenStorage,
    context: () => active.context,
    close: async () => {
      Reflect.set(storagePathService, 'resolvedDataRootDir', previousDataRoot)
      await rm(root, { recursive: true, force: true })
      await rm(dataRoot, { recursive: true, force: true })
    },
  }
}

void test('displayed file references and immutable change receipts survive Desktop renderer saves', async () => {
  const state = await fixture()
  try {
    await writeFile(join(state.root, 'a.txt'), 'before\r\n')
    await writeFile(join(state.root, 'b.txt'), 'second\n')
    const listed = (await state.call('project:list', { limit: 1 })) as {
      cursor: string
      entries: Array<{ path: string }>
    }
    assert.ok(listed.cursor)
    await state.saveRendererAndReopenStorage()
    const next = (await state.call('project:list', { cursor: listed.cursor, limit: 1 })) as {
      entries: Array<{ path: string }>
    }
    assert.equal(next.entries.length, 1)
    assert.notEqual(next.entries[0]!.path, listed.entries[0]!.path)
    const read = (await state.call('project:read', { path: 'a.txt' })) as {
      files: Array<{ fileRef: string }>
    }
    await state.saveRendererAndReopenStorage()
    const edited = (await state.call('project:edit', {
      files: [
        { fileRef: read.files[0]!.fileRef, edits: [{ op: 'replace', range: 1, text: 'after🙂' }] },
      ],
    })) as { changeRef: string }
    assert.equal(await readFile(join(state.root, 'a.txt'), 'utf8'), 'after🙂\r\n')
    await state.saveRendererAndReopenStorage()
    const inspected = (await state.call('project:change', {
      action: 'inspect',
      changeRef: edited.changeRef,
    })) as { status: string }
    assert.equal(inspected.status, 'applied')
    await state.call('project:change', { action: 'undo', changeRef: edited.changeRef })
    assert.equal(await readFile(join(state.root, 'a.txt'), 'utf8'), 'before\r\n')
  } finally {
    await state.close()
  }
})

void test('trusted archived v1 edit retries migrate through the Desktop registry without repeating replacement text', async () => {
  const state = await fixture()
  try {
    await writeFile(join(state.root, 'a.txt'), 'before\r\n')
    const replacement = '中文🙂\\path\r\n'.repeat(4_000)
    const original = {
      edits: [{ type: 'replace_text', path: 'a.txt', oldText: 'missing', newText: replacement }],
    }
    const archive = async (kind: 'input' | 'outcome', value: unknown) => {
      const hash = createHash('sha256').update(`tool-attempt-v1:${kind}:legacy-edit`).digest('hex')
      const serializedResult = JSON.stringify(value)
      await state.context().contextPayloadStore!.put({
        sessionId: SessionId,
        hash,
        payloadRef: `ctx-payload:${SessionId}:${hash}`,
        toolCallId: 'attempt:legacy-edit',
        toolName: `__tool_attempt_${kind}__`,
        serializedResult,
        chars: serializedResult.length,
        createdAt: 1,
      })
    }
    await archive('input', {
      kind: 'tool-attempt-input',
      version: 1,
      toolName: 'project:edit',
      scope: state.root,
      args: original,
    })
    await archive('outcome', { kind: 'tool-attempt-outcome', outcome: 'not-applied' })
    await state.saveRendererAndReopenStorage()
    const tool = state.registry.get('project:edit')!
    assert.equal(tool.inputContractVersion, 2)
    assert.ok(tool.inputReuseSourceTools?.includes('project:write'))
    const options = () => ({
      inputContractVersion: tool.inputContractVersion,
      inputReuseSourceTools: tool.inputReuseSourceTools,
      migrateReusedInput: (request: Parameters<NonNullable<typeof tool.migrateReusedInput>>[0]) =>
        tool.migrateReusedInput!(request, state.context()),
    })
    const retry = {
      reuse: 'attempt:legacy-edit',
      changes: [{ op: 'set', path: ['edits', 0, 'oldText'], value: 'before' }],
    }
    await assert.rejects(
      resolveToolInputReuse(state.context(), 'project:edit', retry, 'needs-ref', options()),
      /fileRef/
    )
    const read = (await state.call('project:read', { path: 'a.txt' })) as {
      files: Array<{ fileRef: string }>
    }
    const confirmed = {
      ...retry,
      changes: [
        ...retry.changes,
        { op: 'set', path: ['edits', 0, 'fileRef'], value: read.files[0]!.fileRef },
      ],
    }
    const restored = await resolveToolInputReuse(
      state.context(),
      'project:edit',
      confirmed,
      'retry-confirmed',
      options()
    )
    assert.ok(JSON.stringify(confirmed).length < JSON.stringify(original).length / 100)
    assert.equal(tool.schema.safeParse(original).success, false)
    await assert.rejects(
      resolveToolInputReuse(state.context(), 'project:edit', confirmed, 'duplicate', options()),
      /already has a retry/
    )
    await state.call('project:edit', restored)
    assert.equal(await readFile(join(state.root, 'a.txt'), 'utf8'), `${replacement}\r\n`)
  } finally {
    await state.close()
  }
})

void test('Project analysis availability and input migration obey the same narrow Desktop host projection', async () => {
  const registry = new ToolRegistry()
  const context = toolContext({
    abortSignal: new AbortController().signal,
    project: { getRootPath: () => '/fixture', codeAnalysisAvailable: () => true },
    computer: { screenshot: () => 'image', typeText: () => 'typed' },
  })
  const analysis = createProjectCodeAnalysisTools(
    (ctx) => ctx.project.codeAnalysisAvailable?.() === true
  )
  registry.register('project:code-analysis', analysis['project:code-analysis']!, 'development-code')
  assert.equal(registry.get('project:code-analysis')!.isAvailable?.(context), true)
  registry.register(
    'fixture:reuse',
    {
      name: 'fixture:reuse',
      category: 'computer-control',
      role: 'inspect',
      description: 'fixture',
      schema: z.object({}),
      permissions: ['screen:capture'],
      inputContractVersion: 2,
      migrateReusedInput: (_request, ctx) => {
        assert.equal(ctx.computer.screenshot(), 'image')
        assert.throws(() => ctx.computer.typeText, /未声明的能力/)
        return {}
      },
      execute: async () => ({}),
    },
    'computer-control'
  )
  await registry.get('fixture:reuse')!.migrateReusedInput!(
    {
      input: {},
      sourceContractVersion: 1,
      targetContractVersion: 2,
      sourceToolName: 'fixture:reuse',
      sourceCallId: 'first',
    },
    context
  )
})
