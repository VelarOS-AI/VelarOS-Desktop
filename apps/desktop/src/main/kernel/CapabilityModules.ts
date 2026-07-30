// 域：Desktop 自持的能力模块（model / browser 两个 callable capability 的进程内注册）。
//
// **来历（决定了它长这样）**：这两块的实现本体原是 HostBridge 的 socket handler——Kernel 跑在
// 独立进程时，它需要回调宿主才能用到 model/browser。P3b 进程合一后 socket 信封整层退役，
// **handler 本体原样搬进这里包成 `defineKernelModule`**：operation 名、入参形状、权限元数据
// （如 `browser:control`）逐字保持不变。
//
// ## 关键不变量（改这些会破什么）
//  - **operation 面是契约**：mod 与 kernel-client 侧按名字调用；改名/改入参 = 破坏已发布的能力面。
//  - **权限元数据必须与实际副作用相称**：`getOperationMetadata` 返回的 permissions 是 broker
//    判定的唯一依据；漏声明 = 该操作实际不过门。
//  - **能力实现不认识 mod**：谁在调用由 broker 判定，本层只管做事——这里加 mod 白名单 = 把
//    授权逻辑复制成第二份。
//  - **缺席优于假成功**：宿主没有对应运行时（如 browser 未装配）时不注册该模块，让 broker
//    如实回 `unavailable`；注册一个恒抛的空壳会让调用方拿到「失败」而不是「没这能力」。
import { AppError } from '@velaros-ai/core/error'
import {
  createCapabilityToken,
  createKernelCallableCapability,
  defineKernelModule,
  type KernelCallableCapabilityService,
  type KernelModuleDefinition,
} from '@velaros-ai/core/kernel/abi'

/**
 * Desktop 自持的两个能力模块（model / browser）。
 *
 * 这两份实现本体原先住在 HostBridge 的 socket handler 里，供跨进程 Kernel sidecar 回调；
 * 进程拓扑判决（kernel-contract §15.2「HostBridge 自进程退役」）后桥没了，实现照旧——
 * 只是从 socket 信封换成进程内 module host 的 callable capability，operation 名与入参
 * 形状逐字保持，装了这两个能力的 mod 消费面不变。
 */

const DesktopCapabilityModuleApiVersion = 1
const DesktopCapabilityModuleVersion = '0.3.0'

/** 模型 provider 适配器查询能力。 */
const DesktopModelCapability =
  createCapabilityToken<KernelCallableCapabilityService>('velaros.model')

/** 浏览器页面控制能力。 */
const DesktopBrowserCapability =
  createCapabilityToken<KernelCallableCapabilityService>('velaros.browser')

interface DesktopModelCapabilityRegistry {
  supportsProvider(provider: string): boolean
}

interface DesktopBrowserCapabilityRuntime {
  openPage(sessionId: string, context: unknown, signal?: AbortSignal): Promise<unknown> | unknown
  navigatePage(
    sessionId: string,
    context: unknown,
    options: unknown,
    signal?: AbortSignal
  ): Promise<unknown> | unknown
  getPageState(sessionId: string, context: unknown, signal?: AbortSignal): Promise<unknown> | unknown
  closeSession(sessionId: string): Promise<unknown> | unknown
  closeAllSessions(): void
}

function readRecord(input: unknown, label: string): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new AppError('VALIDATION', `${label} is invalid`)
  }
  return input as Record<string, unknown>
}

function readRequiredString(
  record: Record<string, unknown>,
  key: string,
  label: string
): string {
  const value = record[key]
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new AppError('VALIDATION', `${label} is invalid`)
  }
  return value
}

function createModelCapabilityService(
  registry: DesktopModelCapabilityRegistry
): KernelCallableCapabilityService {
  return createKernelCallableCapability({
    supports_provider: {
      metadata: {
        permissions: [],
        reason: 'Check whether a model provider adapter is registered.',
      },
      invoke: (_scope, input) => {
        const record = readRecord(input, 'Model capability input')
        return registry.supportsProvider(
          readRequiredString(record, 'provider', 'Model capability input')
        )
      },
    },
  })
}

