import { Log } from '@velaros-ai/core'
import {
  listRegisteredMemoryStoreBackends,
  mountMemoryAdapter,
  resolveMemoryDerivedIndexBackends,
  resolveMemoryStoreBackend,
} from '@velaros-ai/memory/adapter-kernel'
import {
  createLayeredMemoryStoreBackend,
  createMemoryTreeStoreBackend,
  isMemoryDerivedIndexBackend,
  type LayeredMemoryStoreBackend,
  type MemoryBackendDescriptor,
  type MemoryDerivedIndexBackend,
  resolveAuthorityEnumeration,
} from '@velaros-ai/memory/backend'
import { createMemoryFilesBackend, createNodeMemoryFilesIo } from '@velaros-ai/memory/files'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { resolveTurnContextSourceScopes } from '@shared/capabilities/DesktopTurnContextPolicy'

import type { ConfigService } from '../../config/Service'
import { resolveDesktopMemoryHostScope } from '../../memory/DesktopMemoryScope'
import { createDesktopMemoryFilesScopeRoots } from '../../memory/FilesScopeRoots'
import { createDesktopMemoryHostIdleSignal } from '../../memory/HostIdleSignal'
import {
  createDesktopMemoryStoreRegistry,
  createResolvedMemoryStorePort,
} from '../../memory/StoreRegistry'
import type { SessionMemoryCaptureStore } from '../../storage/chat/SessionMemoryCaptureStore'
import { storagePathService } from '../../storage/core/PathService'
import type { MemoryRuntime, WorkspaceRuntime } from '../RuntimeTypes'

const log = Log.tag('memory-store')

/** `mountMemoryAdapter` 的装配结果（capture 桥 / turn-context 源 / Dream 门面 / 记忆库服务）。 */
export type DesktopMemoryAdapter = ReturnType<typeof mountMemoryAdapter>

/** 记忆后端的装配读数：设置页「跑在哪个后端上 / 装了哪些 / 派生索引过期没」只读它。 */
export interface DesktopMemoryStoreAssembly {
  /** 权威层 + 派生层的叠加体；`descriptor.id` 就是权威层的 id（叠加不产生第三个身份）。 */
  readonly store: LayeredMemoryStoreBackend
  /** 本次装配在册的全部后端自述（含被优先序跳过的、含派生索引）。 */
  readonly registered: readonly MemoryBackendDescriptor[]
  /**
   * 权威层能不能被全量枚举 —— 也就是**派生索引重建可不可能**。
   *
   * 重建要把权威层从头读一遍（`MemoryAuthorityEnumeration`）；树后端没有这个端口，
   * 重建于是必定失败（包侧明确抛错，因为残缺索引比没有索引更坏）。把这件事提前告诉界面，
   * 是为了不给用户一个**按下去必然报错**的按钮。`memory-files` 结构上自带 `listAll`，
   * 权威层切到它之后这一位自然为真。
   */
  readonly canRebuildDerivedIndexes: boolean
}

/**
 * 记忆适配器唯一组装入口：三端口（capture 桥 / turn-context 源 memory.recall / Dream 调度门面）
 * 在此一处接线。kernel 对 @velaros-ai/memory 零 import——宿主只把领域服务 + 宿主空闲信号 + 配置/
 * 工作区读数端口递进适配器，散在三处的策略服务 new 由此收敛为一次 mount 调用。
 */
export function assembleMemoryAdapter(deps: {
  memoryRuntime: MemoryRuntime
  configService: ConfigService
  workspaceRuntime: WorkspaceRuntime
  /** 宿主自备的派生索引（如 BYOK 向量索引）；嵌入未配置时为空 = 派生层缺席。 */
  derivedIndexBackends?: readonly MemoryDerivedIndexBackend[]
  /** 逐会话的「自动记忆」覆盖账本；与四个类别开关求合取。 */
  sessionCaptureStore: SessionMemoryCaptureStore
}) {
  const { memoryRuntime, configService, workspaceRuntime } = deps
  const storeAssembly = assembleMemoryStore({
    memoryRuntime,
    configService,
    workspaceRuntime,
    derivedIndexBackends: deps.derivedIndexBackends ?? [],
  })

  const memoryAdapter = mountMemoryAdapter({
    domain: memoryRuntime.memoryDomainService,
    idleSignal: createDesktopMemoryHostIdleSignal(),
    store: storeAssembly.port,
    config: {
      isEnabled: () => configService.systemConfig.memory.enabled,
      isBackgroundGrowthEnabled: () => configService.systemConfig.memory.backgroundGrowthEnabled,
      allowBatteryGrowth: () => configService.systemConfig.memory.allowBatteryGrowth,
      isAutomaticDeepRecallEnabled: () =>
        configService.systemConfig.memory.automaticDeepRecallEnabled,
      isChatCaptureEnabled: () => configService.systemConfig.memory.capture.chat,
      isWorkspaceCaptureEnabled: () => configService.systemConfig.memory.capture.workspace,
      isComputerUseCaptureEnabled: () => configService.systemConfig.memory.capture.computerUse,
      isExecutionCaptureEnabled: () => configService.systemConfig.memory.capture.execution,
      // 会话级豁免与类别开关并列：类别开关答「这类事件记不记」，这一格答「这条会话记不记」。
      isSessionCaptureAllowed: (sessionId) => deps.sessionCaptureStore.isCaptureAllowed(sessionId),
    },
    hostContext: {
      // gate2 的 scopes 与 gate1 的空间白名单同底反查，避免两处各自硬编码漂移。
      turnContextScopes: resolveTurnContextSourceScopes('memory.recall'),
      resolveScope: ({ sessionId, workspaceRoot, contextId }) =>
        resolveDesktopMemoryHostScope({
          scope:
            contextId && Object.values(WorkspaceSpaceKind).includes(contextId as WorkspaceSpaceKind)
              ? (contextId as WorkspaceSpaceKind)
              : undefined,
          browserModeActive: workspaceRuntime.workspaceRootService.isBrowserModeActive(sessionId),
          browserSiteUrl:
            workspaceRuntime.workspaceRootService.getBrowserSiteContext(sessionId)?.url,
          activeProjectRoot:
            workspaceRoot ?? workspaceRuntime.workspaceRootService.getActiveRootPath(sessionId),
        }),
      environmentContextBlockOpenTag: '<environment-context>',
    },
  })
  return { memoryAdapter, memoryStore: storeAssembly.assembly }
}

