/**
 * @test-meta
 * title: AgentRunner workspace sandbox
 * summary: 主进程 · Agent：验证主 Agent 执行会进入 workspace sandbox 并自动写回。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { formatSubAgentToolResult } from '@velaros/agent-runtime'

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  }),
})

const { AgentRunner } = await import('../../../main/agent/AgentRunner')
const { WorkspaceRootService } = await import('../../../main/workspace/domain/Roots')

function createSandbox(id: string, sourceRoot: string, root: string): any {
  return {
    id,
    branchKey: id,
    root,
    sourceRoot,
    sessionId: 'session-1',
    ownerExecutionId: 'execution-1',
    ownerAgentId: null,
    ownerTaskId: null,
    parentSandboxId: null,
    baseCommit: 'base',
    baseFingerprint: {
      sourceRoot,
      sourceHead: 'head',
      baseCommit: 'base',
      pathHashes: {},
      capturedAt: Date.now(),
    },
    createdAt: Date.now(),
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

test('AgentRunner routes mutation-capable primary execution through a workspace sandbox and writes it back', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-agent-sandbox-'))
  try {
    const projectRoot = join(rootDir, 'project')
    const sandboxRoot = join(rootDir, 'project-sandbox')
    const workspaceRootService = new WorkspaceRootService()
    workspaceRootService.addRoot('session-1', projectRoot)

    const createdSandbox = createSandbox('sandbox-primary', projectRoot, sandboxRoot)
    const created: any[] = []
    const writtenBack: any[] = []
    const writeBackVerifications: any[] = []
    const cleaned: any[] = []
    let loopRoot: Nullable<string> = null
    let loopSandboxId: Nullable<string> = null

    const runner = new AgentRunner(
      {
        runtimeHelper: {},
        contextHelper: {
          buildToolContext: (args: any) => ({
            abortSignal: args.abortController.signal,
            sessionId: args.config.sessionId,
            codingSession: args.codingSession,
            workspaceSandbox: args.workspaceSandbox,
            hasWorkspaceRoot: () => true,
            isBrowserModeActive: () => false,
            workspace: {
              getRootPath: () =>
                args.workspaceRootService.getExecutionRootPath(args.config.sessionId),
            },
            listTools: () => [],
            listToolCategories: () => [],
            getEnabledToolCategories: () => [],
            getCurrentVisibleToolNames: () => [],
            setCurrentVisibleToolNames: () => undefined,
            getCurrentVisibleToolSurfaceProfile: () => null,
            setCurrentVisibleToolSurfaceProfiles: () => undefined,
            query: async () => '',
          }),
        },
        codingContextCoordinator: {
          collectSignals: async () => null,
        },
        primaryAgentStreamLoop: {
          execute: async ({ toolContext }: any) => {
            loopRoot = toolContext.workspace.getRootPath()
            loopSandboxId = toolContext.workspaceSandbox?.current?.id ?? null
            toolContext.codingSession.recordToolResult('ws_apply_edit', {
              status: 'applied',
              changedFiles: ['src/a.ts'],
              oldRevisions: {},
              newRevisions: {},
            })
            toolContext.codingSession.recordToolResult(
              'ws_run_command',
              createPassedCommandResult('bun test')
            )
            return { status: 'completed' }
          },
          clearSession: () => undefined,
        },
        queryLoop: { execute: async () => '' },
        primaryAgentProfile: {
          resolve: () => ({
            id: 'solo-agent',
            label: 'Solo',
            description: '',
            nextAllowedRoles: [],
            allowedTools: [],
            enabledToolCategories: [],
          }),
        },
        subAgentDispatcher: {
          dispatch: async () => '',
          clearExecution: () => undefined,
        },
      } as any,
      {
        memoryDomainService: {},
        knowledgeDomainService: {},
        devWorkbenchDomainService: {},
        systemDomainService: {},
        workspaceRootService,
        workspaceDomainService: {},
        workspaceKernelRegistry: {},
        workspaceSandboxService: {
          createSandbox: async (input: any) => {
            created.push(input)
            return createdSandbox
          },
          cleanupSandbox: async (sandbox: any) => {
            cleaned.push(sandbox)
          },
        },
        workspaceWritebackCoordinator: {
          writeBack: async (input: any) => {
            const verification = await input.verify?.({
              sourceRoot: input.sandbox.sourceRoot,
              sandbox: input.sandbox,
              changedPaths: ['src/a.ts'],
            })
            writeBackVerifications.push(verification)
            const sandbox = input.sandbox
            writtenBack.push(sandbox)
            return verification?.passed
              ? { status: 'applied', changedPaths: ['src/a.ts'], conflicts: [], verification }
              : {
                  status: 'verification_failed',
                  changedPaths: ['src/a.ts'],
                  conflicts: [],
                  verification,
                }
          },
        },
      } as any,
      {
        browserRuntime: {},
        configService: {
          systemConfig: {
            thinkingDepth: 'balanced',
            disabledToolNames: [],
          },
          chatConfig: {},
        },
        toolRegistry: { names: [] },
        chatStateStore: {
          loadSessionContextSnapshot: async () => ({
            contextView: null,
            evidenceLedger: [],
          }),
        },
      } as any
    )

    const messages: ModelMessage[] = [
      { role: 'user', content: '请修改这个项目里的文件' },
    ]
    await runner.streamSoloWorker(messages, {
      sessionId: 'session-1',
      windowId: 1,
      workspaceSandboxEnabled: true,
      execution: { executionId: 'execution-1' } as any,
    } as any, {
      emitState: () => undefined,
      emitRuntime: () => undefined,
    } as any)

    assert.equal(loopRoot, sandboxRoot)
    assert.equal(loopSandboxId, 'sandbox-primary')
    assert.equal(created[0]?.sourceRoot, projectRoot)
    assert.equal(writtenBack[0]?.id, 'sandbox-primary')
    assert.equal(writeBackVerifications[0]?.passed, true)
    assert.equal(cleaned[0]?.id, 'sandbox-primary')
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('AgentRunner routes crew write delegates through a target lane sandbox and writes it back', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-agent-crew-write-sandbox-'))
  try {
    const sourceRoot = join(rootDir, 'source-project')
    const targetRoot = join(rootDir, 'target-project')
    const sourceSandboxRoot = join(rootDir, 'source-project-sandbox')
    const targetLaneSandboxRoot = join(rootDir, 'target-lane-sandbox')
    const workspaceRootService = new WorkspaceRootService()
    workspaceRootService.addRoot('session-1', sourceRoot)
    workspaceRootService.addRoot('session-1', targetRoot)
    workspaceRootService.setActiveRoot('session-1', sourceRoot)

    const primarySandbox = createSandbox('sandbox-primary', sourceRoot, sourceSandboxRoot)
    const targetLaneSandbox = createSandbox(
      'sandbox-crew-target-lane',
      targetRoot,
      targetLaneSandboxRoot
    )
    const created: any[] = []
    const writtenBack: any[] = []
    const cleaned: any[] = []
    const dispatches: any[] = []
    let crewResult: any = null

    const runner = new AgentRunner(
      {
        runtimeHelper: {},
        contextHelper: {
          buildToolContext: (args: any) => ({
            abortSignal: args.abortController.signal,
            sessionId: args.config.sessionId,
            codingSession: args.codingSession,
            workspaceSandbox: args.workspaceSandbox,
            workspaceCrew: args.workspaceCrew,
            hasWorkspaceRoot: () => true,
            isBrowserModeActive: () => false,
            workspace: {
              getRootPath: () =>
                args.workspaceRootService.getExecutionRootPath(args.config.sessionId),
            },
            listTools: () => [],
            listToolCategories: () => [],
            getEnabledToolCategories: () => args.roleState.getEnabledToolCategories(),
            getCurrentVisibleToolNames: () => [],
            setCurrentVisibleToolNames: () => undefined,
            getCurrentVisibleToolSurfaceProfile: () => null,
            setCurrentVisibleToolSurfaceProfiles: () => undefined,
            query: async () => '',
          }),
        },
        codingContextCoordinator: {
          collectSignals: async () => null,
        },
        primaryAgentStreamLoop: {
          execute: async ({ toolContext }: any) => {
            const target = toolContext.workspaceCrew
              .listInstances()
              .find((instance: any) => instance.root === targetRoot)
            assert.ok(target, 'expected target crew instance')
            crewResult = await toolContext.workspaceCrew.delegate({
              targetInstanceId: target.instanceId,
              verb: 'delegate',
              prompt: 'Apply a small package.json edit in the target workspace.',
              readonly: false,
              deadlineMs: 5_000,
              idempotencyKey: 'crew-write-1',
              contextRefs: [],
            })
            return { status: 'completed' }
          },
          clearSession: () => undefined,
        },
        queryLoop: { execute: async () => '' },
        primaryAgentProfile: {
          resolve: () => ({
            id: 'solo-agent',
            label: 'Solo',
            description: '',
            nextAllowedRoles: [],
            allowedTools: [],
            enabledToolCategories: [],
          }),
        },
        subAgentDispatcher: {
          dispatch: async (request: any) => {
            dispatches.push(request)
            request.parentCtx.codingSession.recordToolResult('ws_apply_edit', {
              status: 'applied',
              changedFiles: ['package.json'],
              oldRevisions: {},
              newRevisions: {},
            })
            request.parentCtx.codingSession.recordToolResult(
              'ws_run_command',
              createPassedCommandResult('bun test')
            )
            return formatSubAgentToolResult({
              thread_id: 'crew-write-thread',
              status: 'completed',
              summary: 'target write applied',
            })
          },
          clearExecution: () => undefined,
        },
      } as any,
      {
        memoryDomainService: {},
        knowledgeDomainService: {},
        devWorkbenchDomainService: {},
        systemDomainService: {},
        workspaceRootService,
        workspaceDomainService: {},
        workspaceKernelRegistry: {},
        workspaceSandboxService: {
          createSandbox: async (input: any) => {
            created.push(input)
            return input.sourceRoot === targetRoot ? targetLaneSandbox : primarySandbox
          },
          cleanupSandbox: async (sandbox: any) => {
            cleaned.push(sandbox)
          },
        },
        workspaceWritebackCoordinator: {
          writeBack: async (input: any) => {
            const changedPaths =
              input.sandbox.id === 'sandbox-crew-target-lane' ? ['package.json'] : []
            if (changedPaths.isEmpty) {
              writtenBack.push({ sandbox: input.sandbox, verification: null })
              return {
                status: 'noop',
                changedPaths,
                conflicts: [],
              }
            }
            const verification = await input.verify?.({
              sourceRoot: input.sandbox.sourceRoot,
              sandbox: input.sandbox,
              changedPaths,
            })
            writtenBack.push({ sandbox: input.sandbox, verification })
            if (verification?.passed === false)
              return {
                status: 'verification_failed',
                changedPaths,
                conflicts: [],
                verification,
              }
            return {
              status: changedPaths.isEmpty ? 'noop' : 'applied',
              changedPaths,
              conflicts: [],
              verification,
            }
          },
        },
      } as any,
      {
        browserRuntime: {},
        configService: {
          systemConfig: {
            thinkingDepth: 'balanced',
            disabledToolNames: [],
          },
          chatConfig: {},
        },
        toolRegistry: { names: [] },
        chatStateStore: {
          loadSessionContextSnapshot: async () => ({
            contextView: null,
            evidenceLedger: [],
          }),
        },
      } as any
    )

    await runner.streamSoloWorker([
      { role: 'user', content: '请让另一个项目改 package.json' },
    ], {
      sessionId: 'session-1',
      windowId: 1,
      workspaceSandboxEnabled: true,
      execution: { executionId: 'execution-1' } as any,
    } as any, {
      emitState: () => undefined,
      emitRuntime: () => undefined,
    } as any)

    assert.equal(crewResult?.status, 'completed')
    assert.equal(crewResult?.summary, 'target write applied')
    assert.deepEqual(crewResult?.artifacts, [
      {
        artifactId: 'crew-write-thread',
        kind: 'worker-thread',
        label: 'Crew delegate worker thread',
        ref: 'worker-thread:session-1:crew-write-thread',
      },
    ])
    assert.equal(dispatches[0]?.input?.subagentType, 'edit')
    assert.equal(dispatches[0]?.input?.readonly, false)
    assert.deepEqual(dispatches[0]?.input?.toolCategories, [
      'workspace-inspect',
      'workspace-edit',
      'workspace-execute',
    ])
    assert.equal(dispatches[0]?.parentCtx?.workspaceSandbox?.mode, 'primary')
    assert.equal(
      dispatches[0]?.parentCtx?.workspaceSandbox?.current?.id,
      'sandbox-crew-target-lane'
    )
    assert.deepEqual(dispatches[0]?.parentCtx?.getEnabledToolCategories(), [
      'general',
      'workspace-inspect',
      'workspace-edit',
      'workspace-execute',
    ])
    assert.equal(created.some((input) => input.sourceRoot === targetRoot), true)
    assert.equal(writtenBack.some((entry) => entry.sandbox.id === 'sandbox-crew-target-lane'), true)
    assert.equal(cleaned.some((sandbox) => sandbox.id === 'sandbox-crew-target-lane'), true)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('AgentRunner registers browser crew instances and injects a browser lease gate for browser delegates', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-agent-crew-browser-'))
  try {
    const sourceRoot = join(rootDir, 'source-project')
    const targetRoot = join(rootDir, 'target-project')
    const workspaceRootService = new WorkspaceRootService()
    workspaceRootService.addRoot('session-1', sourceRoot)
    workspaceRootService.addRoot('session-1', targetRoot)
    workspaceRootService.setActiveRoot('session-1', sourceRoot)
    const browserContext = workspaceRootService.enterBrowserSiteContext(
      'session-1',
      'https://example.com/'
    )

    const dispatches: any[] = []
    const browserActions: string[] = []
    const backgroundLaunches: any[] = []
    let crewResult: any = null

    const runner = new AgentRunner(
      {
        runtimeHelper: {},
        contextHelper: {
          buildToolContext: (args: any) => ({
            abortSignal: args.abortController.signal,
            sessionId: args.config.sessionId,
            codingSession: args.codingSession,
            workspaceCrew: args.workspaceCrew,
            hasWorkspaceRoot: () => true,
            isBrowserModeActive: () =>
              args.workspaceRootService.isBrowserModeActive(args.config.sessionId),
            browser: {
              inspectPage: async () => {
                assert.ok(args.workspaceCrewBrowserLease, 'expected crew browser lease gate')
                return args.workspaceCrewBrowserLease.runPageAction({
                  browserSessionId: args.config.browserSessionId ?? args.config.sessionId,
                  browserContext: args.workspaceRootService.getBrowserSiteContext(
                    args.config.sessionId
                  ),
                  abortSignal: args.abortController.signal,
                  action: async () => {
                    browserActions.push(`inspect:${args.config.sessionId}`)
                    return {
                      url: browserContext.url,
                      title: 'Example',
                    }
                  },
                })
              },
            },
            workspace: {
              getRootPath: () =>
                args.workspaceRootService.getExecutionRootPath(args.config.sessionId),
            },
            listTools: () => [],
            listToolCategories: () => [],
            getEnabledToolCategories: () => args.roleState.getEnabledToolCategories(),
            getCurrentVisibleToolNames: () => [],
            setCurrentVisibleToolNames: () => undefined,
            getCurrentVisibleToolSurfaceProfile: () => null,
            setCurrentVisibleToolSurfaceProfiles: () => undefined,
            query: async () => '',
          }),
        },
        codingContextCoordinator: {
          collectSignals: async () => null,
        },
        primaryAgentStreamLoop: {
          execute: async ({ toolContext }: any) => {
            const browserInstance = toolContext.workspaceCrew
              .listInstances()
              .find((instance: any) => instance.spaceKind === 'browser')
            assert.ok(browserInstance, 'expected browser crew instance')
            assert.equal(browserInstance.root, browserContext.workspaceRoot)
            crewResult = await toolContext.workspaceCrew.delegate({
              targetInstanceId: browserInstance.instanceId,
              verb: 'delegate',
              prompt: 'Inspect the active browser page.',
              readonly: true,
              deadlineMs: 5_000,
              idempotencyKey: 'crew-browser-1',
              contextRefs: [],
            })
            return { status: 'completed' }
          },
          clearSession: () => undefined,
        },
        queryLoop: { execute: async () => '' },
        primaryAgentProfile: {
          resolve: () => ({
            id: 'solo-agent',
            label: 'Solo',
            description: '',
            nextAllowedRoles: [],
            allowedTools: [],
            enabledToolCategories: [],
          }),
        },
        subAgentDispatcher: {
          dispatch: async (request: any) => {
            dispatches.push(request)
            const inspection = await request.parentCtx.browser.inspectPage()
            return formatSubAgentToolResult({
              thread_id: 'crew-browser-thread',
              status: 'completed',
              summary: `browser inspected ${inspection.title}`,
            })
          },
          clearExecution: () => undefined,
        },
      } as any,
      {
        memoryDomainService: {},
        knowledgeDomainService: {},
        devWorkbenchDomainService: {},
        systemDomainService: {},
        workspaceRootService,
        workspaceDomainService: {},
        workspaceKernelRegistry: {},
        workspaceSandboxService: {
          createSandbox: async () => {
            throw new Error('browser readonly delegate should not create a workspace sandbox')
          },
          cleanupSandbox: async () => undefined,
        },
        workspaceWritebackCoordinator: {
          writeBack: async () => ({
            status: 'noop',
            changedPaths: [],
            conflicts: [],
          }),
        },
      } as any,
      {
        browserRuntime: {
          launchBackgroundBrowserPage: async (...args: any[]) => {
            backgroundLaunches.push(args)
            return { visible: true, url: browserContext.url }
          },
          waitForUserActivityIdle: async () => {
            browserActions.push('raw-idle')
            return { waited: false, waitedMs: 0 }
          },
          withModelAction: async (_sessionId: string, action: () => Promise<unknown>) => {
            browserActions.push('model-action')
            return action()
          },
        },
        configService: {
          systemConfig: {
            thinkingDepth: 'balanced',
            disabledToolNames: [],
          },
          chatConfig: {},
        },
        toolRegistry: { names: [] },
        chatStateStore: {
          loadSessionContextSnapshot: async () => ({
            contextView: null,
            evidenceLedger: [],
          }),
        },
      } as any
    )

    await runner.streamSoloWorker([
      { role: 'user', content: '请让浏览器工作区检查当前页面' },
    ], {
      sessionId: 'session-1',
      windowId: 1,
      browserControlMode: 'screen-first',
      workspaceSandboxEnabled: false,
      execution: { executionId: 'execution-1' } as any,
    } as any, {
      emitState: () => undefined,
      emitRuntime: () => undefined,
    } as any)

    assert.equal(crewResult?.status, 'completed')
    assert.equal(crewResult?.summary, 'browser inspected Example')
    assert.equal(dispatches[0]?.input?.subagentType, 'browser')
    assert.deepEqual(dispatches[0]?.input?.toolCategories, ['browser'])
    assert.equal(dispatches[0]?.config?.browserControlMode, 'code-first')
    assert.equal(backgroundLaunches.length, 1)
    assert.equal(backgroundLaunches[0]?.[0], dispatches[0]?.parentCtx?.sessionId)
    assert.deepEqual(browserActions, ['model-action', `inspect:${dispatches[0]?.parentCtx?.sessionId}`])
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('AgentRunner exposes active crew browser leases in the crew debug snapshot', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-agent-crew-browser-lease-debug-'))
  try {
    const sourceRoot = join(rootDir, 'source-project')
    const targetRoot = join(rootDir, 'target-project')
    const workspaceRootService = new WorkspaceRootService()
    workspaceRootService.addRoot('session-1', sourceRoot)
    workspaceRootService.addRoot('session-1', targetRoot)
    workspaceRootService.setActiveRoot('session-1', sourceRoot)
    const browserContext = workspaceRootService.enterBrowserSiteContext(
      'session-1',
      'https://example.com/'
    )

    let resolveBrowserActionStarted: () => void = () => undefined
    let releaseBrowserAction: () => void = () => undefined
    const browserActionStarted = new Promise<void>((resolve) => {
      resolveBrowserActionStarted = resolve
    })
    const browserActionRelease = new Promise<void>((resolve) => {
      releaseBrowserAction = resolve
    })

    const runner = new AgentRunner(
      {
        runtimeHelper: {},
        contextHelper: {
          buildToolContext: (args: any) => ({
            abortSignal: args.abortController.signal,
            sessionId: args.config.sessionId,
            codingSession: args.codingSession,
            workspaceCrew: args.workspaceCrew,
            hasWorkspaceRoot: () => true,
            isBrowserModeActive: () =>
              args.workspaceRootService.isBrowserModeActive(args.config.sessionId),
            browser: {
              inspectPage: async () =>
                args.workspaceCrewBrowserLease.runPageAction({
                  browserSessionId: args.config.sessionId,
                  browserContext: args.workspaceRootService.getBrowserSiteContext(
                    args.config.sessionId
                  ),
                  abortSignal: args.abortController.signal,
                  action: async () => {
                    resolveBrowserActionStarted()
                    await browserActionRelease
                    return {
                      url: browserContext.url,
                      title: 'Example',
                    }
                  },
                }),
            },
            workspace: {
              getRootPath: () =>
                args.workspaceRootService.getExecutionRootPath(args.config.sessionId),
            },
            listTools: () => [],
            listToolCategories: () => [],
            getEnabledToolCategories: () => args.roleState.getEnabledToolCategories(),
            getCurrentVisibleToolNames: () => [],
            setCurrentVisibleToolNames: () => undefined,
            getCurrentVisibleToolSurfaceProfile: () => null,
            setCurrentVisibleToolSurfaceProfiles: () => undefined,
            query: async () => '',
          }),
        },
        codingContextCoordinator: {
          collectSignals: async () => null,
        },
        primaryAgentStreamLoop: {
          execute: async ({ toolContext }: any) => {
            const browserInstance = toolContext.workspaceCrew
              .listInstances()
              .find((instance: any) => instance.spaceKind === 'browser')
            assert.ok(browserInstance, 'expected browser crew instance')
            await toolContext.workspaceCrew.delegate({
              targetInstanceId: browserInstance.instanceId,
              verb: 'delegate',
              prompt: 'Inspect the active browser page slowly.',
              readonly: true,
              deadlineMs: 5_000,
              idempotencyKey: 'crew-browser-debug-1',
              contextRefs: [],
            })
            return { status: 'completed' }
          },
          clearSession: () => undefined,
        },
        queryLoop: { execute: async () => '' },
        primaryAgentProfile: {
          resolve: () => ({
            id: 'solo-agent',
            label: 'Solo',
            description: '',
            nextAllowedRoles: [],
            allowedTools: [],
            enabledToolCategories: [],
          }),
        },
        subAgentDispatcher: {
          dispatch: async (request: any) => {
            const inspection = await request.parentCtx.browser.inspectPage()
            return formatSubAgentToolResult({
              thread_id: 'crew-browser-debug-thread',
              status: 'completed',
              summary: `browser inspected ${inspection.title}`,
            })
          },
          clearExecution: () => undefined,
        },
      } as any,
      {
        memoryDomainService: {},
        knowledgeDomainService: {},
        devWorkbenchDomainService: {},
        systemDomainService: {},
        workspaceRootService,
        workspaceDomainService: {},
        workspaceKernelRegistry: {},
        workspaceSandboxService: {
          createSandbox: async () => {
            throw new Error('browser readonly delegate should not create a workspace sandbox')
          },
          cleanupSandbox: async () => undefined,
        },
        workspaceWritebackCoordinator: {
          writeBack: async () => ({
            status: 'noop',
            changedPaths: [],
            conflicts: [],
          }),
        },
      } as any,
      {
        browserRuntime: {
          launchBackgroundBrowserPage: async () => ({ visible: true, url: browserContext.url }),
          withModelAction: async (_sessionId: string, action: () => Promise<unknown>) => action(),
        },
        configService: {
          systemConfig: {
            thinkingDepth: 'balanced',
            disabledToolNames: [],
          },
          chatConfig: {},
        },
        toolRegistry: { names: [] },
        chatStateStore: {
          loadSessionContextSnapshot: async () => ({
            contextView: null,
            evidenceLedger: [],
          }),
        },
      } as any
    )

    const worker = runner.streamSoloWorker([
      { role: 'user', content: '请让浏览器工作区慢速检查当前页面' },
    ], {
      sessionId: 'session-1',
      windowId: 1,
      workspaceSandboxEnabled: false,
      execution: { executionId: 'execution-1' } as any,
    } as any, {
      emitState: () => undefined,
      emitRuntime: () => undefined,
    } as any)

    await browserActionStarted
    const snapshot = runner.getWorkspaceCrewDebugSnapshot('session-1')
    assert.equal(snapshot?.leaseSnapshot.leases.length, 1)
    assert.equal(snapshot?.leaseSnapshot.leases[0]?.driverKind, 'external')
    assert.equal(snapshot?.leaseSnapshot.leases[0]?.instanceId, 'browser-1')

    releaseBrowserAction()
    await worker
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('AgentRunner records a foreground yield request when a background browser delegate lacks CloakBrowser', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-agent-crew-browser-yield-'))
  try {
    const sourceRoot = join(rootDir, 'source-project')
    const targetRoot = join(rootDir, 'target-project')
    const workspaceRootService = new WorkspaceRootService()
    workspaceRootService.addRoot('session-1', sourceRoot)
    workspaceRootService.addRoot('session-1', targetRoot)
    workspaceRootService.setActiveRoot('session-1', sourceRoot)
    const browserContext = workspaceRootService.enterBrowserSiteContext(
      'session-1',
      'https://example.com/'
    )
    let crewResult: any = null

    const runner = new AgentRunner(
      {
        runtimeHelper: {},
        contextHelper: {
          buildToolContext: (args: any) => ({
            abortSignal: args.abortController.signal,
            sessionId: args.config.sessionId,
            codingSession: args.codingSession,
            workspaceCrew: args.workspaceCrew,
            hasWorkspaceRoot: () => true,
            isBrowserModeActive: () =>
              args.workspaceRootService.isBrowserModeActive(args.config.sessionId),
            browser: {
              inspectPage: async () =>
                args.workspaceCrewBrowserLease.runPageAction({
                  browserSessionId: args.config.sessionId,
                  browserContext: args.workspaceRootService.getBrowserSiteContext(
                    args.config.sessionId
                  ),
                  abortSignal: args.abortController.signal,
                  action: async () => ({
                    url: browserContext.url,
                    title: 'Example',
                  }),
                }),
            },
            workspace: {
              getRootPath: () =>
                args.workspaceRootService.getExecutionRootPath(args.config.sessionId),
            },
            listTools: () => [],
            listToolCategories: () => [],
            getEnabledToolCategories: () => args.roleState.getEnabledToolCategories(),
            getCurrentVisibleToolNames: () => [],
            setCurrentVisibleToolNames: () => undefined,
            getCurrentVisibleToolSurfaceProfile: () => null,
            setCurrentVisibleToolSurfaceProfiles: () => undefined,
            query: async () => '',
          }),
        },
        codingContextCoordinator: {
          collectSignals: async () => null,
        },
        primaryAgentStreamLoop: {
          execute: async ({ toolContext }: any) => {
            const browserInstance = toolContext.workspaceCrew
              .listInstances()
              .find((instance: any) => instance.spaceKind === 'browser')
            assert.ok(browserInstance, 'expected browser crew instance')
            crewResult = await toolContext.workspaceCrew.delegate({
              targetInstanceId: browserInstance.instanceId,
              verb: 'delegate',
              prompt: 'Inspect the active browser page without CloakBrowser support.',
              readonly: true,
              deadlineMs: 5_000,
              idempotencyKey: 'crew-browser-yield-1',
              contextRefs: [],
            })
            return { status: 'completed' }
          },
          clearSession: () => undefined,
        },
        queryLoop: { execute: async () => '' },
        primaryAgentProfile: {
          resolve: () => ({
            id: 'solo-agent',
            label: 'Solo',
            description: '',
            nextAllowedRoles: [],
            allowedTools: [],
            enabledToolCategories: [],
          }),
        },
        subAgentDispatcher: {
          dispatch: async (request: any) => {
            await request.parentCtx.browser.inspectPage()
            return 'unexpected success'
          },
          clearExecution: () => undefined,
        },
      } as any,
      {
        memoryDomainService: {},
        knowledgeDomainService: {},
        devWorkbenchDomainService: {},
        systemDomainService: {},
        workspaceRootService,
        workspaceDomainService: {},
        workspaceKernelRegistry: {},
        workspaceSandboxService: {
          createSandbox: async () => {
            throw new Error('browser readonly delegate should not create a workspace sandbox')
          },
          cleanupSandbox: async () => undefined,
        },
        workspaceWritebackCoordinator: {
          writeBack: async () => ({
            status: 'noop',
            changedPaths: [],
            conflicts: [],
          }),
        },
      } as any,
      {
        browserRuntime: {},
        configService: {
          systemConfig: {
            thinkingDepth: 'balanced',
            disabledToolNames: [],
          },
          chatConfig: {},
        },
        toolRegistry: { names: [] },
        chatStateStore: {
          loadSessionContextSnapshot: async () => ({
            contextView: null,
            evidenceLedger: [],
          }),
        },
      } as any
    )

    await runner.streamSoloWorker([
      { role: 'user', content: '请让浏览器工作区检查当前页面' },
    ], {
      sessionId: 'session-1',
      windowId: 1,
      workspaceSandboxEnabled: false,
      execution: { executionId: 'execution-1' } as any,
    } as any, {
      emitState: () => undefined,
      emitRuntime: () => undefined,
    } as any)

    assert.equal(crewResult?.status, 'failed')
    assert.match(crewResult?.summary ?? '', /failed before producing a result/i)
    const snapshot = runner.getWorkspaceCrewDebugSnapshot('session-1')
    assert.equal(snapshot?.leaseSnapshot.leases.length, 1)
    assert.equal(snapshot?.leaseSnapshot.leases[0]?.kind, 'browser-yield-request')
    assert.equal(snapshot?.leaseSnapshot.leases[0]?.instanceId, 'browser-1')
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('AgentRunner blocks workspace sandbox writeback when latest edits are not verified', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-agent-sandbox-unverified-'))
  try {
    const projectRoot = join(rootDir, 'project')
    const sandboxRoot = join(rootDir, 'project-sandbox')
    const workspaceRootService = new WorkspaceRootService()
    workspaceRootService.addRoot('session-1', projectRoot)

    const createdSandbox = createSandbox('sandbox-primary', projectRoot, sandboxRoot)
    const verificationResults: any[] = []
    const cleaned: any[] = []

    const runner = new AgentRunner(
      {
        runtimeHelper: {},
        contextHelper: {
          buildToolContext: (args: any) => ({
            abortSignal: args.abortController.signal,
            sessionId: args.config.sessionId,
            codingSession: args.codingSession,
            workspaceSandbox: args.workspaceSandbox,
            hasWorkspaceRoot: () => true,
            isBrowserModeActive: () => false,
            workspace: {
              getRootPath: () =>
                args.workspaceRootService.getExecutionRootPath(args.config.sessionId),
            },
            listTools: () => [],
            listToolCategories: () => [],
            getEnabledToolCategories: () => [],
            getCurrentVisibleToolNames: () => [],
            setCurrentVisibleToolNames: () => undefined,
            getCurrentVisibleToolSurfaceProfile: () => null,
            setCurrentVisibleToolSurfaceProfiles: () => undefined,
            query: async () => '',
          }),
        },
        codingContextCoordinator: {
          collectSignals: async () => null,
        },
        primaryAgentStreamLoop: {
          execute: async ({ toolContext }: any) => {
            toolContext.codingSession.recordToolResult('ws_apply_edit', {
              status: 'applied',
              changedFiles: ['src/a.ts'],
              oldRevisions: {},
              newRevisions: {},
            })
            return { status: 'completed' }
          },
          clearSession: () => undefined,
        },
        queryLoop: { execute: async () => '' },
        primaryAgentProfile: {
          resolve: () => ({
            id: 'solo-agent',
            label: 'Solo',
            description: '',
            nextAllowedRoles: [],
            allowedTools: [],
            enabledToolCategories: [],
          }),
        },
        subAgentDispatcher: {
          dispatch: async () => '',
          clearExecution: () => undefined,
        },
      } as any,
      {
        memoryDomainService: {},
        knowledgeDomainService: {},
        devWorkbenchDomainService: {},
        systemDomainService: {},
        workspaceRootService,
        workspaceDomainService: {},
        workspaceKernelRegistry: {},
        workspaceSandboxService: {
          createSandbox: async () => createdSandbox,
          cleanupSandbox: async (sandbox: any) => {
            cleaned.push(sandbox)
          },
        },
        workspaceWritebackCoordinator: {
          writeBack: async (input: any) => {
            const verification = await input.verify?.({
              sourceRoot: input.sandbox.sourceRoot,
              sandbox: input.sandbox,
              changedPaths: ['src/a.ts'],
            })
            verificationResults.push(verification)
            return {
              status: verification?.passed ? 'applied' : 'verification_failed',
              changedPaths: ['src/a.ts'],
              conflicts: [],
              verification,
            }
          },
        },
      } as any,
      {
        browserRuntime: {},
        configService: {
          systemConfig: {
            thinkingDepth: 'balanced',
            disabledToolNames: [],
          },
          chatConfig: {},
        },
        toolRegistry: { names: [] },
        chatStateStore: {
          loadSessionContextSnapshot: async () => ({
            contextView: null,
            evidenceLedger: [],
          }),
        },
      } as any
    )

    const messages: ModelMessage[] = [
      { role: 'user', content: '请修改这个项目里的文件' },
    ]
    await assert.rejects(
      runner.streamSoloWorker(messages, {
        sessionId: 'session-1',
        windowId: 1,
        workspaceSandboxEnabled: true,
        execution: { executionId: 'execution-1' } as any,
      } as any, {
        emitState: () => undefined,
        emitRuntime: () => undefined,
      } as any),
      /verification_failed|验证/
    )

    assert.equal(verificationResults[0]?.passed, false)
    assert.equal(cleaned.length, 0)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('AgentRunner preserves edited workspace sandbox when execution aborts before writeback', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-agent-sandbox-aborted-edits-'))
  try {
    const projectRoot = join(rootDir, 'project')
    const sandboxRoot = join(rootDir, 'project-sandbox')
    const workspaceRootService = new WorkspaceRootService()
    workspaceRootService.addRoot('session-1', projectRoot)

    const createdSandbox = createSandbox('sandbox-primary', projectRoot, sandboxRoot)
    const writtenBack: any[] = []
    const cleaned: any[] = []

    const runner = new AgentRunner(
      {
        runtimeHelper: {},
        contextHelper: {
          buildToolContext: (args: any) => ({
            abortSignal: args.abortController.signal,
            sessionId: args.config.sessionId,
            codingSession: args.codingSession,
            workspaceSandbox: args.workspaceSandbox,
            hasWorkspaceRoot: () => true,
            isBrowserModeActive: () => false,
            workspace: {
              getRootPath: () =>
                args.workspaceRootService.getExecutionRootPath(args.config.sessionId),
            },
            listTools: () => [],
            listToolCategories: () => [],
            getEnabledToolCategories: () => [],
            getCurrentVisibleToolNames: () => [],
            setCurrentVisibleToolNames: () => undefined,
            getCurrentVisibleToolSurfaceProfile: () => null,
            setCurrentVisibleToolSurfaceProfiles: () => undefined,
            query: async () => '',
          }),
        },
        codingContextCoordinator: {
          collectSignals: async () => null,
        },
        primaryAgentStreamLoop: {
          execute: async ({ toolContext }: any) => {
            toolContext.codingSession.recordToolResult('ws_apply_edit', {
              status: 'applied',
              changedFiles: ['src/a.ts'],
              oldRevisions: {},
              newRevisions: {},
            })
            return { status: 'aborted' }
          },
          clearSession: () => undefined,
        },
        queryLoop: { execute: async () => '' },
        primaryAgentProfile: {
          resolve: () => ({
            id: 'solo-agent',
            label: 'Solo',
            description: '',
            nextAllowedRoles: [],
            allowedTools: [],
            enabledToolCategories: [],
          }),
        },
        subAgentDispatcher: {
          dispatch: async () => '',
          clearExecution: () => undefined,
        },
      } as any,
      {
        memoryDomainService: {},
        knowledgeDomainService: {},
        devWorkbenchDomainService: {},
        systemDomainService: {},
        workspaceRootService,
        workspaceDomainService: {},
        workspaceKernelRegistry: {},
        workspaceSandboxService: {
          createSandbox: async () => createdSandbox,
          cleanupSandbox: async (sandbox: any) => {
            cleaned.push(sandbox)
          },
        },
        workspaceWritebackCoordinator: {
          writeBack: async (input: any) => {
            writtenBack.push(input.sandbox)
            return { status: 'applied', changedPaths: ['src/a.ts'], conflicts: [] }
          },
        },
      } as any,
      {
        browserRuntime: {},
        configService: {
          systemConfig: {
            thinkingDepth: 'balanced',
            disabledToolNames: [],
          },
          chatConfig: {},
        },
        toolRegistry: { names: [] },
        chatStateStore: {
          loadSessionContextSnapshot: async () => ({
            contextView: null,
            evidenceLedger: [],
          }),
        },
      } as any
    )

    await runner.streamSoloWorker([
      { role: 'user', content: '请修改这个项目里的文件' },
    ], {
      sessionId: 'session-1',
      windowId: 1,
      workspaceSandboxEnabled: true,
      execution: { executionId: 'execution-1' } as any,
    } as any, {
      emitState: () => undefined,
      emitRuntime: () => undefined,
    } as any)

    assert.deepEqual(writtenBack, [])
    assert.deepEqual(cleaned, [])
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('AgentRunner reuses a preserved edited workspace sandbox on the next execution', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-agent-sandbox-reuse-'))
  try {
    const projectRoot = join(rootDir, 'project')
    const firstSandboxRoot = join(rootDir, 'project-sandbox-1')
    const secondSandboxRoot = join(rootDir, 'project-sandbox-2')
    const workspaceRootService = new WorkspaceRootService()
    workspaceRootService.addRoot('session-1', projectRoot)

    const sandboxes = [
      createSandbox('sandbox-first', projectRoot, firstSandboxRoot),
      createSandbox('sandbox-second', projectRoot, secondSandboxRoot),
    ]
    const created: any[] = []
    const cleaned: any[] = []
    const loopSandboxIds: Array<Nullable<string>> = []
    let executionCount = 0

    const runner = new AgentRunner(
      {
        runtimeHelper: {},
        contextHelper: {
          buildToolContext: (args: any) => ({
            abortSignal: args.abortController.signal,
            sessionId: args.config.sessionId,
            codingSession: args.codingSession,
            workspaceSandbox: args.workspaceSandbox,
            hasWorkspaceRoot: () => true,
            isBrowserModeActive: () => false,
            workspace: {
              getRootPath: () =>
                args.workspaceRootService.getExecutionRootPath(args.config.sessionId),
            },
            listTools: () => [],
            listToolCategories: () => [],
            getEnabledToolCategories: () => [],
            getCurrentVisibleToolNames: () => [],
            setCurrentVisibleToolNames: () => undefined,
            getCurrentVisibleToolSurfaceProfile: () => null,
            setCurrentVisibleToolSurfaceProfiles: () => undefined,
            query: async () => '',
          }),
        },
        codingContextCoordinator: {
          collectSignals: async () => null,
        },
        primaryAgentStreamLoop: {
          execute: async ({ toolContext }: any) => {
            executionCount += 1
            loopSandboxIds.push(toolContext.workspaceSandbox?.current?.id ?? null)
            toolContext.codingSession.recordToolResult('ws_apply_edit', {
              status: 'applied',
              changedFiles: ['src/a.ts'],
              oldRevisions: {},
              newRevisions: {},
            })
            return { status: 'aborted' }
          },
          clearSession: () => undefined,
        },
        queryLoop: { execute: async () => '' },
        primaryAgentProfile: {
          resolve: () => ({
            id: 'solo-agent',
            label: 'Solo',
            description: '',
            nextAllowedRoles: [],
            allowedTools: [],
            enabledToolCategories: [],
          }),
        },
        subAgentDispatcher: {
          dispatch: async () => '',
          clearExecution: () => undefined,
        },
      } as any,
      {
        memoryDomainService: {},
        knowledgeDomainService: {},
        devWorkbenchDomainService: {},
        systemDomainService: {},
        workspaceRootService,
        workspaceDomainService: {},
        workspaceKernelRegistry: {},
        workspaceSandboxService: {
          createSandbox: async (input: any) => {
            created.push(input)
            return sandboxes[created.length - 1]
          },
          cleanupSandbox: async (sandbox: any) => {
            cleaned.push(sandbox)
          },
        },
        workspaceWritebackCoordinator: {
          writeBack: async () => ({ status: 'applied', changedPaths: ['src/a.ts'], conflicts: [] }),
        },
      } as any,
      {
        browserRuntime: {},
        configService: {
          systemConfig: {
            thinkingDepth: 'balanced',
            disabledToolNames: [],
          },
          chatConfig: {},
        },
        toolRegistry: { names: [] },
        chatStateStore: {
          loadSessionContextSnapshot: async () => ({
            contextView: null,
            evidenceLedger: [],
          }),
        },
      } as any
    )

    const runConfig = {
      sessionId: 'session-1',
      windowId: 1,
      workspaceSandboxEnabled: true,
      execution: { executionId: 'execution-1' } as any,
    } as any
    const events = {
      emitState: () => undefined,
      emitRuntime: () => undefined,
    } as any

    await runner.streamSoloWorker([
      { role: 'user', content: '请修改这个项目里的文件' },
    ], runConfig, events)
    await runner.streamSoloWorker([
      { role: 'user', content: '继续' },
    ], runConfig, events)

    assert.equal(executionCount, 2)
    assert.deepEqual(loopSandboxIds, ['sandbox-first', 'sandbox-first'])
    assert.equal(created.length, 1)
    assert.deepEqual(cleaned, [])
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('AgentRunner reuses a preserved edited workspace sandbox across session ids for the same lineage', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-agent-sandbox-lineage-reuse-'))
  try {
    const projectRoot = join(rootDir, 'project')
    const firstSandboxRoot = join(rootDir, 'project-sandbox-1')
    const secondSandboxRoot = join(rootDir, 'project-sandbox-2')
    const workspaceRootService = new WorkspaceRootService()
    workspaceRootService.addRoot('session-1', projectRoot)
    workspaceRootService.addRoot('session-2', projectRoot)

    const sandboxes = [
      createSandbox('sandbox-first', projectRoot, firstSandboxRoot),
      createSandbox('sandbox-second', projectRoot, secondSandboxRoot),
    ]
    const created: any[] = []
    const cleaned: any[] = []
    const loopSandboxIds: Array<Nullable<string>> = []
    let executionCount = 0

    const runner = new AgentRunner(
      {
        runtimeHelper: {},
        contextHelper: {
          buildToolContext: (args: any) => ({
            abortSignal: args.abortController.signal,
            sessionId: args.config.sessionId,
            codingSession: args.codingSession,
            workspaceSandbox: args.workspaceSandbox,
            hasWorkspaceRoot: () => true,
            isBrowserModeActive: () => false,
            workspace: {
              getRootPath: () =>
                args.workspaceRootService.getExecutionRootPath(args.config.sessionId),
            },
            listTools: () => [],
            listToolCategories: () => [],
            getEnabledToolCategories: () => [],
            getCurrentVisibleToolNames: () => [],
            setCurrentVisibleToolNames: () => undefined,
            getCurrentVisibleToolSurfaceProfile: () => null,
            setCurrentVisibleToolSurfaceProfiles: () => undefined,
            query: async () => '',
          }),
        },
        codingContextCoordinator: {
          collectSignals: async () => null,
        },
        primaryAgentStreamLoop: {
          execute: async ({ toolContext }: any) => {
            executionCount += 1
            loopSandboxIds.push(toolContext.workspaceSandbox?.current?.id ?? null)
            toolContext.codingSession.recordToolResult('ws_apply_edit', {
              status: 'applied',
              changedFiles: ['src/a.ts'],
              oldRevisions: {},
              newRevisions: {},
            })
            return { status: 'aborted' }
          },
          clearSession: () => undefined,
        },
        queryLoop: { execute: async () => '' },
        primaryAgentProfile: {
          resolve: () => ({
            id: 'solo-agent',
            label: 'Solo',
            description: '',
            nextAllowedRoles: [],
            allowedTools: [],
            enabledToolCategories: [],
          }),
        },
        subAgentDispatcher: {
          dispatch: async () => '',
          clearExecution: () => undefined,
        },
      } as any,
      {
        memoryDomainService: {},
        knowledgeDomainService: {},
        devWorkbenchDomainService: {},
        systemDomainService: {},
        workspaceRootService,
        workspaceDomainService: {},
        workspaceKernelRegistry: {},
        workspaceSandboxService: {
          createSandbox: async (input: any) => {
            created.push(input)
            return sandboxes[created.length - 1]
          },
          cleanupSandbox: async (sandbox: any) => {
            cleaned.push(sandbox)
          },
        },
        workspaceWritebackCoordinator: {
          writeBack: async () => ({ status: 'applied', changedPaths: ['src/a.ts'], conflicts: [] }),
        },
      } as any,
      {
        browserRuntime: {},
        configService: {
          systemConfig: {
            thinkingDepth: 'balanced',
            disabledToolNames: [],
          },
          chatConfig: {},
        },
        toolRegistry: { names: [] },
        chatStateStore: {
          loadSessionContextSnapshot: async () => ({
            contextView: null,
            evidenceLedger: [],
          }),
        },
      } as any
    )

    const lineage = {
      activeBranchId: 'branch-a',
      activeCheckpointId: null,
      visibleBranchIds: ['branch-a'],
    }
    const events = {
      emitState: () => undefined,
      emitRuntime: () => undefined,
    } as any

    await runner.streamSoloWorker([
      { role: 'user', content: '请修改这个项目里的文件' },
    ], {
      sessionId: 'session-1',
      windowId: 1,
      sessionLineage: lineage,
      workspaceSandboxEnabled: true,
      execution: { executionId: 'execution-1' } as any,
    } as any, events)
    await runner.streamSoloWorker([
      { role: 'user', content: '继续' },
    ], {
      sessionId: 'session-2',
      windowId: 1,
      sessionLineage: lineage,
      workspaceSandboxEnabled: true,
      execution: { executionId: 'execution-2' } as any,
    } as any, events)

    assert.equal(executionCount, 2)
    assert.deepEqual(loopSandboxIds, ['sandbox-first', 'sandbox-first'])
    assert.equal(created.length, 1)
    assert.deepEqual(cleaned, [])
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('AgentRunner cleans up a primary workspace sandbox when setup fails after creation', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-agent-sandbox-setup-fail-'))
  try {
    const projectRoot = join(rootDir, 'project')
    const sandboxRoot = join(rootDir, 'project-sandbox')
    const workspaceRootService = new WorkspaceRootService()
    workspaceRootService.addRoot('session-1', projectRoot)

    const createdSandbox = createSandbox('sandbox-primary', projectRoot, sandboxRoot)
    const cleaned: any[] = []

    const runner = new AgentRunner(
      {
        runtimeHelper: {},
        contextHelper: {
          buildToolContext: () => {
            throw new Error('tool context failed')
          },
        },
        codingContextCoordinator: {
          collectSignals: async () => null,
        },
        primaryAgentStreamLoop: {
          execute: async () => ({ status: 'completed' }),
          clearSession: () => undefined,
        },
        queryLoop: { execute: async () => '' },
        primaryAgentProfile: {
          resolve: () => ({
            id: 'solo-agent',
            label: 'Solo',
            description: '',
            nextAllowedRoles: [],
            allowedTools: [],
            enabledToolCategories: [],
          }),
        },
        subAgentDispatcher: {
          dispatch: async () => '',
          clearExecution: () => undefined,
        },
      } as any,
      {
        memoryDomainService: {},
        knowledgeDomainService: {},
        devWorkbenchDomainService: {},
        systemDomainService: {},
        workspaceRootService,
        workspaceDomainService: {},
        workspaceKernelRegistry: {},
        workspaceSandboxService: {
          createSandbox: async () => createdSandbox,
          cleanupSandbox: async (sandbox: any) => {
            cleaned.push(sandbox)
          },
        },
        workspaceWritebackCoordinator: {
          writeBack: async () => ({ status: 'applied', changedPaths: [], conflicts: [] }),
        },
      } as any,
      {
        browserRuntime: {},
        configService: {
          systemConfig: {
            thinkingDepth: 'balanced',
            disabledToolNames: [],
          },
          chatConfig: {},
        },
        toolRegistry: { names: [] },
        chatStateStore: {
          loadSessionContextSnapshot: async () => ({
            contextView: null,
            evidenceLedger: [],
          }),
        },
      } as any
    )

    const messages: ModelMessage[] = [
      { role: 'user', content: '请修改这个项目里的文件' },
    ]
    await assert.rejects(
      runner.streamSoloWorker(messages, {
        sessionId: 'session-1',
        windowId: 1,
        workspaceSandboxEnabled: true,
        execution: { executionId: 'execution-1' } as any,
      } as any, {
        emitState: () => undefined,
        emitRuntime: () => undefined,
      } as any),
      /tool context failed/
    )

    assert.equal(cleaned[0]?.id, 'sandbox-primary')
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('AgentRunner leaves primary execution in the project workspace unless the workspace sandbox experiment is enabled', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-agent-sandbox-off-'))
  try {
    const projectRoot = join(rootDir, 'project')
    const sandboxRoot = join(rootDir, 'project-sandbox')
    const workspaceRootService = new WorkspaceRootService()
    workspaceRootService.addRoot('session-1', projectRoot)

    const createdSandbox = createSandbox('sandbox-primary', projectRoot, sandboxRoot)
    const created: any[] = []
    let loopRoot: Nullable<string> = null
    let loopSandboxId: Nullable<string> = null

    const runner = new AgentRunner(
      {
        runtimeHelper: {},
        contextHelper: {
          buildToolContext: (args: any) => ({
            abortSignal: args.abortController.signal,
            sessionId: args.config.sessionId,
            codingSession: args.codingSession,
            workspaceSandbox: args.workspaceSandbox,
            hasWorkspaceRoot: () => true,
            isBrowserModeActive: () => false,
            workspace: {
              getRootPath: () =>
                args.workspaceRootService.getExecutionRootPath(args.config.sessionId),
            },
            listTools: () => [],
            listToolCategories: () => [],
            getEnabledToolCategories: () => [],
            getCurrentVisibleToolNames: () => [],
            setCurrentVisibleToolNames: () => undefined,
            getCurrentVisibleToolSurfaceProfile: () => null,
            setCurrentVisibleToolSurfaceProfiles: () => undefined,
            query: async () => '',
          }),
        },
        codingContextCoordinator: {
          collectSignals: async () => null,
        },
        primaryAgentStreamLoop: {
          execute: async ({ toolContext }: any) => {
            loopRoot = toolContext.workspace.getRootPath()
            loopSandboxId = toolContext.workspaceSandbox?.current?.id ?? null
            return { status: 'completed' }
          },
          clearSession: () => undefined,
        },
        queryLoop: { execute: async () => '' },
        primaryAgentProfile: {
          resolve: () => ({
            id: 'solo-agent',
            label: 'Solo',
            description: '',
            nextAllowedRoles: [],
            allowedTools: [],
            enabledToolCategories: [],
          }),
        },
        subAgentDispatcher: {
          dispatch: async () => '',
          clearExecution: () => undefined,
        },
      } as any,
      {
        memoryDomainService: {},
        knowledgeDomainService: {},
        devWorkbenchDomainService: {},
        systemDomainService: {},
        workspaceRootService,
        workspaceDomainService: {},
        workspaceKernelRegistry: {},
        workspaceSandboxService: {
          createSandbox: async (input: any) => {
            created.push(input)
            return createdSandbox
          },
          cleanupSandbox: async () => undefined,
        },
        workspaceWritebackCoordinator: {
          writeBack: async () => ({ status: 'applied', changedPaths: [], conflicts: [] }),
        },
      } as any,
      {
        browserRuntime: {},
        configService: {
          systemConfig: {
            thinkingDepth: 'balanced',
            disabledToolNames: [],
          },
          chatConfig: {},
        },
        toolRegistry: { names: [] },
        chatStateStore: {
          loadSessionContextSnapshot: async () => ({
            contextView: null,
            evidenceLedger: [],
          }),
        },
      } as any
    )

    const messages: ModelMessage[] = [
      { role: 'user', content: '请修改这个项目里的文件' },
    ]
    await runner.streamSoloWorker(messages, {
      sessionId: 'session-1',
      windowId: 1,
      execution: { executionId: 'execution-1' } as any,
    } as any, {
      emitState: () => undefined,
      emitRuntime: () => undefined,
    } as any)

    assert.equal(loopRoot, projectRoot)
    assert.equal(loopSandboxId, null)
    assert.equal(created.length, 0)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('AgentRunner provides an independent host sandbox for primary execution and cleans it up', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-agent-host-sandbox-'))
  try {
    const projectRoot = join(rootDir, 'project')
    const workspaceRootService = new WorkspaceRootService()
    workspaceRootService.addRoot('session-1', projectRoot)

    let hostSandboxRoot: Nullable<string> = null

    const runner = new AgentRunner(
      {
        runtimeHelper: {},
        contextHelper: {
          buildToolContext: (args: any) => ({
            abortSignal: args.abortController.signal,
            sessionId: args.config.sessionId,
            codingSession: args.codingSession,
            hostSandbox: args.hostSandbox,
            hasWorkspaceRoot: () => true,
            isBrowserModeActive: () => false,
            workspace: {
              getRootPath: () =>
                args.workspaceRootService.getExecutionRootPath(args.config.sessionId),
            },
            listTools: () => [],
            listToolCategories: () => [],
            getEnabledToolCategories: () => [],
            getCurrentVisibleToolNames: () => [],
            setCurrentVisibleToolNames: () => undefined,
            getCurrentVisibleToolSurfaceProfile: () => null,
            setCurrentVisibleToolSurfaceProfiles: () => undefined,
            query: async () => '',
          }),
        },
        codingContextCoordinator: {
          collectSignals: async () => null,
        },
        primaryAgentStreamLoop: {
          execute: async ({ toolContext }: any) => {
            hostSandboxRoot = toolContext.hostSandbox?.current?.root ?? null
            assert.ok(hostSandboxRoot)
            assert.equal(existsSync(hostSandboxRoot), true)
            return { status: 'completed' }
          },
          clearSession: () => undefined,
        },
        queryLoop: { execute: async () => '' },
        primaryAgentProfile: {
          resolve: () => ({
            id: 'solo-agent',
            label: 'Solo',
            description: '',
            nextAllowedRoles: [],
            allowedTools: [],
            enabledToolCategories: [],
          }),
        },
        subAgentDispatcher: {
          dispatch: async () => '',
          clearExecution: () => undefined,
        },
      } as any,
      {
        memoryDomainService: {},
        knowledgeDomainService: {},
        devWorkbenchDomainService: {},
        systemDomainService: {},
        workspaceRootService,
        workspaceDomainService: {},
        workspaceKernelRegistry: {},
        workspaceSandboxService: {
          createSandbox: async () => {
            throw new Error('workspace sandbox should not be created')
          },
          cleanupSandbox: async () => undefined,
        },
        workspaceWritebackCoordinator: {
          writeBack: async () => ({ status: 'applied', changedPaths: [], conflicts: [] }),
        },
      } as any,
      {
        browserRuntime: {},
        configService: {
          systemConfig: {
            thinkingDepth: 'balanced',
            disabledToolNames: [],
          },
          chatConfig: {},
        },
        toolRegistry: { names: [] },
        chatStateStore: {
          loadSessionContextSnapshot: async () => ({
            contextView: null,
            evidenceLedger: [],
          }),
        },
      } as any
    )

    const messages: ModelMessage[] = [{ role: 'user', content: '跑一个系统级检查' }]
    await runner.streamSoloWorker(messages, {
      sessionId: 'session-1',
      windowId: 1,
      execution: { executionId: 'execution-1' } as any,
    } as any, {
      emitState: () => undefined,
      emitRuntime: () => undefined,
    } as any)

    assert.ok(hostSandboxRoot)
    assert.equal(existsSync(hostSandboxRoot), false)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('AgentRunner gives query sub-agents a child host sandbox and cleans it up', async () => {
  const workspaceRootService = new WorkspaceRootService()
  const parentHostSandbox = {
    id: 'host-parent',
    root: '/tmp/host-parent',
    sessionId: 'session-1',
    ownerExecutionId: 'execution-1',
    ownerAgentId: 'primary',
    ownerTaskId: null,
    parentSandboxId: null,
    createdAt: 1,
  }
  const childHostSandbox = {
    ...parentHostSandbox,
    id: 'host-child',
    root: '/tmp/host-child',
    ownerAgentId: 'worker-1',
    parentSandboxId: 'host-parent',
  }
  const createdInputs: any[] = []
  const cleaned: any[] = []
  let capturedHostRoot: Nullable<string> = null
  let mergedSnapshot: any = null
  const childCodingSession = {
    getSnapshot: () => ({ latestVerificationStatus: null }),
  }

  const runner = new AgentRunner(
    {
      runtimeHelper: {},
      contextHelper: {},
      codingContextCoordinator: {
        collectSignals: async () => null,
      },
      primaryAgentStreamLoop: {
        execute: async () => ({ status: 'completed' }),
        clearSession: () => undefined,
      },
      queryLoop: {
        execute: async ({ parentCtx }: any) => {
          capturedHostRoot = parentCtx.hostSandbox?.current?.root ?? null
          return 'done'
        },
      },
      primaryAgentProfile: {
        resolve: () => ({
          id: 'solo-agent',
          label: 'Solo',
          description: '',
          nextAllowedRoles: [],
          allowedTools: [],
          enabledToolCategories: [],
        }),
      },
      subAgentDispatcher: {
        dispatch: async () => '',
        clearExecution: () => undefined,
      },
    } as any,
    {
      memoryDomainService: {},
      knowledgeDomainService: {},
      devWorkbenchDomainService: {},
      systemDomainService: {},
      workspaceRootService,
      workspaceDomainService: {},
      workspaceKernelRegistry: {},
      workspaceSandboxService: {
        createSandbox: async () => {
          throw new Error('workspace sandbox should not be created')
        },
        cleanupSandbox: async () => undefined,
      },
      workspaceWritebackCoordinator: {
        writeBack: async () => ({ status: 'applied', changedPaths: [], conflicts: [] }),
      },
    } as any,
    {
      browserRuntime: {},
      configService: {
        systemConfig: {
          thinkingDepth: 'balanced',
          disabledToolNames: [],
        },
        chatConfig: {},
      },
      toolRegistry: { names: [] },
      chatStateStore: {
        loadSessionContextSnapshot: async () => ({
          contextView: null,
          evidenceLedger: [],
        }),
      },
    } as any
  )

  const result = await runner.query(
    'inspect external temp files',
    {
      sessionId: 'session-1',
      execution: { executionId: 'execution-1' },
      codingSession: {
        forkForSubAgent: () => childCodingSession,
        mergeSnapshot: (snapshot: any) => {
          mergedSnapshot = snapshot
        },
      },
      hostSandbox: {
        current: parentHostSandbox,
        createChildSandbox: async (input: any) => {
          createdInputs.push(input)
          return childHostSandbox
        },
        cleanupSandbox: async (sandbox: any) => {
          cleaned.push(sandbox)
        },
      },
    } as any,
    { identity: 'worker-1' }
  )

  assert.equal(result, 'done')
  assert.equal(capturedHostRoot, '/tmp/host-child')
  assert.equal(createdInputs[0]?.parentSandboxId, 'host-parent')
  assert.equal(createdInputs[0]?.ownerAgentId, 'worker-1')
  assert.equal(cleaned[0]?.id, 'host-child')
  assert.deepEqual(mergedSnapshot, { latestVerificationStatus: null })
})
