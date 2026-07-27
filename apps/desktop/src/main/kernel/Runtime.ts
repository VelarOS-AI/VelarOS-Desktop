import {
  type AgentCapabilityExecutionContext,
  type AgentCapabilityRuntime,
  type AgentExecutionConfig,
  createAgentKernelModule,
  ExecutionEventBus,
  type SoloExecutionService,
} from '@velaros-ai/agent-runtime'
import { createBrowserKernelModule } from '@velaros-ai/browser-runtime'
import { createComputerKernelModule } from '@velaros-ai/computer-runtime'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  KernelClient,
  type KernelDaemonEndpointDescriptor,
  type KernelDaemonPaths,
} from '@velaros-ai/kernel-client'
import type { KernelPermissionBroker, KernelPermissionRequest } from '@velaros-ai/kernel-sdk'
import { createMemoryKernelModule } from '@velaros-ai/memory-adapter-kernel'
import {
  createModelKernelModule,
  type ModelAdapterRegistryPort,
} from '@velaros-ai/model-runtime'
import { createOfficeToolsKernelModule } from '@velaros-ai/office-tools'
import { createSystemToolsKernelModule } from '@velaros-ai/system-tools'
import { createWorkspaceKernelModule, type WorkspaceBridgeResolver } from '@velaros-ai/workspace'
import type { ModelMessage } from 'ai'
import { KernelLocalDaemon } from 'velaros-kernel/daemon'
import { KernelModuleHost } from 'velaros-kernel/host'
import { InProcessKernelTransport } from 'velaros-kernel/internal'
import { KernelService } from 'velaros-kernel/runtime'
import { z } from 'zod'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import { AgentPermissionPolicy } from '../agent/AgentPermissionPolicy'
import type { ExecutionRuntime, MemoryRuntime, WorkspaceRuntime } from '../bootstrap/RuntimeTypes'

const DesktopKernelVersion = '0.2.1'
const DesktopWorkspaceScopeOwner = 'velaros.desktop.workspace-scope'
const AgentExecutionEventType = 'velaros.agent.execution'

type KernelEventPublish = (type: string, payload: unknown) => Promise<void>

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

interface DesktopAgentExecutionSource {
  productId: string
  sessionId: string
  correlationId?: string
}

interface DesktopAgentExecuteInput {
  executionId: string
  source: DesktopAgentExecutionSource
  sourceScopeMetadata?: Record<string, unknown>
  messages: ModelMessage[]
  config: Pick<AgentExecutionConfig, 'modelSelection'>
}

const DesktopAgentModelSelectionSchema = z
  .object({
    provider: z.string().trim().min(1).max(128),
    model: z.string().trim().min(1).max(512),
    apiKey: z.string().max(16_384).optional(),
    baseURL: z.string().max(4_096).optional(),
  })
  .strict()

const DesktopAgentConfigSchema = z
  .object({
    modelSelection: DesktopAgentModelSelectionSchema,
  })
  .strict()

const DesktopAgentExecutionScopeSchema = z
  .object({
    resourceId: z.string().trim().min(1).max(4_096).optional(),
    surface: z
      .enum([WorkspaceSpaceKind.Project, WorkspaceSpaceKind.Browser, WorkspaceSpaceKind.System])
      .optional(),
  })
  .passthrough()

const DesktopAgentConfigObjectSchema = z.custom<Record<string, unknown>>(
  (input) => typeof input === 'object' && input !== null && !Array.isArray(input),
  { message: 'Desktop Agent config is invalid' }
)

function requireBoundedIdentifier(value: unknown, label: string, maxLength = 512): string {
  if (
    typeof value !== 'string' ||
    value.trim().length === 0 ||
    value !== value.trim() ||
    value.length > maxLength
  ) {
    throw new AppError('VALIDATION', `${label} is invalid`)
  }
  return value
}

function parseAgentMessages(value: unknown): ModelMessage[] {
  if (!Array.isArray(value) || value.length > 10_000) {
    throw new AppError('VALIDATION', 'Desktop Agent execution input is invalid')
  }
  return value as ModelMessage[]
}

