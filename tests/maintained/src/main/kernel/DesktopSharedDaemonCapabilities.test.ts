import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { SoloExecutionService } from '@velaros-ai/agent-runtime'
import type { ElectronBrowserRuntime } from '@velaros-ai/browser-runtime'
import type { ComputerSidecarManager } from '@velaros-ai/computer-runtime'
import type { ConnectedKernelDaemon, KernelDaemonPaths } from '@velaros-ai/kernel-service'
import { connectToKernelDaemon } from '@velaros-ai/kernel-service'
import type { MemoryDomain } from '@velaros-ai/memory'
import type { ModelAdapterRegistryPort } from '@velaros-ai/model-runtime'

import type {
  ExecutionRuntime,
  MemoryRuntime,
  WorkspaceRuntime,
} from '../../../../../apps/desktop/src/main/bootstrap/RuntimeTypes'
import { DesktopKernelRuntime } from '../../../../../apps/desktop/src/main/kernel/Runtime'

const StandardSharedCapabilityIds = ['velaros.agent', 'velaros.model', 'velaros.browser'] as const

void test('serves Desktop and Workbench-style clients from one healthy standard-capability daemon', async () => {
  const runtimeDirectory = await mkdtemp(join(tmpdir(), 'velaros-desktop-shared-daemon-test-'))
  const daemonPaths: KernelDaemonPaths = {
    descriptorPath: join(runtimeDirectory, 'kernel.endpoint.json'),
    lockPath: join(runtimeDirectory, 'kernel.lock'),
    socketPath: join(runtimeDirectory, 'kernel.sock'),
  }
  const workbenchProjectRoot = join(runtimeDirectory, 'workbench-project')
  await mkdir(workbenchProjectRoot)
  const agentRuns: Array<Parameters<SoloExecutionService['run']>[0]> = []
  const workspaceScopeRuns: Array<{ sessionId: string; resourceId: string }> = []
  const closedBrowserSessions: string[] = []
  let closeAllBrowserSessionsCount = 0
  const runtime = new DesktopKernelRuntime({
    executionRuntime: createExecutionRuntime({
      agentRuns,
      closedBrowserSessions,
      onCloseAllBrowserSessions: () => {
        closeAllBrowserSessionsCount += 1
      },
    }),
    memoryRuntime: createMemoryRuntime(),
    workspaceRuntime: createWorkspaceRuntime(workspaceScopeRuns),
    modelAdapterRegistry: createModelAdapterRegistry(),
    daemonPaths,
  })
  const clients: ConnectedKernelDaemon[] = []

  try {
    const descriptor = await runtime.start()
    const desktopClient = await connectToKernelDaemon(daemonPaths)
    const workbenchClient = await connectToKernelDaemon(daemonPaths)
    clients.push(desktopClient, workbenchClient)

    assert.equal(desktopClient.descriptor.instanceId, descriptor.instanceId)
    assert.equal(workbenchClient.descriptor.instanceId, descriptor.instanceId)
    assert.deepEqual(listStandardCapabilities(desktopClient), [...StandardSharedCapabilityIds])
    assert.deepEqual(listStandardCapabilities(workbenchClient), [...StandardSharedCapabilityIds])

    const [desktopHealth, workbenchHealth] = await Promise.all([
      desktopClient.client.health(),
      workbenchClient.client.health(),
    ])
    assert.equal(desktopHealth.status, 'healthy')
    assert.equal(workbenchHealth.status, 'healthy')
    assertStandardCapabilitiesReady(desktopClient, desktopHealth.modules)
    assertStandardCapabilitiesReady(workbenchClient, workbenchHealth.modules)

    const modelResponse = await workbenchClient.client.call({
      protocolVersion: 2,
      callId: 'workbench-model-readiness',
      capabilityId: 'velaros.model',
      operation: 'supports_provider',
      scope: null,
      input: { provider: 'openai' },
    })
    assert.deepEqual(modelResponse, {
      protocolVersion: 2,
      callId: 'workbench-model-readiness',
      status: 'ok',
      output: true,
    })

    const browserResponse = await workbenchClient.client.call({
      protocolVersion: 2,
      callId: 'workbench-browser-close',
      capabilityId: 'velaros.browser',
      operation: 'close_session',
      scope: null,
      input: { sessionId: 'workbench-browser-session' },
    })
    assert.deepEqual(browserResponse, {
      protocolVersion: 2,
      callId: 'workbench-browser-close',
      status: 'ok',
      output: {
        closed: true,
        sessionId: 'workbench-browser-session',
      },
    })
    assert.deepEqual(closedBrowserSessions, ['workbench-browser-session'])

    const agentResponse = await workbenchClient.client.call({
      protocolVersion: 2,
      callId: 'workbench-agent-execute',
      capabilityId: 'velaros.agent',
      operation: 'execute',
      scope: null,
      input: {
        protocolVersion: 1,
        execution: {
          id: 'workbench-execution-1',
          source: {
            productId: 'velaros.workbench',
            sessionId: 'workbench-session-1',
            correlationId: 'workbench-correlation-1',
          },
          scopeMetadata: {
            resourceId: workbenchProjectRoot,
            surface: 'project',
          },
        },
        messages: [],
        config: {
          modelSelection: {
            provider: 'openai',
            model: 'gpt-test',
            apiKey: 'workbench-api-key',
            baseURL: 'https://workbench.example.test',
          },
        },
      },
    })
    assert.deepEqual(agentResponse, {
      protocolVersion: 2,
      callId: 'workbench-agent-execute',
      status: 'ok',
      output: {
        status: 'completed',
        sourceSessionId: 'workbench-session-1',
      },
    })
    assert.equal(agentRuns.length, 1)
    assert.equal(agentRuns[0]?.sourceSessionId, 'workbench-session-1')
    assert.deepEqual(agentRuns[0]?.sourceScopeMetadata, {
      resourceId: workbenchProjectRoot,
      surface: 'project',
    })
    assert.deepEqual(agentRuns[0]?.config.modelSelection, {
      provider: 'openai',
      model: 'gpt-test',
      apiKey: 'workbench-api-key',
      baseURL: 'https://workbench.example.test',
    })
    assert.equal(agentRuns[0]?.config.scope, 'project')
    assert.ok(agentRuns[0]?.config.grantedPermissions?.includes('fs:write'))
    assert.deepEqual(workspaceScopeRuns, [
      {
        sessionId: 'workbench-session-1',
        resourceId: workbenchProjectRoot,
      },
    ])

    const desktopResponse = await desktopClient.client.call({
      protocolVersion: 2,
      callId: 'desktop-browser-close-all',
      capabilityId: 'velaros.browser',
      operation: 'close_all_sessions',
      scope: null,
      input: {},
    })
    assert.deepEqual(desktopResponse, {
      protocolVersion: 2,
      callId: 'desktop-browser-close-all',
      status: 'ok',
      output: { closed: true },
    })
    assert.equal(closeAllBrowserSessionsCount, 1)
    assert.equal((await desktopClient.client.health()).status, 'healthy')
  } finally {
    await Promise.all(clients.map((connection) => connection.client.dispose()))
    await runtime.dispose()
    await rm(runtimeDirectory, { recursive: true, force: true })
  }
})