/** 站点上下文兼容读法：显式 context 优先，否则从平铺的 url/workspaceRoot 折。 */
function readBrowserSiteContext(record: Record<string, unknown>): unknown {
  if (typeof record.context === 'object' && record.context !== null) return record.context
  return {
    url: typeof record.url === 'string' ? record.url : 'about:blank',
    workspaceRoot: typeof record.workspaceRoot === 'string' ? record.workspaceRoot : '',
  }
}

function createBrowserCapabilityService(
  runtime: DesktopBrowserCapabilityRuntime
): KernelCallableCapabilityService {
  const browserControl = { permissions: ['browser:control'] } as const
  return createKernelCallableCapability({
    open_page: {
      metadata: browserControl,
      invoke: async (_scope, input, signal) => {
        const record = readRecord(input, 'Browser capability input')
        const sessionId = readRequiredString(record, 'sessionId', 'Browser capability input')
        await runtime.openPage(sessionId, readBrowserSiteContext(record), signal)
        return { opened: true, sessionId }
      },
    },
    navigate_page: {
      metadata: browserControl,
      invoke: async (_scope, input, signal) => {
        const record = readRecord(input, 'Browser capability input')
        const sessionId = readRequiredString(record, 'sessionId', 'Browser capability input')
        const url = readRequiredString(record, 'url', 'Browser navigate input')
        const options =
          typeof record.options === 'object' && record.options !== null
            ? (record.options as Record<string, unknown>)
            : {}
        const result = await runtime.navigatePage(
          sessionId,
          readBrowserSiteContext(record),
          { url, ...options },
          signal
        )
        return { sessionId, result }
      },
    },
    get_page_state: {
      metadata: browserControl,
      invoke: async (_scope, input, signal) => {
        const record = readRecord(input, 'Browser capability input')
        const sessionId = readRequiredString(record, 'sessionId', 'Browser capability input')
        const state = await runtime.getPageState(sessionId, readBrowserSiteContext(record), signal)
        return { sessionId, state }
      },
    },
    close_session: {
      metadata: browserControl,
      invoke: async (_scope, input) => {
        const record = readRecord(input, 'Browser capability input')
        const sessionId = readRequiredString(record, 'sessionId', 'Browser capability input')
        await runtime.closeSession(sessionId)
        return { closed: true, sessionId }
      },
    },
    close_all_sessions: {
      metadata: browserControl,
      invoke: () => {
        runtime.closeAllSessions()
        return { closed: true }
      },
    },
  })
}

function createDesktopModelKernelModule(
  registry: DesktopModelCapabilityRegistry
): KernelModuleDefinition {
  return defineKernelModule({
    manifest: {
      id: 'velaros.desktop.model',
      version: DesktopCapabilityModuleVersion,
      apiVersion: DesktopCapabilityModuleApiVersion,
      provides: [DesktopModelCapability],
      requires: [],
      optionalRequires: [],
      permissions: [],
      isolation: 'in-process',
    },
    activate(context) {
      context.registerService(DesktopModelCapability, createModelCapabilityService(registry))
    },
  })
}

function createDesktopBrowserKernelModule(
  runtime: DesktopBrowserCapabilityRuntime
): KernelModuleDefinition {
  return defineKernelModule({
    manifest: {
      id: 'velaros.desktop.browser',
      version: DesktopCapabilityModuleVersion,
      apiVersion: DesktopCapabilityModuleApiVersion,
      provides: [DesktopBrowserCapability],
      requires: [],
      optionalRequires: [],
      permissions: ['browser:control'],
      isolation: 'in-process',
    },
    activate(context) {
      context.registerService(DesktopBrowserCapability, createBrowserCapabilityService(runtime))
    },
  })
}

export {
  createDesktopBrowserKernelModule,
  createDesktopModelKernelModule,
  DesktopBrowserCapability,
  DesktopModelCapability,
}
export type { DesktopBrowserCapabilityRuntime, DesktopModelCapabilityRegistry }