function parseAgentConfig(value: unknown): Pick<AgentExecutionConfig, 'modelSelection'> {
  const configObject = DesktopAgentConfigObjectSchema.safeParse(value)
  if (!configObject.success) {
    throw new AppError('VALIDATION', 'Desktop Agent execution input is invalid')
  }
  if (
    'abortController' in configObject.data ||
    'execution' in configObject.data ||
    'sessionId' in configObject.data
  ) {
    throw new AppError('PERMISSION', 'Desktop Agent execution input cannot inject runtime state')
  }
  const parsedConfig = DesktopAgentConfigSchema.safeParse(configObject.data)
  if (!parsedConfig.success) {
    throw new AppError('VALIDATION', 'Desktop Agent execution input is invalid')
  }
  return parsedConfig.data
}

function parseSourceScopeMetadata(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined) return undefined
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length > 128
  ) {
    throw new AppError('VALIDATION', 'Desktop Agent execution scope metadata is invalid')
  }
  return value as Record<string, unknown>
}

/**
 * 稳定、产品无关的 Agent 传输信封。
 *
 * 产品身份、执行关联与不透明作用域元数据留在信封中；Agent 配置仍由注入的运行时解释。
 */
function parseAgentExecuteEnvelopeV1(record: Record<string, unknown>): DesktopAgentExecuteInput {
  const allowedKeys = new Set(['protocolVersion', 'execution', 'messages', 'config'])
  if (
    record.protocolVersion !== 1 ||
    Object.keys(record).some((key) => !allowedKeys.has(key)) ||
    typeof record.execution !== 'object' ||
    record.execution === null ||
    Array.isArray(record.execution)
  ) {
    throw new AppError('VALIDATION', 'Desktop Agent execution input is invalid')
  }
  const execution = record.execution as Record<string, unknown>
  const allowedExecutionKeys = new Set(['id', 'source', 'scopeMetadata'])
  if (
    Object.keys(execution).some((key) => !allowedExecutionKeys.has(key)) ||
    typeof execution.source !== 'object' ||
    execution.source === null ||
    Array.isArray(execution.source)
  ) {
    throw new AppError('VALIDATION', 'Desktop Agent execution input is invalid')
  }
  const source = execution.source as Record<string, unknown>
  const allowedSourceKeys = new Set(['productId', 'sessionId', 'correlationId'])
  if (Object.keys(source).some((key) => !allowedSourceKeys.has(key))) {
    throw new AppError('VALIDATION', 'Desktop Agent execution input is invalid')
  }

  const correlationId =
    source.correlationId === undefined
      ? undefined
      : requireBoundedIdentifier(source.correlationId, 'Agent source correlation id')
  const sourceScopeMetadata = parseSourceScopeMetadata(execution.scopeMetadata)
  return {
    executionId: requireBoundedIdentifier(execution.id, 'Agent execution id'),
    source: {
      productId: requireBoundedIdentifier(source.productId, 'Agent source product id', 128),
      sessionId: requireBoundedIdentifier(source.sessionId, 'Agent source session id'),
      ...(correlationId === undefined ? {} : { correlationId }),
    },
    ...(sourceScopeMetadata === undefined ? {} : { sourceScopeMetadata }),
    messages: parseAgentMessages(record.messages),
    config: parseAgentConfig(record.config),
  }
}

function parseDesktopAgentExecuteInput(input: unknown): DesktopAgentExecuteInput {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new AppError('VALIDATION', 'Desktop Agent execution input is invalid')
  }
  return parseAgentExecuteEnvelopeV1(input as Record<string, unknown>)
}

interface DesktopAgentExecutionScope {
  run<T>(
    sourceSessionId: string,
    sourceScopeMetadata: Record<string, unknown> | undefined,
    action: () => Promise<T>
  ): Promise<T>
}