/**
 * **分层装配**（§九 9.2「权威层恒在、派生层可摘」）。
 *
 * 三步，一步一条判决：
 *  1. 后端按 `velaros.memory.store.<id>` token 族注册进宿主表（零轴变更：与市场装的后端同一条路）；
 *  2. 权威层按 `systemConfig.memory.storeBackends` 优先序**单选**，一个都没起来就回落内置树后端
 *     ——记忆的真相层不允许缺席；
 *  3. 派生层按 `derivedIndexBackends` **多选可空**，叠加成一个后端交给适配器。
 *
 * **`derived: []` 与纯权威层逐字等价**：叠加体在没有派生索引时每个动词都是权威层的直转发
 * （包侧 `probe:vector` 锁了这条），所以开箱不装向量索引的用户拿到的行为与本批之前一模一样。
 *
 * 出厂权威层是 `files`（§九 9.6）；树后端仍然在册且**永远在册**——存量用户由配置迁移 002
 * 钉在它上面，树数据零删除零隐藏。两档同时注册，切换因此只是改一个 id，不动一个字节。
 */
function assembleMemoryStore(deps: {
  memoryRuntime: MemoryRuntime
  configService: ConfigService
  workspaceRuntime: WorkspaceRuntime
  derivedIndexBackends: readonly MemoryDerivedIndexBackend[]
}): {
  port: ReturnType<typeof createResolvedMemoryStorePort>
  assembly: DesktopMemoryStoreAssembly
} {
  const { memoryRuntime, configService, workspaceRuntime, derivedIndexBackends } = deps
  const memoryConfig = configService.systemConfig.memory

  // 内置树后端既是**在册的一档**（id `tree`），也是优先序全部落空时的兜底——同一个实例，
  // 不造第二个：两个包着同一个 domain 的后端对象会让「记忆跑在哪个后端上」有两个答案。
  const treeBackend = createMemoryTreeStoreBackend(memoryRuntime.memoryDomainService)
  // 文件后端（出厂权威层）：IO 与作用域根都由宿主注入，包内对 userData 与仓根零假设。
  // roots 传函数——项目/站点根随会话与导航变化，后端每次读写重新求值，不必重建。
  const filesBackend = createMemoryFilesBackend({
    io: createNodeMemoryFilesIo(),
    roots: createDesktopMemoryFilesScopeRoots(workspaceRuntime.workspaceRootService, {
      global: () => storagePathService.getMemoryAuthorityDir(),
      site: (origin) => storagePathService.getMemorySiteScopeDir(origin),
    }),
  })
  const registry = createDesktopMemoryStoreRegistry()
  registry.register(filesBackend)
  registry.register(treeBackend)
  for (const backend of derivedIndexBackends) registry.register(backend)

  // 权威层：优先序里首个**非派生索引**的在册后端胜出（角色门在包侧）。
  const authority =
    resolveMemoryStoreBackend({ registry, preference: memoryConfig.storeBackends }) ?? treeBackend
  const derived = resolveMemoryDerivedIndexBackends(
    registry,
    memoryConfig.derivedIndexBackends
  ).filter(isMemoryDerivedIndexBackend)

  const store = createLayeredMemoryStoreBackend({
    authority,
    derived,
    // 派生层出问题只是诊断：权威路径的返回值从不因此改变（包侧 bestEffort 已保证），
    // 宿主要做的只是让它可见——一个静默失灵的加速器比没有加速器更难查。
    onDerivedFailure: (failure) =>
      log.warn('memory_derived_index_failed', {
        backendId: failure.backendId,
        stage: failure.stage,
        error: failure.error instanceof Error ? failure.error.message : String(failure.error),
      }),
  })

  log.info('memory_store_assembled', {
    authority: authority.descriptor.id,
    derived: derived.map((index) => index.descriptor.id),
    preference: memoryConfig.storeBackends,
  })

  return {
    port: createResolvedMemoryStorePort(store),
    assembly: {
      store,
      registered: listRegisteredMemoryStoreBackends(registry, registry.backendIds),
      canRebuildDerivedIndexes: resolveAuthorityEnumeration(authority) !== undefined,
    },
  }
}
