import {
  type AgentCapabilityExecutionContext,
  type AgentCapabilityRuntime,
  createAgentKernelModule,
  ExecutionEventBus,
  type SoloExecutionService,
} from '@velaros-ai/agent-runtime'
import { createBrowserKernelModule } from '@velaros-ai/browser-runtime'
import { createComputerKernelModule } from '@velaros-ai/computer-runtime'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { AgentConfig } from '@velaros-ai/core/types'
import {
  KernelModuleHost,
} from '@velaros-ai/kernel-host'
import type {
  KernelPermissionBroker,
  KernelPermissionRequest,
} from '@velaros-ai/kernel-sdk'
import {
  InProcessKernelTransport,
  KernelClient,
  type KernelDaemonEndpointDescriptor,
  KernelLocalDaemon,
  KernelService,
} from '@velaros-ai/kernel-service'
import { createMemoryKernelModule } from '@velaros-ai/memory-adapter-kernel'
import { createModelKernelModule } from '@velaros-ai/model-runtime'
import { createOfficeToolsKernelModule } from '@velaros-ai/office-tools'
import { createSystemToolsKernelModule } from '@velaros-ai/system-tools'
import {
  createWorkspaceKernelModule,
  type WorkspaceBridgeResolver,
} from '@velaros-ai/workspace'
import type { ModelMessage } from 'ai'
import { z } from 'zod'

import type {
  ExecutionRuntime,
  MemoryRuntime,
  WorkspaceRuntime,
} from '../bootstrap/RuntimeTypes'

const DesktopKernelVersion = '0.2.1'
const DesktopWorkspaceScopeOwner = 'velaros.desktop.workspace-scope'
const AgentExecutionEventType = 'velaros.agent.execution'

/**
 * RPC clients are authenticated as the current OS user, but capability
 * permissions stay independently fail-closed. The initial Desktop policy only
 * exposes read/lifecycle operations plus the managed Agent entrypoint; direct
 * filesystem mutation, shell execution, screen capture, and input control are
 * intentionally unavailable over the generic RPC boundary.
 */
const rpcGrantedPermissions = new Set([
  'agent:execute',
  'browser:control',
  'fs:read',
  'memory:read',
])

class DesktopKernelPermissionBroker implements KernelPermissionBroker {
  public request(
    request: KernelPermissionRequest
  ): Promise<{ status: 'granted' } | { status: 'denied'; reason: string }> {
    if (rpcGrantedPermissions.has(request.permission)) return Promise.resolve({ status: 'granted' })
    return Promise.resolve({
      status: 'denied',
      reason: `Desktop RPC policy does not grant "${request.permission}"`,
    })
  }
}

interface DesktopAgentExecuteInput {
  sourceSessionId: string
  sourceWorkspaceContextId?: string
  messages: ModelMessage[]
  config: AgentConfig
}

const DesktopAgentConfigSchema = z.custom<AgentConfig>(
  (input) => {
    if (
      typeof input !== 'object'
      || input === null
      || Array.isArray(input)
    ) return false
    const record = input as Record<string, unknown>
    return (
      typeof record.provider === 'string'
      && record.provider.trim().length > 0
      && typeof record.model === 'string'
      && typeof record.apiKey === 'string'
      && typeof record.baseURL === 'string'
    )
  },
  { message: 'Desktop Agent config is invalid' }
)

function parseDesktopAgentExecuteInput(input: unknown): DesktopAgentExecuteInput {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new AppError('VALIDATION', 'Desktop Agent execution input is invalid')
  }
  const record = input as Record<string, unknown>
  const allowedKeys = new Set([
    'sourceSessionId',
    'sourceWorkspaceContextId',
    'messages',
    'config',
  ])
  if (Object.keys(record).some((key) => !allowedKeys.has(key))) {
    throw new AppError('VALIDATION', 'Desktop Agent execution input is invalid')
  }
  if (
    typeof record.sourceSessionId !== 'string'
    || record.sourceSessionId.trim().length === 0
    || record.sourceSessionId !== record.sourceSessionId.trim()
    || record.sourceSessionId.length > 512
    || !Array.isArray(record.messages)
    || record.messages.length > 10_000
  ) {
    throw new AppError('VALIDATION', 'Desktop Agent execution input is invalid')
  }
  const parsedConfig = DesktopAgentConfigSchema.safeParse(record.config)
  if (
    !parsedConfig.success
    || record.sourceWorkspaceContextId !== undefined
    && (
      typeof record.sourceWorkspaceContextId !== 'string'
      || record.sourceWorkspaceContextId.trim().length === 0
      || record.sourceWorkspaceContextId.length > 512
    )
  ) {
    throw new AppError('VALIDATION', 'Desktop Agent execution input is invalid')
  }
  const config = parsedConfig.data
  if (
    'abortController' in config
    || 'execution' in config
    || 'sessionId' in config
  ) {
    throw new AppError(
      'PERMISSION',
      'Desktop Agent execution input cannot inject runtime state'
    )
  }
  return {
    sourceSessionId: record.sourceSessionId,
    ...(record.sourceWorkspaceContextId === undefined
      ? {}
      : { sourceWorkspaceContextId: record.sourceWorkspaceContextId }),
    messages: record.messages as ModelMessage[],
    config,
  }
}