function createDesktopAgentExecutionScope(
  workspaceRuntime: WorkspaceRuntime
): DesktopAgentExecutionScope {
  return {
    run: async (sourceSessionId, sourceScopeMetadata, action) => {
      const parsedScope = DesktopAgentExecutionScopeSchema.safeParse(sourceScopeMetadata ?? {})
      if (!parsedScope.success) {
        throw new AppError('VALIDATION', 'Desktop Agent execution scope metadata is invalid')
      }
      const surface = parsedScope.data.surface
      if (surface && getSpaceDescriptor(surface).binding === 'root') {
        const resourceId = parsedScope.data.resourceId
        if (!resourceId) {
          throw new AppError(
            'VALIDATION',
            'Project Agent execution requires scopeMetadata.resourceId'
          )
        }
        return workspaceRuntime.workspaceRootService.runWithRootOverride(
          sourceSessionId,
          resourceId,
          action
        )
      }
      return workspaceRuntime.workspaceRootService.runWithSessionContext(sourceSessionId, action)
    },
  }
}

class DesktopAgentCapabilityRuntime implements AgentCapabilityRuntime {
  private readonly log = Log.tag('DesktopAgentCapabilityRuntime')
  private readonly permissionPolicy = new AgentPermissionPolicy()

  public constructor(
    private readonly execution: SoloExecutionService,
    private readonly executionScope?: DesktopAgentExecutionScope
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
    const publish = (channel: 'agent' | 'state' | 'debug', payload: unknown): void => {
      publisher.enqueue(AgentExecutionEventType, {
        protocolVersion: 1,
        executionId: input.executionId,
        sourceProductId: input.source.productId,
        sourceSessionId: input.source.sessionId,
        ...(input.source.correlationId === undefined
          ? {}
          : { sessionCorrelationId: input.source.correlationId }),
        channel,
        payload,
      })
    }
    const events = new ExecutionEventBus({
      agent: (payload) => publish('agent', payload),
      state: (payload) => publish('state', payload),
      debug: (payload) => publish('debug', payload),
    })
    const scope = DesktopAgentExecutionScopeSchema.parse(input.sourceScopeMetadata ?? {})
    const config: AgentExecutionConfig = {
      ...input.config,
      scope: scope.surface ?? WorkspaceSpaceKind.System,
      agentSurfaceId: 'chat',
      grantedPermissions: this.permissionPolicy.resolveGrantedPermissions(),
      permissionConfirmationMode: 'standard-open',
      unattended: false,
    }
    const run = () =>
      this.execution.run({
        sourceSessionId: input.source.sessionId,
        sourceScopeMetadata: input.sourceScopeMetadata,
        messages: input.messages,
        config,
        abortSignal: context.signal,
        events,
      })
    try {
      return await (this.executionScope
        ? this.executionScope.run(input.source.sessionId, input.sourceScopeMetadata, run)
        : run())
    } finally {
      await publisher.closeAndDrain()
    }
  }
}

function createWorkspaceResolver(runtime: WorkspaceRuntime): WorkspaceBridgeResolver {
  return {
    async resolveBridge(scope, signal) {
      signal.throwIfAborted()
      if (
        scope === undefined ||
        scope.ownerModuleId !== DesktopWorkspaceScopeOwner ||
        scope.kind !== 'project'
      ) {
        throw new AppError('PERMISSION', 'Desktop workspace scope is invalid')
      }
      const rootPath = runtime.workspaceRootService.getKnownActiveProjectRootPath(scope.id)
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
  modelAdapterRegistry: ModelAdapterRegistryPort
  daemonPaths?: KernelDaemonPaths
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
          options.executionRuntime.soloExecutionService,
          createDesktopAgentExecutionScope(options.workspaceRuntime)
        ),
      }),
    ])
    this.service = new KernelService({
      host: this.host,
      kernelVersion: DesktopKernelVersion,
    })
    this.client = new KernelClient(new InProcessKernelTransport(this.service))
    this.daemon = new KernelLocalDaemon({
      service: this.service,
      ...(options.daemonPaths === undefined ? {} : { paths: options.daemonPaths }),
    })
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
  createDesktopAgentExecutionScope,
  DesktopAgentCapabilityRuntime,
  DesktopKernelRuntime,
  DesktopWorkspaceScopeOwner,
  OrderedKernelEventPublisher,
}