function createExecutionRuntime(input: {
  agentRuns: Array<Parameters<SoloExecutionService['run']>[0]>
  closedBrowserSessions: string[]
  onCloseAllBrowserSessions: () => void
}): ExecutionRuntime {
  const soloExecutionService = {
    run: async (runInput: Parameters<SoloExecutionService['run']>[0]) => {
      input.agentRuns.push(runInput)
      return {
        status: 'completed',
        sourceSessionId: runInput.sourceSessionId,
      }
    },
  } as unknown as SoloExecutionService
  const browserRuntime = {
    closeSession: async (sessionId: string) => {
      input.closedBrowserSessions.push(sessionId)
    },
    closeAllSessions: input.onCloseAllBrowserSessions,
  } as unknown as ElectronBrowserRuntime
  const computerRuntime = {
    isReady: () => true,
  } as unknown as ComputerSidecarManager
  return {
    soloExecutionService,
    browserRuntime,
    computerRuntime,
  } as unknown as ExecutionRuntime
}

function createMemoryRuntime(): MemoryRuntime {
  const memoryDomainService = {
    recall: async () => [],
    getClaim: async () => null,
    getDiagnostics: async () => ({}),
    verifyTreeIntegrity: async () => ({}),
  } as unknown as MemoryDomain
  return { memoryDomainService }
}

function createWorkspaceRuntime(
  scopeRuns: Array<{ sessionId: string; resourceId: string }>
): WorkspaceRuntime {
  return {
    workspaceRootService: {
      getKnownActiveProjectRootPath: () => undefined,
      runWithRootOverride: async (
        sessionId: string,
        resourceId: string,
        action: () => Promise<unknown>
      ) => {
        scopeRuns.push({ sessionId, resourceId })
        return action()
      },
      runWithSessionContext: async (_sessionId: string, action: () => Promise<unknown>) => action(),
    },
    workspaceKernelRegistry: {
      getOrCreate: async () => undefined,
      getBridge: () => undefined,
    },
  } as unknown as WorkspaceRuntime
}

function createModelAdapterRegistry(): ModelAdapterRegistryPort {
  return {
    supportsProvider: (provider: string) => provider === 'openai',
    createLanguageModelFactory: () => {
      throw new Error('Language model construction is outside this readiness test')
    },
    createEmbeddingRequest: () => {
      throw new Error('Embedding construction is outside this readiness test')
    },
  } as unknown as ModelAdapterRegistryPort
}

function listStandardCapabilities(connection: ConnectedKernelDaemon): string[] {
  const capabilityIds = new Set(
    connection.handshake.modules.flatMap((module) =>
      module.provides.map((capability) => capability.id)
    )
  )
  return StandardSharedCapabilityIds.filter((capabilityId) => capabilityIds.has(capabilityId))
}

function assertStandardCapabilitiesReady(
  connection: ConnectedKernelDaemon,
  healthModules: readonly {
    id: string
    status: string
    health: { status: string }
  }[]
): void {
  for (const capabilityId of StandardSharedCapabilityIds) {
    const provider = connection.handshake.modules.find((module) =>
      module.provides.some((capability) => capability.id === capabilityId)
    )
    assert.ok(provider, `Missing standard capability ${capabilityId}`)
    const health = healthModules.find((module) => module.id === provider.id)
    assert.equal(health?.status, 'ready')
    assert.equal(health?.health.status, 'healthy')
  }
}
