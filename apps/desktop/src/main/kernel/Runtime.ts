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
import {
  createModelKernelModule,
  type ModelAdapterRegistry,
} from '@velaros-ai/model-runtime'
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

type KernelEventPublish = (
  type: string,
  payload: unknown
) => Promise<void>

/**
 * 保持 Agent 同步事件总线不受异步订阅者背压，同时为 Kernel 能力提供真实的结束边界。
 *
 * 所有通道共用一条 Promise 尾链，因此跨通道顺序不会漂移。单个订阅者失败会被记录并在该项
 * 截止，已入队事件继续排空且不会产生未处理拒绝；关闭后拒绝迟到生产者并等待已接收队列。
 */
class OrderedKernelEventPublisher {
  private tail: Promise<void> = Promise.resolve()
  private accepting = true
  private drainPromise?: Promise<void>

  public constructor(
    private readonly publish: KernelEventPublish,
    private readonly onDeliveryError: (error: unknown) => void
  ) {}

  public enqueue(type: string, payload: unknown): void {
    if (!this.accepting) return
    this.tail = this.tail
      .then(() => this.publish(type, payload))
      .catch((error) => {
        try {
          this.onDeliveryError(error)
        } catch {
          // 事件诊断本身不得破坏能力结束边界。
        }
      })
  }

  public closeAndDrain(): Promise<void> {
    this.accepting = false
    this.drainPromise ??= this.tail
    return this.drainPromise
  }
}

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

  public async execute(
    _scope: unknown,
    rawInput: unknown,
    context: AgentCapabilityExecutionContext
  ): Promise<unknown> {
    const input = parseDesktopAgentExecuteInput(rawInput)
    const publisher = new OrderedKernelEventPublisher(
      (type, payload) => context.publish(type, payload),
      (error) => {
        this.log.debug('Kernel Agent event delivery failed', { error })
      }
    )
    const publish = (
      channel: 'agent' | 'state' | 'debug',
      payload: unknown
    ): void => {
      publisher.enqueue(
        AgentExecutionEventType,
        {
          sourceSessionId: input.sourceSessionId,
          channel,
          payload,
        }
      )
    }
    const events = new ExecutionEventBus({
      agent: (payload) => publish('agent', payload),
      state: (payload) => publish('state', payload),
      debug: (payload) => publish('debug', payload),
    })
    try {
      return await this.execution.run({
        sourceSessionId: input.sourceSessionId,
        sourceWorkspaceContextId: input.sourceWorkspaceContextId,
        messages: input.messages,
        config: input.config,
        abortSignal: context.signal,
        events,
      })
    } finally {
      await publisher.closeAndDrain()
    }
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
  modelAdapterRegistry: ModelAdapterRegistry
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
      createModelKernelModule({ registry: options.modelAdapterRegistry }),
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
  DesktopAgentCapabilityRuntime,
  DesktopKernelRuntime,
  DesktopWorkspaceScopeOwner,
  OrderedKernelEventPublisher,
}
