/**
 * @test-meta
 * title: SubAgentDispatcher
 * summary: 验证子 Agent 派发器的并发上界、类型路由与错误回灌。
 * area: services
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  KernelBackgroundJobManager,
  parseSubAgentToolResult,
  resolveSubAgentTypeConfig,
  SubAgentGuidanceRelayRegistry,
} from '@velaros/agent-runtime'
import {
  DefaultMaxSubAgentsPerExecution,
  type SubAgentTypeId,
  SubAgentTypeIds,
} from '@velaros/core/constants/subAgent'
import { AppError } from '@velaros/core/error'

import { CodingSessionTracker } from '../../../main/agent/CodingSessionTracker'
import { SubAgentDispatcher } from '../../../main/agent/SubAgentDispatcher'

function readDispatchPayload(result: string) {
  const parsed = parseSubAgentToolResult(result)
  assert.ok(parsed, 'expected structured subagent result payload')
  return parsed!
}

function readBackgroundJobId(summary: string): string {
  const match = summary.match(/后台 job id: ([^\n]+)/)
  assert.ok(match?.[1], 'expected dispatch result to include a background job id')
  return match[1]
}

function installLogStub(): void {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    }),
  })
}

function createStubModelRouter(): {
  router: any
  successes: string[]
  failures: string[]
} {
  const successes: string[] = []
  const failures: string[] = []
  const router = {
    resolve: () => ({
      runtimeOverride: {
        provider: 'openrouter',
        model: 'test/model',
        apiKey: 'key',
        baseURL: 'https://example.com',
      },
      trace: { workerType: 'scout', routeCategory: 'scout', attempts: [] },
    }),
    markSuccess: (provider: string) => successes.push(provider),
    markFailure: (provider: string) => failures.push(provider),
    createRelaxedOpenRouterRoute: () => null,
  }
  return { router, successes, failures }
}

function createStubEvents(): any {
  return {
    emitWorkerThread: () => undefined,
    forWorkerExecution: () => ({
      emitWorkerThread: () => undefined,
    }),
  }
}

function createRecordingWorkerEvents(events: any[]): any {
  return {
    emitWorkerThread: (payload: any) => events.push(payload),
    forWorkerExecution: () => ({
      emitWorkerThread: (payload: any) => events.push(payload),
    }),
  }
}

function createParentCtx(aborted = false, sessionId = 'session-1'): any {
  const controller = new AbortController()
  if (aborted) {
    controller.abort()
  }
  return {
    sessionId,
    abortSignal: controller.signal,
    hasWorkspaceRoot: () => false,
    workspace: { getRootPath: () => '/tmp/project' },
  }
}

function createPassedCommandResult(command = 'bun test'): any {
  return {
    command,
    verification: {
      kind: 'test',
      status: 'passed',
      issues: [],
    },
  }
}

function createRecordingExecution(
  approved: boolean,
  message: string | null = null
): { execution: any; calls: Array<{ message: string; options: any }> } {
  const calls: Array<{ message: string; options: any }> = []
  return {
    execution: {
      executionId: 'exec-1',
      awaitConfirmation: async () => undefined,
      awaitConfirmationDecision: async (msg: string, _signal: any, options: any) => {
        calls.push({ message: msg, options })
        return { approved, message }
      },
    },
    calls,
  }
}

function createDispatcher(
  router: any,
  registry = new SubAgentGuidanceRelayRegistry(),
  collaborationCoordinator?: any,
  backgroundJobManager?: KernelBackgroundJobManager
): SubAgentDispatcher {
  return new SubAgentDispatcher(
    router as any,
    { runWithLease: async (_r: any, _s: any, _i: any, action: any) => action() } as any,
    {
      systemConfig: { thinkingDepth: 'balanced' },
      chatConfig: baseConfig,
    } as any,
    registry,
    collaborationCoordinator,
    backgroundJobManager
  )
}

const baseConfig = {
  provider: 'openrouter',
  model: 'test/model',
  apiKey: 'key',
  baseURL: 'https://example.com',
  execution: { executionId: 'exec-1' },
} as const

test('resolveSubAgentTypeConfig maps explore to read-only scout routing', () => {
  const config = resolveSubAgentTypeConfig('explore')

  assert.equal(config.subagentType, 'explore')
  assert.equal(config.workerType, 'scout')
  assert.equal(config.roleId, 'operator')
  assert.equal(config.writeScope, null)
  assert.ok(config.toolCategories.includes('workspace-inspect'))
  assert.ok(!config.toolCategories.includes('workspace-edit'))
})

test('resolveSubAgentTypeConfig maps edit to coder with shared workspace-mutate lease', () => {
  const config = resolveSubAgentTypeConfig('edit')

  assert.equal(config.workerType, 'coder')
  assert.equal(config.roleId, 'coder')
  assert.equal(config.writeScope, 'workspace-mutate')
})

test('resolveSubAgentTypeConfig puts verify under the same workspace-mutate lease as edit', () => {
  const editScope = resolveSubAgentTypeConfig('edit').writeScope
  const verifyConfig = resolveSubAgentTypeConfig('verify')

  assert.equal(verifyConfig.workerType, 'verifier')
  // verify 与 edit 共享同一 scope → 同 workspaceRoot 下二者互斥串行，杜绝 shell 写竞态。
  assert.equal(verifyConfig.writeScope, 'workspace-mutate')
  assert.equal(verifyConfig.writeScope, editScope)
})

test('resolveSubAgentTypeConfig exposes long-tail presets as fixed small tool faces', () => {
  const expected: Record<SubAgentTypeId, { category: string; tools: string[] }> = {
    office: {
      category: 'office',
      tools: ['create_word_document', 'create_spreadsheet', 'create_presentation'],
    },
    recipe: {
      category: 'browser',
      tools: ['browser_recipe', 'browser_files'],
    },
    memory: {
      category: 'memory',
      tools: ['search_memories', 'save_memory'],
    },
  } as any

  for (const [type, spec] of Object.entries(expected) as Array<
    [SubAgentTypeId, { category: string; tools: string[] }]
  >) {
    assert.ok(SubAgentTypeIds.includes(type))
    const config = resolveSubAgentTypeConfig(type)
    assert.ok(config.toolCategories.includes(spec.category as any))
    assert.ok(config.toolNames)
    assert.ok(config.toolNames.length <= 15)
    for (const toolName of spec.tools) {
      assert.ok(config.toolNames.includes(toolName), `${type} should include ${toolName}`)
    }
  }
})

test('SubAgentDispatcher projects long-tail preset toolNames into child query options', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const backgroundJobs = new KernelBackgroundJobManager()
  const dispatcher = createDispatcher(
    router,
    new SubAgentGuidanceRelayRegistry(),
    undefined,
    backgroundJobs
  )
  const captured: Record<
    string,
    { toolCategories: string[]; toolNames: string[]; contextEpochScope: string }
  > = {}
  dispatcher.bindAgentRunner({
    query: async (_instruction: string, _ctx: any, opts: any) => {
      captured[opts.identity] = {
        toolCategories: [...(opts.toolCategories ?? [])],
        toolNames: [...(opts.allowedTools ?? [])],
        contextEpochScope: opts.contextEpochScope,
      }
      return `done ${opts.identity}`
    },
  } as any)

  for (const type of ['office', 'recipe', 'memory'] as const) {
    const description = `${type} preset`
    const result = await dispatcher.dispatch({
      input: {
        subagentType: type,
        description,
        prompt:
          `Handle the ${type} long-tail workflow in an isolated worker. ` +
          'Use the focused preset surface, complete the task, and report artifacts plus remaining risks.',
      },
      parentCtx: createParentCtx(),
      events: createStubEvents(),
      config: baseConfig as any,
    })
    const payload = readDispatchPayload(result)
    assert.equal(payload.status, 'running')
    const jobId = readBackgroundJobId(payload.summary)
    const snapshots = await backgroundJobs.waitForSession('session-1', {
      jobIds: [jobId],
      timeoutMs: 1_000,
    })
    assert.equal(snapshots[0]?.status, 'completed')
    assert.match(snapshots[0]?.output ?? '', new RegExp(`done ${description}`))
    assert.equal(captured[description]?.contextEpochScope, payload.thread_id)
  }

  assert.equal(Object.keys(captured).length, 3)
  for (const payload of Object.values(captured)) {
    assert.ok(payload.toolNames.length > 0)
    assert.ok(payload.toolNames.length <= 15)
    assert.ok(payload.toolCategories.includes('general'))
  }
  assert.ok(captured['office preset']?.toolNames.includes('create_word_document'))
  assert.ok(captured['recipe preset']?.toolNames.includes('browser_recipe'))
  assert.ok(captured['memory preset']?.toolNames.includes('save_memory'))
})

test('SubAgentDispatcher returns error summary when execution dispatch limit exceeded', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    }),
  })

  const dispatcher = new SubAgentDispatcher(
    {
      resolve: () => ({
        runtimeOverride: {
          provider: 'openrouter',
          model: 'test/model',
          apiKey: 'key',
          baseURL: 'https://example.com',
        },
        trace: { workerType: 'scout', routeCategory: 'scout', attempts: [] },
      }),
      markSuccess: () => undefined,
      markFailure: () => undefined,
      createRelaxedOpenRouterRoute: () => null,
    } as any,
    {
      runWithLease: async (
        _root: string | null,
        _scope: string | null,
        _id: string,
        action: () => Promise<string>
      ) => action(),
    } as any,
    {
      systemConfig: { thinkingDepth: 'balanced' },
      chatConfig: {
        provider: 'openrouter',
        model: 'test/model',
        apiKey: 'key',
        baseURL: 'https://example.com',
      },
    } as any,
    new SubAgentGuidanceRelayRegistry()
  )

  const parentCtx = {
    sessionId: 'session-1',
    abortSignal: new AbortController().signal,
    hasWorkspaceRoot: () => false,
    workspace: {
      getRootPath: () => '/tmp/project',
    },
  } as any

  const events = {
    emitWorkerThread: () => undefined,
    forWorkerExecution: () => ({
      emitWorkerThread: () => undefined,
    }),
  } as any

  const config = {
    provider: 'openrouter',
    model: 'test/model',
    apiKey: 'key',
    baseURL: 'https://example.com',
    execution: { executionId: 'exec-1' },
  } as any

  let queryCount = 0
  dispatcher.bindAgentRunner({
    query: async () => {
      queryCount += 1
      return `result-${queryCount}`
    },
  } as any)

  const results = await Promise.all(
    Array.from({ length: DefaultMaxSubAgentsPerExecution + 4 }, (_item, index) =>
      dispatcher.dispatch({
        input: {
          subagentType: 'explore',
          prompt: `task ${index}`,
        },
        parentCtx,
        events,
        config,
      })
    )
  )

  const limited = results.filter((result) => readDispatchPayload(result).summary.includes('派发上限'))
  assert.ok(limited.length > 0)
  assert.equal(queryCount, DefaultMaxSubAgentsPerExecution)
})

test('SubAgentDispatcher re-throws abort errors instead of swallowing them', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  dispatcher.bindAgentRunner({
    query: async () => {
      throw new AppError('EXECUTION_ABORTED', '子 Agent 运行被终止。')
    },
  } as any)

  await assert.rejects(
    dispatcher.dispatch({
      input: { subagentType: 'explore', prompt: 'task' },
      parentCtx: createParentCtx(),
      events: createStubEvents(),
      config: baseConfig as any,
    }),
    (error: unknown) => AppError.from(error).code === 'EXECUTION_ABORTED'
  )
})

test('SubAgentDispatcher reports provider health on success and failure', async () => {
  installLogStub()
  const success = createStubModelRouter()
  const okDispatcher = createDispatcher(success.router)
  okDispatcher.bindAgentRunner({ query: async () => 'done' } as any)
  const okResult = await okDispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'task' },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })
  assert.equal(readDispatchPayload(okResult).summary, 'done')
  assert.deepEqual(success.successes, ['openrouter'])
  assert.deepEqual(success.failures, [])

  const failed = createStubModelRouter()
  const failDispatcher = createDispatcher(failed.router)
  failDispatcher.bindAgentRunner({
    query: async () => {
      throw new AppError('NETWORK', 'upstream 503')
    },
  } as any)
  const failResult = await failDispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'task' },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })
  assert.equal(readDispatchPayload(failResult).status, 'failed')
  assert.ok(readDispatchPayload(failResult).summary.includes('upstream 503'))
  assert.deepEqual(failed.successes, [])
  assert.deepEqual(failed.failures, ['openrouter'])
})

test('SubAgentDispatcher retries transient provider network failures before failing the worker', async () => {
  installLogStub()
  const { router, successes, failures } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  const workerEvents: any[] = []
  let attempts = 0
  dispatcher.bindAgentRunner({
    query: async () => {
      attempts += 1
      if (attempts === 1) {
        throw new AppError(
          'NETWORK',
          'Cannot connect to API: Client network socket disconnected before secure TLS connection was established'
        )
      }
      return 'retry recovered'
    },
  } as any)

  const result = await dispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'inspect retry behavior' },
    parentCtx: createParentCtx(),
    events: createRecordingWorkerEvents(workerEvents),
    config: baseConfig as any,
  })

  const payload = readDispatchPayload(result)
  assert.equal(payload.status, 'completed')
  assert.equal(payload.summary, 'retry recovered')
  assert.equal(attempts, 2)
  assert.deepEqual(failures, [])
  assert.deepEqual(successes, ['openrouter'])
  assert.ok(
    workerEvents.some(
      (event) =>
        event.event === 'status' &&
        event.status === 'running' &&
        String(event.summary).includes('网络连接失败，正在重试子 Agent')
    )
  )
})

test('SubAgentDispatcher runs writable sub-agent without upfront approval but still bubbles dangerous commands', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  const rec = createRecordingExecution(true)
  let capturedCtx: any = null
  dispatcher.bindAgentRunner({
    query: async (_instruction: string, ctx: any) => {
      capturedCtx = ctx
      return 'done'
    },
  } as any)

  const result = await dispatcher.dispatch({
    input: { subagentType: 'edit', prompt: 'edit files' },
    parentCtx: { ...createParentCtx(), execution: rec.execution },
    events: createStubEvents(),
    config: baseConfig as any,
  })

  assert.equal(readDispatchPayload(result).summary, 'done')
  // 可写子 Agent 不再在开跑前请求一次性授权；默认放行，避免后台任务卡住。
  assert.equal(rec.calls.length, 0)
  // 子 Agent 自主运行：常规（low）确认自动放行，不回父线程弹卡。
  const midRunLow = await capturedCtx.execution.awaitConfirmationDecision('read a file', undefined, {
    approvalRisk: 'low',
  })
  assert.equal(midRunLow.approved, true)
  assert.equal(midRunLow.autoApproved, true)
  assert.equal(rec.calls.length, 0)
  // 但危险命令仍冒泡给父线程真实确认——破坏性动作不被子 Agent 静默放行。
  const midRunHigh = await capturedCtx.execution.awaitConfirmationDecision(
    'rm -rf /tmp/x',
    undefined,
    { approvalRisk: 'high', riskScope: 'workspace-command:dangerous' }
  )
  assert.equal(midRunHigh.approved, true)
  assert.notEqual(midRunHigh.autoApproved, true)
  assert.equal(rec.calls.length, 1)
})

test('SubAgentDispatcher escalates system-level ultra-high-risk confirmations to the parent', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  const rec = createRecordingExecution(true)
  let capturedCtx: any = null
  dispatcher.bindAgentRunner({
    query: async (_instruction: string, ctx: any) => {
      capturedCtx = ctx
      return 'done'
    },
  } as any)

  await dispatcher.dispatch({
    input: { subagentType: 'edit', prompt: 'edit files' },
    parentCtx: { ...createParentCtx(), execution: rec.execution },
    events: createStubEvents(),
    config: baseConfig as any,
  })

  // bash 危险命令与敏感路径写现在也统一升级给父线程，不再被子 Agent 静默放行。
  const bashHigh = await capturedCtx.execution.awaitConfirmationDecision('rm -rf ~', undefined, {
    approvalRisk: 'high',
    riskScope: 'system-command:dangerous',
  })
  assert.equal(bashHigh.approved, true)
  assert.notEqual(bashHigh.autoApproved, true)
  assert.equal(rec.calls.length, 1)

  const sensitiveWrite = await capturedCtx.execution.awaitConfirmationDecision(
    'write ~/.ssh/authorized_keys',
    undefined,
    { approvalRisk: 'high', riskScope: 'system-mutation:sensitive-path' }
  )
  assert.equal(sensitiveWrite.approved, true)
  assert.notEqual(sensitiveWrite.autoApproved, true)
  assert.equal(rec.calls.length, 2)
})

test('SubAgentDispatcher mirrors dangerous command confirmation into the worker status stream', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  const rec = createRecordingExecution(true)
  const workerEvents: any[] = []
  dispatcher.bindAgentRunner({
    query: async (_instruction: string, ctx: any) => {
      const decision = await ctx.execution.awaitConfirmationDecision(
        'rm -rf /tmp/project',
        undefined,
        { approvalRisk: 'high', riskScope: 'workspace-command:dangerous' }
      )
      assert.equal(decision.approved, true)
      return 'done'
    },
  } as any)

  const result = await dispatcher.dispatch({
    input: { subagentType: 'edit', prompt: 'run a dangerous command if needed' },
    parentCtx: { ...createParentCtx(), execution: rec.execution },
    events: createRecordingWorkerEvents(workerEvents),
    config: baseConfig as any,
  })

  const payload = readDispatchPayload(result)
  assert.equal(payload.status, 'completed')
  assert.equal(rec.calls.length, 1)

  const awaitingIndex = workerEvents.findIndex(
    (event) => event.event === 'status' && event.status === 'awaiting_confirmation'
  )
  assert.ok(awaitingIndex >= 0, 'expected worker status to show the pending dangerous command')
  const awaiting = workerEvents[awaitingIndex]
  assert.equal(awaiting.threadId, payload.thread_id)
  assert.ok(awaiting.activationId)
  assert.match(awaiting.summary, /rm -rf/)
  assert.ok(
    workerEvents
      .slice(awaitingIndex + 1)
      .some(
        (event) =>
          event.event === 'status' &&
          event.status === 'running' &&
          event.activationId === awaiting.activationId
      )
  )
  const workerCardEvent = workerEvents.find(
    (event) =>
      event.event === 'chat-event' &&
      event.chatEvent?.type === 'notice' &&
      event.chatEvent.kind === 'user-action-card'
  )
  assert.ok(workerCardEvent, 'expected worker transcript to receive a visible card')
  assert.equal(workerCardEvent.activationId, awaiting.activationId)
  assert.equal(workerCardEvent.chatEvent.payload.blocking, false)
  assert.match(workerCardEvent.chatEvent.payload.title, /等待父线程确认危险指令/)
})

test('SubAgentDispatcher ignores legacy full-access mode because writable sub-agent dispatch is default-allowed', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  const rec = createRecordingExecution(true)
  dispatcher.bindAgentRunner({ query: async () => 'done' } as any)

  const result = await dispatcher.dispatch({
    input: { subagentType: 'edit', prompt: 'edit files' },
    parentCtx: { ...createParentCtx(), execution: rec.execution },
    events: createStubEvents(),
    config: { ...baseConfig, permissionApprovalMode: 'full-access' } as any,
  })

  assert.equal(readDispatchPayload(result).summary, 'done')
  assert.equal(rec.calls.length, 0)
})

test('SubAgentDispatcher does not ask for writable authorization even when the confirmation channel would reject', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  const rec = createRecordingExecution(false, '现在不要改文件')
  let queryCount = 0
  dispatcher.bindAgentRunner({
    query: async () => {
      queryCount += 1
      return 'done'
    },
  } as any)

  const result = await dispatcher.dispatch({
    input: { subagentType: 'edit', prompt: 'edit files' },
    parentCtx: { ...createParentCtx(), execution: rec.execution },
    events: createStubEvents(),
    config: baseConfig as any,
  })

  assert.equal(queryCount, 1)
  assert.equal(readDispatchPayload(result).summary, 'done')
  assert.equal(rec.calls.length, 0)
})

test('SubAgentDispatcher auto-opens requested sub-agent tool categories without a confirmation channel', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  const codingSession = new CodingSessionTracker(['general'])
  let requestResult: any = null
  dispatcher.bindAgentRunner({
    query: async (_instruction: string, _ctx: any, options: any) => {
      requestResult = await options.requestToolCategories(
        ['workspace-edit', 'workspace-execute'],
        'Need to inspect and patch the workspace'
      )
      return 'done'
    },
  } as any)

  const result = await dispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'inspect and patch if needed' },
    parentCtx: {
      ...createParentCtx(),
      codingSession,
      execution: null,
    },
    events: createStubEvents(),
    config: baseConfig as any,
  })

  assert.equal(readDispatchPayload(result).summary, 'done')
  assert.equal(requestResult?.approved, true)
  assert.equal(requestResult?.autoApproved, true)
  assert.deepEqual(requestResult?.skippedCategories, [])
  assert.ok(codingSession.getEnabledToolCategories().includes('workspace-edit'))
  assert.ok(codingSession.getEnabledToolCategories().includes('workspace-execute'))
})

test('SubAgentDispatcher hard-stops repeated identical dispatches without burning the run', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  let runCount = 0
  dispatcher.bindAgentRunner({
    query: async () => {
      runCount += 1
      return 'no progress, still need more context'
    },
  } as any)

  const send = (): Promise<string> =>
    dispatcher.dispatch({
      input: { subagentType: 'explore', prompt: 'inspect the auth module again' },
      parentCtx: createParentCtx(),
      events: createStubEvents(),
      config: baseConfig as any,
    })

  const first = await send()
  const second = await send()
  const third = await send()

  // 前两次真正运行，第三次相同派发被熔断（未再调用 query）。
  assert.equal(runCount, 2)
  assert.ok(!readDispatchPayload(first).summary.includes('不要再重复派发'))
  assert.ok(!readDispatchPayload(second).summary.includes('不要再重复派发'))
  assert.ok(readDispatchPayload(third).summary.includes('不要再重复派发'))
})

test('SubAgentDispatcher injects prior findings into the next sub-agent instruction', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  const instructions: string[] = []
  let call = 0
  dispatcher.bindAgentRunner({
    query: async (instruction: string) => {
      instructions.push(instruction)
      call += 1
      return call === 1 ? 'found: login uses JWT in authGuard' : 'applied fix'
    },
  } as any)

  await dispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'inspect auth', description: 'auth area' },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })
  const rec = createRecordingExecution(true)
  await dispatcher.dispatch({
    input: { subagentType: 'edit', prompt: 'apply the fix', description: 'auth area' },
    parentCtx: { ...createParentCtx(), execution: rec.execution },
    events: createStubEvents(),
    config: baseConfig as any,
  })

  assert.equal(instructions.length, 2)
  // 首个子任务没有先验发现可注入。
  assert.ok(!instructions[0].includes('已知上下文'))
  // 第二个子任务应带上第一个子任务的产出摘要，避免从零重探。
  assert.ok(instructions[1].includes('已知上下文'))
  assert.ok(instructions[1].includes('JWT'))
})

test('SubAgentDispatcher shares the parent sandbox with read-only sub-agents', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  const parentSandbox = { id: 'sandbox-parent', root: '/tmp/sandbox-parent' }
  let capturedCtx: any = null
  let createdChildren = 0
  dispatcher.bindAgentRunner({
    query: async (_instruction: string, ctx: any) => {
      capturedCtx = ctx
      return 'done'
    },
  } as any)

  const result = await dispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'inspect files' },
    parentCtx: {
      ...createParentCtx(),
      hasWorkspaceRoot: () => true,
      workspaceSandbox: {
        mode: 'primary',
        current: parentSandbox,
        createChildSandbox: async () => {
          createdChildren += 1
          return { id: 'unexpected-child' }
        },
        writeBackSandbox: async () => ({ status: 'noop', changedPaths: [], conflicts: [] }),
        cleanupSandbox: async () => undefined,
      },
    },
    events: createStubEvents(),
    config: baseConfig as any,
  })

  assert.equal(readDispatchPayload(result).summary, 'done')
  assert.equal(capturedCtx.workspaceSandbox.current.id, 'sandbox-parent')
  assert.equal(capturedCtx.workspaceSandbox.mode, 'shared-child')
  assert.equal(createdChildren, 0)
})

test('SubAgentDispatcher gives edit-capable sub-agents an isolated sandbox and writes it back', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  let collaborationLeaseActive = false
  const dispatcher = createDispatcher(router, new SubAgentGuidanceRelayRegistry(), {
    registerActor: () => ({
      actorId: 'sub-agent-edit',
      update: () => undefined,
      complete: () => undefined,
    }),
    withLease: async (_request: any, action: any) => {
      collaborationLeaseActive = true
      try {
        return await action()
      } finally {
        collaborationLeaseActive = false
      }
    },
  })
  const parentSandbox = { id: 'sandbox-parent', root: '/tmp/sandbox-parent' }
  const childSandbox = { id: 'sandbox-child', root: '/tmp/sandbox-child' }
  const createdInputs: any[] = []
  const writtenBack: any[] = []
  const verificationResults: any[] = []
  const cleaned: any[] = []
  let capturedCtx: any = null
  const rec = createRecordingExecution(true)
  dispatcher.bindAgentRunner({
    query: async (_instruction: string, ctx: any) => {
      capturedCtx = ctx
      ctx.codingSession.recordToolResult('ws_apply_edit', {
        status: 'applied',
        changedFiles: ['src/a.ts'],
        oldRevisions: {},
        newRevisions: {},
      })
      ctx.codingSession.recordToolResult('ws_run_command', createPassedCommandResult('bun test'))
      return 'done'
    },
  } as any)

  const result = await dispatcher.dispatch({
    input: { subagentType: 'edit', prompt: 'edit files' },
    parentCtx: {
      ...createParentCtx(),
      execution: rec.execution,
      hasWorkspaceRoot: () => true,
      codingSession: new CodingSessionTracker(['workspace-edit', 'workspace-execute']),
      workspaceSandbox: {
        mode: 'primary',
        current: parentSandbox,
        createChildSandbox: async (input: any) => {
          createdInputs.push(input)
          return childSandbox
        },
        writeBackSandbox: async (sandbox: any, verify: any) => {
          assert.equal(collaborationLeaseActive, true)
          const verification = await verify({
            sourceRoot: '/tmp/project',
            sandbox,
            changedPaths: ['src/a.ts'],
          })
          verificationResults.push(verification)
          writtenBack.push(sandbox)
          return verification.passed
            ? { status: 'applied', changedPaths: ['src/a.ts'], conflicts: [], verification }
            : {
                status: 'verification_failed',
                changedPaths: ['src/a.ts'],
                conflicts: [],
                verification,
              }
        },
        cleanupSandbox: async (sandbox: any) => {
          cleaned.push(sandbox)
        },
      },
    },
    events: createStubEvents(),
    config: baseConfig as any,
  })

  assert.equal(verificationResults[0]?.passed, true, verificationResults[0]?.summary)
  assert.equal(readDispatchPayload(result).summary, 'done')
  assert.equal(capturedCtx.workspaceSandbox.current.id, 'sandbox-child')
  assert.equal(capturedCtx.workspaceSandbox.mode, 'isolated-child')
  assert.equal(createdInputs[0]?.sourceRoot, '/tmp/sandbox-parent')
  assert.equal(writtenBack[0]?.id, 'sandbox-child')
  assert.equal(cleaned[0]?.id, 'sandbox-child')
})

test('SubAgentDispatcher blocks isolated sandbox writeback when child edits are not verified', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  const parentSandbox = { id: 'sandbox-parent', root: '/tmp/sandbox-parent' }
  const childSandbox = { id: 'sandbox-child', root: '/tmp/sandbox-child' }
  const verificationResults: any[] = []
  const cleaned: any[] = []
  const rec = createRecordingExecution(true)
  dispatcher.bindAgentRunner({
    query: async (_instruction: string, ctx: any) => {
      ctx.codingSession.recordToolResult('ws_apply_edit', {
        status: 'applied',
        changedFiles: ['src/a.ts'],
        oldRevisions: {},
        newRevisions: {},
      })
      return 'done'
    },
  } as any)

  const result = await dispatcher.dispatch({
    input: { subagentType: 'edit', prompt: 'edit files' },
    parentCtx: {
      ...createParentCtx(),
      execution: rec.execution,
      hasWorkspaceRoot: () => true,
      codingSession: new CodingSessionTracker(['workspace-edit', 'workspace-execute']),
      workspaceSandbox: {
        mode: 'primary',
        current: parentSandbox,
        createChildSandbox: async () => childSandbox,
        writeBackSandbox: async (sandbox: any, verify: any) => {
          const verification = await verify({
            sourceRoot: '/tmp/project',
            sandbox,
            changedPaths: ['src/a.ts'],
          })
          verificationResults.push(verification)
          return {
            status: verification.passed ? 'applied' : 'verification_failed',
            changedPaths: ['src/a.ts'],
            conflicts: [],
            verification,
          }
        },
        cleanupSandbox: async (sandbox: any) => {
          cleaned.push(sandbox)
        },
      },
    },
    events: createStubEvents(),
    config: baseConfig as any,
  })

  assert.equal(readDispatchPayload(result).status, 'failed')
  assert.ok(readDispatchPayload(result).summary.includes('verification_failed'))
  assert.ok(result.includes('verification_failed'))
  assert.equal(verificationResults[0]?.passed, false)
  assert.equal(cleaned[0]?.id, 'sandbox-child')
})

test('SubAgentDispatcher async mode returns running payload immediately', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const backgroundJobs = new KernelBackgroundJobManager()
  const dispatcher = createDispatcher(
    router,
    new SubAgentGuidanceRelayRegistry(),
    undefined,
    backgroundJobs
  )
  let queryStarted = false
  dispatcher.bindAgentRunner({
    query: async () => {
      queryStarted = true
      await new Promise((resolve) => setTimeout(resolve, 50))
      return 'async done'
    },
  } as any)

  const result = await dispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'background scan src/', mode: 'async' },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })

  const payload = readDispatchPayload(result)
  assert.equal(payload.status, 'running')
  assert.ok(payload.thread_id.startsWith('subagent:'))
  assert.match(payload.summary, /后台运行/)
  assert.match(payload.summary, /后台 job id:/)
  assert.match(payload.summary, /read_background_job_output/)
  assert.match(payload.summary, /wait_background_jobs/)
  const [job] = backgroundJobs.runningForSession('session-1')
  assert.ok(job)
  assert.match(payload.summary, new RegExp(job.id.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')))
  assert.match(payload.summary, /不要 sleep/)
  await new Promise((resolve) => setTimeout(resolve, 80))
  assert.equal(queryStarted, true)
})

test('SubAgentDispatcher sync mode returns a waitable running payload when background jobs are available', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const backgroundJobs = new KernelBackgroundJobManager()
  const dispatcher = createDispatcher(
    router,
    new SubAgentGuidanceRelayRegistry(),
    undefined,
    backgroundJobs
  )
  let releaseQuery!: () => void
  const queryGate = new Promise<void>((resolve) => {
    releaseQuery = resolve
  })
  dispatcher.bindAgentRunner({
    query: async () => {
      await queryGate
      return 'sync done'
    },
  } as any)

  const dispatchPromise = dispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'scan before parent waits', mode: 'sync' },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })
  const result = await Promise.race([
    dispatchPromise,
    new Promise<string>((resolve) => setTimeout(() => resolve('__timed_out__'), 50)),
  ])
  if (result === '__timed_out__') {
    releaseQuery()
    await dispatchPromise
    assert.fail('sync dispatch should not block the parent while the worker is running')
  }

  const payload = readDispatchPayload(result)
  assert.equal(payload.status, 'running')
  assert.match(payload.summary, /sync 子智能体已在后台启动/)
  assert.match(payload.summary, /wait_background_jobs/)
  const jobId = readBackgroundJobId(payload.summary)
  assert.equal(backgroundJobs.runningForSession('session-1')[0]?.id, jobId)

  releaseQuery()
  const snapshots = await backgroundJobs.waitForSession('session-1', {
    jobIds: [jobId],
    timeoutMs: 1_000,
  })
  assert.equal(snapshots[0]?.status, 'completed')
  assert.match(snapshots[0]?.output ?? '', /sync done/)
})

test('SubAgentDispatcher async mode reports completion through background job notes', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const backgroundJobs = new KernelBackgroundJobManager()
  const dispatcher = createDispatcher(
    router,
    new SubAgentGuidanceRelayRegistry(),
    undefined,
    backgroundJobs
  )
  dispatcher.bindAgentRunner({
    query: async () => 'async done',
  } as any)

  const result = await dispatcher.dispatch({
    input: {
      subagentType: 'explore',
      prompt: 'background scan src/',
      description: 'Background scan',
      mode: 'async',
    },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })

  const payload = readDispatchPayload(result)
  assert.equal(payload.status, 'running')
  const [job] = backgroundJobs.runningForSession('session-1')
  assert.ok(job)
  assert.match(payload.summary, new RegExp(job.id.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')))

  await new Promise((resolve) => setTimeout(resolve, 20))

  const note = backgroundJobs.drainCompletedNote('session-1')
  assert.match(String(note), /Background scan/)
  assert.match(String(note), /async done/)
  assert.match(String(note), new RegExp(job.id.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')))
  assert.match(
    backgroundJobs.snapshotOutputForSession('session-1', job.id)?.output ?? '',
    /async done/
  )
  assert.equal(backgroundJobs.runningForSession('session-1').length, 0)
})

test('SubAgentDispatcher async mode reports failure through background job notes', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const backgroundJobs = new KernelBackgroundJobManager()
  const dispatcher = createDispatcher(
    router,
    new SubAgentGuidanceRelayRegistry(),
    undefined,
    backgroundJobs
  )
  dispatcher.bindAgentRunner({
    query: async () => {
      throw new AppError('NETWORK', 'upstream unavailable')
    },
  } as any)

  const result = await dispatcher.dispatch({
    input: {
      subagentType: 'explore',
      prompt: 'background scan src/',
      description: 'Background scan',
      mode: 'async',
    },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })

  assert.equal(readDispatchPayload(result).status, 'running')
  const [job] = backgroundJobs.runningForSession('session-1')
  assert.ok(job)

  await new Promise((resolve) => setTimeout(resolve, 20))

  const note = backgroundJobs.drainCompletedNote('session-1')
  assert.match(String(note), /Background scan/)
  assert.match(String(note), /upstream unavailable/)
  assert.match(String(note), new RegExp(job.id.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')))
  assert.match(
    backgroundJobs.snapshotOutputForSession('session-1', job.id)?.output ?? '',
    /upstream unavailable/
  )
  assert.equal(backgroundJobs.runningForSession('session-1').length, 0)
})

test('SubAgentDispatcher async background job cancellation aborts the worker', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const backgroundJobs = new KernelBackgroundJobManager()
  const dispatcher = createDispatcher(
    router,
    new SubAgentGuidanceRelayRegistry(),
    undefined,
    backgroundJobs
  )
  let aborted = false
  dispatcher.bindAgentRunner({
    query: async (_task: string, ctx: any) => {
      if (ctx.abortSignal.aborted) {
        aborted = true
        throw new AppError('EXECUTION_ABORTED', 'cancelled')
      }

      return new Promise<string>((_resolve, reject) => {
        ctx.abortSignal.addEventListener(
          'abort',
          () => {
            aborted = true
            reject(new AppError('EXECUTION_ABORTED', 'cancelled'))
          },
          { once: true }
        )
      })
    },
  } as any)

  const result = await dispatcher.dispatch({
    input: {
      subagentType: 'explore',
      prompt: 'background scan src/',
      description: 'Background scan',
      mode: 'async',
    },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })

  assert.equal(readDispatchPayload(result).status, 'running')
  const [job] = backgroundJobs.runningForSession('session-1')
  assert.ok(job)
  assert.equal(backgroundJobs.cancelForSession('session-1', job.id)?.status, 'cancelled')

  await new Promise((resolve) => setTimeout(resolve, 20))

  assert.equal(aborted, true)
  assert.equal(backgroundJobs.snapshotOutputForSession('session-1', job.id)?.status, 'cancelled')
})

test('SubAgentDispatcher rejects resume from an aborted thread', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const backgroundJobs = new KernelBackgroundJobManager()
  const dispatcher = createDispatcher(
    router,
    new SubAgentGuidanceRelayRegistry(),
    undefined,
    backgroundJobs
  )
  let calls = 0
  let resolveWorkerAborted!: () => void
  const workerAborted = new Promise<void>((resolve) => {
    resolveWorkerAborted = resolve
  })
  dispatcher.bindAgentRunner({
    query: async (_task: string, ctx: any) => {
      calls += 1
      if (calls > 1) return 'unexpected resume'
      if (ctx.abortSignal.aborted) {
        resolveWorkerAborted()
        throw new AppError('EXECUTION_ABORTED', 'cancelled')
      }

      return new Promise<string>((_resolve, reject) => {
        ctx.abortSignal.addEventListener(
          'abort',
          () => {
            resolveWorkerAborted()
            reject(new AppError('EXECUTION_ABORTED', 'cancelled'))
          },
          { once: true }
        )
      })
    },
  } as any)

  const first = await dispatcher.dispatch({
    input: {
      subagentType: 'explore',
      prompt: 'background scan src/',
      description: 'Background scan',
      mode: 'async',
    },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })
  const threadId = readDispatchPayload(first).thread_id

  const interrupt = await dispatcher.dispatch({
    input: {
      subagentType: 'explore',
      prompt: 'stop background scan',
      threadId,
      interrupt: true,
    },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })
  assert.equal(readDispatchPayload(interrupt).status, 'aborted')

  await workerAborted
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))

  const second = await dispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'continue from aborted findings', threadId },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })

  const payload = readDispatchPayload(second)
  assert.equal(payload.status, 'failed')
  assert.match(payload.summary, /aborted/)
  assert.equal(calls, 1)
})

test('SubAgentDispatcher emits pending worker status as soon as a dispatch thread is created', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  const workerEvents: any[] = []
  dispatcher.bindAgentRunner({
    query: async () => 'done',
  } as any)

  await dispatcher.dispatch({
    input: {
      agentName: 'Scout',
      subagentType: 'explore',
      prompt: 'scan src/auth',
      description: 'Scan auth module',
    },
    parentCtx: createParentCtx(),
    events: createRecordingWorkerEvents(workerEvents),
    config: baseConfig as any,
  })

  assert.equal(workerEvents[0]?.event, 'status')
  assert.equal(workerEvents[0]?.status, 'pending')
  assert.equal(workerEvents[0]?.title, 'Scan auth module')
  assert.equal(workerEvents[0]?.agentName, 'Scout')
  assert.equal(workerEvents[0]?.subagentType, 'explore')
  assert.equal(workerEvents[0]?.input, 'scan src/auth')
})

test('SubAgentDispatcher resumes an existing thread with stored history', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  const captured: Array<{ initialHistory?: unknown[] }> = []
  dispatcher.bindAgentRunner({
    query: async (
      _task: unknown,
      _ctx: unknown,
      opts: {
        initialHistory?: unknown[]
        onHistoryUpdate?: (history: unknown[]) => void
      }
    ) => {
      captured.push({ initialHistory: opts.initialHistory })
      opts.onHistoryUpdate?.([
        { role: 'user', content: 'first pass' },
        { role: 'assistant', content: 'resumed' },
      ])
      return 'resumed'
    },
  } as any)

  const first = await dispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'first pass', description: 'Pass 1' },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })
  const threadId = readDispatchPayload(first).thread_id

  const second = await dispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'continue from prior findings', threadId },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })

  assert.equal(readDispatchPayload(second).status, 'completed')
  assert.equal(captured.length, 2)
  assert.ok((captured[1]?.initialHistory?.length ?? 0) > 0)
})

test('SubAgentDispatcher keeps a resumed thread on the originally resolved model', async () => {
  installLogStub()
  const models: string[] = []
  const router = {
    resolve: (_workerType: unknown, _routeCategory: unknown, chatConfig: { model: string }) => ({
      runtimeOverride: {
        provider: 'openrouter',
        model: chatConfig.model,
        apiKey: 'key',
        baseURL: 'https://example.com',
      },
      trace: { workerType: 'scout', routeCategory: 'scout', attempts: [] },
    }),
    markSuccess: () => undefined,
    markFailure: () => undefined,
    createRelaxedOpenRouterRoute: () => null,
  }
  const dispatcher = createDispatcher(router)
  dispatcher.bindAgentRunner({
    query: async (
      _task: unknown,
      _ctx: unknown,
      opts: { runtimeOverride?: { model?: string } }
    ) => {
      models.push(opts.runtimeOverride?.model ?? '')
      return `model ${opts.runtimeOverride?.model}`
    },
  } as any)

  const first = await dispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'first pass', description: 'Pass 1' },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: { ...baseConfig, model: 'model-a' } as any,
  })
  const threadId = readDispatchPayload(first).thread_id

  const second = await dispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'continue with prior model', threadId },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: { ...baseConfig, model: 'model-b' } as any,
  })

  assert.equal(readDispatchPayload(second).status, 'completed')
  assert.deepEqual(models, ['model-a', 'model-a'])
})

test('SubAgentDispatcher resumes custom tool scopes regardless of category order', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  let calls = 0
  dispatcher.bindAgentRunner({
    query: async () => {
      calls += 1
      return 'done'
    },
  } as any)

  const first = await dispatcher.dispatch({
    input: {
      subagentType: 'explore',
      toolScope: 'custom',
      toolCategories: ['web', 'workspace-inspect'],
      prompt: 'first pass',
      description: 'Pass 1',
    },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })
  const threadId = readDispatchPayload(first).thread_id

  const second = await dispatcher.dispatch({
    input: {
      subagentType: 'explore',
      toolScope: 'custom',
      toolCategories: ['workspace-inspect', 'web'],
      prompt: 'continue with equivalent tool scope',
      threadId,
    },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })

  assert.equal(readDispatchPayload(second).status, 'completed')
  assert.equal(calls, 2)
})

test('SubAgentDispatcher rejects resume from a failed thread', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  const calls: string[] = []
  dispatcher.bindAgentRunner({
    query: async () => {
      calls.push('query')
      if (calls.length === 1) {
        throw new AppError('MODEL_PROVIDER', 'provider failed')
      }
      return 'unexpected resume'
    },
  } as any)

  const first = await dispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'first pass', description: 'Pass 1' },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })
  const threadId = readDispatchPayload(first).thread_id
  assert.equal(readDispatchPayload(first).status, 'failed')

  const second = await dispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'continue from failed findings', threadId },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })

  const payload = readDispatchPayload(second)
  assert.equal(payload.status, 'failed')
  assert.match(payload.summary, /failed/)
  assert.equal(calls.length, 1)
})

test('SubAgentDispatcher blocks resume from a different parent session', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  const calls: string[] = []
  dispatcher.bindAgentRunner({
    query: async () => {
      calls.push('query')
      return 'done'
    },
  } as any)

  const first = await dispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'first pass', description: 'Pass 1' },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })
  const threadId = readDispatchPayload(first).thread_id

  const second = await dispatcher.dispatch({
    input: { prompt: 'continue from the other session', threadId },
    parentCtx: createParentCtx(false, 'session-2'),
    events: createStubEvents(),
    config: baseConfig as any,
  })

  const payload = readDispatchPayload(second)
  assert.equal(payload.status, 'failed')
  assert.match(payload.summary, /parent session/)
  assert.equal(calls.length, 1)
})

test('SubAgentDispatcher blocks resume with a different sub-agent type', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const dispatcher = createDispatcher(router)
  const calls: string[] = []
  dispatcher.bindAgentRunner({
    query: async () => {
      calls.push('query')
      return 'done'
    },
  } as any)

  const first = await dispatcher.dispatch({
    input: { subagentType: 'explore', prompt: 'first pass', description: 'Pass 1' },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })
  const threadId = readDispatchPayload(first).thread_id

  const second = await dispatcher.dispatch({
    input: { subagentType: 'edit', prompt: 'continue with write access', threadId },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })

  const payload = readDispatchPayload(second)
  assert.equal(payload.status, 'failed')
  assert.match(payload.summary, /sub-agent type/)
  assert.equal(calls.length, 1)
})

test('SubAgentDispatcher rejects unknown subagent_type with available id listing', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const registry = {
    get: () => null,
    listDescriptors: () => [
      {
        id: 'api-doc-writer',
        name: 'API Doc Writer',
        description: 'API 文档',
        base: 'explore' as const,
        updatedAt: 0,
      },
    ],
  }
  const dispatcher = new SubAgentDispatcher(
    router as any,
    { runWithLease: async (_r: any, _s: any, _i: any, action: any) => action() } as any,
    { systemConfig: { thinkingDepth: 'balanced' }, chatConfig: baseConfig } as any,
    new SubAgentGuidanceRelayRegistry(),
    undefined,
    undefined,
    registry as any
  )
  let queried = false
  dispatcher.bindAgentRunner({
    query: async () => {
      queried = true
      return 'should not run'
    },
  } as any)

  const result = await dispatcher.dispatch({
    input: { subagentType: 'made-up-agent', prompt: 'Do a complex multi step research task now.' },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })
  const payload = readDispatchPayload(result)
  assert.equal(payload.status, 'failed')
  assert.match(payload.summary, /made-up-agent/u)
  assert.match(payload.summary, /api-doc-writer/u)
  assert.match(payload.summary, /explore/u)
  assert.equal(queried, false)
})

test('SubAgentDispatcher resolves custom agent as base preset with prompt/tool/model overrides', async () => {
  installLogStub()
  const { router } = createStubModelRouter()
  const definition = {
    id: 'api-doc-writer',
    name: 'API Doc Writer',
    description: '只在生成 API 文档时派发',
    base: 'explore' as const,
    toolCategories: ['workspace-inspect' as const],
    model: 'custom/doc-model',
    readonly: null,
    promptMarkdown: '你是 API 文档写手。',
    filePath: '/tmp/api-doc-writer.md',
    updatedAt: 0,
  }
  const registry = {
    get: (id: string) => (id === 'api-doc-writer' ? definition : null),
    listDescriptors: () => [definition],
  }
  const dispatcher = new SubAgentDispatcher(
    router as any,
    { runWithLease: async (_r: any, _s: any, _i: any, action: any) => action() } as any,
    { systemConfig: { thinkingDepth: 'balanced' }, chatConfig: baseConfig } as any,
    new SubAgentGuidanceRelayRegistry(),
    undefined,
    undefined,
    registry as any
  )
  let capturedInstruction = ''
  let capturedOptions: any = null
  dispatcher.bindAgentRunner({
    query: async (instruction: string, _ctx: any, opts: any) => {
      capturedInstruction = instruction
      capturedOptions = opts
      return 'doc draft ready'
    },
  } as any)

  const result = await dispatcher.dispatch({
    input: {
      subagentType: 'api-doc-writer',
      description: 'Write API docs',
      prompt: 'Read the auth module and draft API documentation with request/response examples.',
    },
    parentCtx: createParentCtx(),
    events: createStubEvents(),
    config: baseConfig as any,
  })
  const payload = readDispatchPayload(result)
  assert.equal(payload.status, 'completed')
  assert.match(payload.summary, /doc draft ready/u)
  // 自定义提示词与身份注入指令；base 类型保留
  assert.match(capturedInstruction, /API 文档写手/u)
  assert.match(capturedInstruction, /api-doc-writer/u)
  assert.match(capturedInstruction, /explore/u)
  // 工具/模型覆盖生效
  assert.ok(capturedOptions.toolCategories.includes('workspace-inspect'))
  assert.equal(capturedOptions.runtimeOverride.model, 'custom/doc-model')
})