class DesktopAgentCapabilityRuntime implements AgentCapabilityRuntime {
  private readonly log = Log.tag('DesktopAgentCapabilityRuntime')

  public constructor(
    private readonly execution: SoloExecutionService
  ) {}

  public execute(
    _scope: unknown,
    rawInput: unknown,
    context: AgentCapabilityExecutionContext
  ): Promise<unknown> {
    const input = parseDesktopAgentExecuteInput(rawInput)
    const publish = (
      channel: 'agent' | 'state' | 'debug',
      payload: unknown
    ): void => {
      void context
        .publish(AgentExecutionEventType, {
          sourceSessionId: input.sourceSessionId,
          channel,
          payload,
        })
        .catch((error) => {
          this.log.debug('Kernel Agent event delivery failed', { error })
        })
    }
    const events = new ExecutionEventBus({
      agent: (payload) => publish('agent', payload),
      state: (payload) => publish('state', payload),
      debug: (payload) => publish('debug', payload),
    })
    return this.execution.run({
      sourceSessionId: input.sourceSessionId,
      sourceWorkspaceContextId: input.sourceWorkspaceContextId,
      messages: input.messages,
      config: input.config,
      abortSignal: context.signal,
      events,
    })
  }
}

function createWorkspaceResolver(
  runtime: WorkspaceRuntime
): WorkspaceBridgeResolver {
  return {
    async resolveBridge(scope, signal) {
      signal.throwIfAborted()
      if (
        scope === undefined
        || scope.ownerModuleId !== DesktopWorkspaceScopeOwner
        || scope.kind !== 'project'
      ) {
        throw new AppError('PERMISSION', 'Desktop workspace scope is invalid')
      }
      const rootPath =
        runtime.workspaceRootService.getKnownActiveProjectRootPath(scope.id)
      if (!rootPath) {
        throw new AppError('NOT_FOUND', 'Desktop workspace scope has no active project')
      }
      await runtime.workspaceKernelRegistry.getOrCreate(rootPath)
      signal.throwIfAborted()
      const bridge = runtime.workspaceKernelRegistry.getBridge(rootPath)
      if (!bridge) throw new AppError('NOT_FOUND', 'Desktop workspace bridge is unavailable')
      return bridge
    },
  }
}

interface CreateDesktopKernelRuntimeOptions {
  executionRuntime: ExecutionRuntime
  memoryRuntime: MemoryRuntime
  workspaceRuntime: WorkspaceRuntime
}

/**
 * Desktop's single Kernel composition root.
 *
 * Every capability adapter borrows the product runtime that already owns the
 * corresponding state. Starting the daemon therefore exposes one truth to
 * Workbench without constructing a second Browser, Computer, Workspace, or
 * Memory implementation.
 */
class DesktopKernelRuntime {
  private readonly host: KernelModuleHost
  private readonly service: KernelService
  private readonly daemon: KernelLocalDaemon
  public readonly client: KernelClient
  private descriptor?: KernelDaemonEndpointDescriptor
  private disposePromise?: Promise<void>

  public constructor(options: CreateDesktopKernelRuntimeOptions) {
    this.host = new KernelModuleHost({
      apiVersion: 1,
      permissionBroker: new DesktopKernelPermissionBroker(),
    })
    this.host.registerModules([
      createModelKernelModule(),
      createWorkspaceKernelModule({
        resolver: createWorkspaceResolver(options.workspaceRuntime),
      }),
      createComputerKernelModule({
        runtime: options.executionRuntime.computerRuntime,
      }),
      createBrowserKernelModule({
        runtime: options.executionRuntime.browserRuntime,
      }),
      createMemoryKernelModule({
        domain: options.memoryRuntime.memoryDomainService,
      }),
      // System and Office stay real injected modules, but their direct RPC
      // operation contexts remain fail-closed. Agent execution supplies the
      // per-turn approval and workspace context through its own typed ports.
      createSystemToolsKernelModule(),
      createOfficeToolsKernelModule(),
      createAgentKernelModule({
        runtime: new DesktopAgentCapabilityRuntime(
          options.executionRuntime.soloExecutionService
        ),
      }),
    ])
    this.service = new KernelService({
      host: this.host,
      kernelVersion: DesktopKernelVersion,
    })
    this.client = new KernelClient(new InProcessKernelTransport(this.service))
    this.daemon = new KernelLocalDaemon({ service: this.service })
  }

  public async start(): Promise<KernelDaemonEndpointDescriptor> {
    this.descriptor ??= await this.daemon.start()
    return this.descriptor
  }

  public getDescriptor(): KernelDaemonEndpointDescriptor | undefined {
    return this.descriptor
  }

  public dispose(): Promise<void> {
    this.disposePromise ??= this.disposeOnce()
    return this.disposePromise
  }

  private async disposeOnce(): Promise<void> {
    this.descriptor = undefined
    await this.client.dispose()
    await this.daemon.dispose()
  }
}

export {
  AgentExecutionEventType,
  DesktopKernelRuntime,
  DesktopWorkspaceScopeOwner,
}
