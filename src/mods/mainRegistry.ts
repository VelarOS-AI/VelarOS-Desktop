import { AppError } from '@velaros-ai/core/error'
import type {
  KernelCallableCapabilityService,
  KernelModuleDefinition,
  KernelStateStore,
} from '@velaros-ai/kernel/contracts/abi'
import {
  createCapabilityToken,
  defineKernelModule,
  KernelModuleApiVersion,
} from '@velaros-ai/kernel/contracts/abi'

import type { ServiceBundle } from '../main/platform/bootstrap/assembly/RuntimeTypes'
import type { IpcAdapter } from '../main/platform/adapters/ipc'

type MaybePromise<T> = T | Promise<T>

/**
 * Desktop main 进程允许执行的 Mod 来源闭集。
 *
 * 这里没有 marketplace/user-imported：磁盘 `.velarmod` 只能贡献声明式能力与受控 renderer
 * 载荷，不能借 main contribution 获得任意 Node/Electron 代码执行权。local-dev 也必须先由
 * Desktop 开发构建显式编译进本注册表，再由宿主信任策略决定是否启用。
 */
export type DesktopModExecutableMainTrust = 'bundled-official' | 'local-dev'

/** 已有 ServiceBundle 之上的窄初始化点；新增真正服务仍由组合根显式拥有。 */
export interface DesktopModMainServiceRegistration {
  readonly id: string
  readonly initialize: (services: ServiceBundle) => MaybePromise<void>
  readonly dispose?: (services: ServiceBundle) => MaybePromise<void>
}

/** 一个 Mod 可贡献零到多个 IPC adapter；channel 仍由 adapter 自己拥有。 */
export interface DesktopModMainIpcRegistration {
  readonly id: string
  readonly create: (services: ServiceBundle) => Nullable<IpcAdapter>
}

/** Mod 启停/卸载时需要跟随的 main 资源，不与应用全局生命周期混成一张表。 */
export interface DesktopModMainLifecycleRegistration {
  readonly id: string
  readonly onActivated?: (services: ServiceBundle) => MaybePromise<void>
  readonly onDisabled?: (services: ServiceBundle) => MaybePromise<void>
  readonly onUninstalled?: (services: ServiceBundle) => MaybePromise<void>
}

/** 交给唯一 Kernel module host 的定义工厂；本注册表不自行启动第二套 host。 */
export interface DesktopModMainKernelModuleRegistration {
  readonly id: string
  readonly create: (services: ServiceBundle) => KernelModuleDefinition
}

/** 壳公开 capability 的显式工厂；最终注册与权限判定仍走 Kernel capability broker。 */
export interface DesktopModCapabilityFactoryContext {
  /** capability 所属 Mod，由宿主 catalog 盖章。 */
  readonly modId: string
  /** 实际 Kernel module id；状态 namespace 与生命周期都绑定到它。 */
  readonly moduleId: string
  readonly state: KernelStateStore
  readonly signal: AbortSignal
}

export interface DesktopModMainCapabilityRegistration {
  readonly id: string
  readonly version: string
  /** 该 capability 所有 operation 可能申请的权限上界；Kernel module manifest 会据此 fail-closed。 */
  readonly permissions: readonly string[]
  /**
   * 允许本 Mod 自己的原生 renderer 页面调用的 operation 闭集。
   *
   * 缺省为空；声明不会把能力公开给其他 Mod，也不会跳过 operation metadata 与权限判定。
   */
  readonly rendererOperations?: readonly string[]
  readonly create: (
    services: ServiceBundle,
    context: DesktopModCapabilityFactoryContext
  ) => KernelCallableCapabilityService
}

/**
 * 每个官方 Mod 的同形 main contribution。
 *
 * 五个轴都必须出现；没有贡献就给空数组。这样“尚未接线”和“作者忘了声明”不会被混成
 * `undefined`，后续 Composition 收编 service/lifecycle/kernel/capability 时也无需再发明第二种形状。
 */
export interface DesktopModMainContribution {
  readonly modId: string
  readonly trust: DesktopModExecutableMainTrust
  readonly services: readonly DesktopModMainServiceRegistration[]
  readonly ipc: readonly DesktopModMainIpcRegistration[]
  readonly lifecycle: readonly DesktopModMainLifecycleRegistration[]
  readonly kernelModules: readonly DesktopModMainKernelModuleRegistration[]
  readonly capabilities: readonly DesktopModMainCapabilityRegistration[]
}

export interface DesktopModMainTrustPolicy {
  readonly allowedTrusts: readonly DesktopModExecutableMainTrust[]
}

export interface DesktopModMainServiceInitializers {
  initialize(): Promise<void>
  dispose(): Promise<void>
}

export interface DesktopModMainLifecycleDispatcher {
  onActivated(modId: string): Promise<void>
  onDisabled(modId: string): Promise<void>
  onUninstalled(modId: string): Promise<void>
}

/** 正式 Desktop 只执行随产品编译的官方 main contribution。 */
export const BundledDesktopModMainTrustPolicy: DesktopModMainTrustPolicy = Object.freeze({
  allowedTrusts: Object.freeze(['bundled-official'] as const),
})

/** 开发构建可显式采用；仍只覆盖编译期登记的 local-dev contribution。 */
export const DevelopmentDesktopModMainTrustPolicy: DesktopModMainTrustPolicy = Object.freeze({
  allowedTrusts: Object.freeze(['bundled-official', 'local-dev'] as const),
})

type RegistrationAxis = 'services' | 'ipc' | 'lifecycle' | 'kernelModules' | 'capabilities'

function assertUniqueRegistrationIds(
  contribution: DesktopModMainContribution,
  axis: RegistrationAxis
): void {
  const seen = new Set<string>()
  for (const registration of contribution[axis]) {
    const id = registration.id.trim()
    if (!id)
      throw new AppError(
        'VALIDATION',
        `Desktop Mod ${contribution.modId} 的 main.${axis} 含空 id。`
      )
    if (seen.has(id))
      throw new AppError(
        'VALIDATION',
        `Desktop Mod ${contribution.modId} 的 main.${axis} 重复注册 ${id}。`
      )
    seen.add(id)
  }
}

/** 定义时即检查同一 Mod 内各轴主键，避免启动后才撞 IPC/channel owner。 */
export function defineDesktopModMainContribution<T extends DesktopModMainContribution>(
  contribution: T
): T {
  if (!contribution.modId.trim())
    throw new AppError('VALIDATION', 'Desktop Mod main contribution 缺少 modId。')
  assertUniqueRegistrationIds(contribution, 'services')
  assertUniqueRegistrationIds(contribution, 'ipc')
  assertUniqueRegistrationIds(contribution, 'lifecycle')
  assertUniqueRegistrationIds(contribution, 'kernelModules')
  assertUniqueRegistrationIds(contribution, 'capabilities')
  for (const capability of contribution.capabilities) {
    if (!capability.version.trim())
      throw new AppError(
        'VALIDATION',
        `Desktop Mod ${contribution.modId} 的 main.capabilities.${capability.id} 缺少 version。`
      )
    if (
      capability.permissions.some((permission) => !permission.trim()) ||
      new Set(capability.permissions).size !== capability.permissions.length
    )
      throw new AppError(
        'VALIDATION',
        `Desktop Mod ${contribution.modId} 的 main.capabilities.${capability.id} 权限声明非法。`
      )
    const rendererOperations = capability.rendererOperations ?? []
    if (
      rendererOperations.some((operation) => !operation.trim()) ||
      new Set(rendererOperations).size !== rendererOperations.length
    )
      throw new AppError(
        'VALIDATION',
        `Desktop Mod ${contribution.modId} 的 main.capabilities.${capability.id} rendererOperations 声明非法。`
      )
  }
  return contribution
}

function selectTrustedMainContributions(
  contributions: readonly DesktopModMainContribution[],
  policy: DesktopModMainTrustPolicy
): readonly DesktopModMainContribution[] {
  const allowed = new Set(policy.allowedTrusts)
  const selected = contributions.filter((contribution) => allowed.has(contribution.trust))
  const modIds = new Set<string>()
  for (const contribution of selected) {
    if (modIds.has(contribution.modId))
      throw new AppError('VALIDATION', `Desktop Mod main catalog 重复登记 ${contribution.modId}。`)
    modIds.add(contribution.modId)
  }
  return selected
}

function claimRegistrationId(
  owners: Map<string, string>,
  axis: RegistrationAxis,
  registrationId: string,
  modId: string
): void {
  const previousOwner = owners.get(registrationId)
  if (previousOwner)
    throw new AppError(
      'VALIDATION',
      `Desktop Mod main.${axis}「${registrationId}」同时由 ${previousOwner} 与 ${modId} 注册。`
    )
  owners.set(registrationId, modId)
}

/**
 * service 初始化点的统一物化入口。
 *
 * 初始化严格按 catalog 顺序；中途失败会逆序回滚已经完成的项。dispose 也保持逆序，避免上游服务
 * 先于依赖方退出。当前各 Mod 可为空，Composition 收编时只需要调用这一个控制器。
 */
export function createDesktopModMainServiceInitializers(input: {
  readonly contributions: readonly DesktopModMainContribution[]
  readonly services: ServiceBundle
  readonly trustPolicy: DesktopModMainTrustPolicy
}): DesktopModMainServiceInitializers {
  const registrations = selectTrustedMainContributions(
    input.contributions,
    input.trustPolicy
  ).flatMap((contribution) =>
    contribution.services.map((registration) => ({ contribution, registration }))
  )
  const owners = new Map<string, string>()
  for (const { contribution, registration } of registrations)
    claimRegistrationId(owners, 'services', registration.id, contribution.modId)

  const initialized: Array<(typeof registrations)[number]> = []
  return {
    async initialize(): Promise<void> {
      for (const item of registrations) {
        try {
          await item.registration.initialize(input.services)
          initialized.push(item)
        } catch (error) {
          for (const completed of initialized.splice(0).reverse())
            await completed.registration.dispose?.(input.services)
          throw error
        }
      }
    },
    async dispose(): Promise<void> {
      for (const item of initialized.splice(0).reverse())
        await item.registration.dispose?.(input.services)
    },
  }
}

/** 统一产出 Kernel module definition；实际 register/start 仍由唯一 Composition/Kernel host 执行。 */
export function createDesktopModMainKernelModules(input: {
  readonly contributions: readonly DesktopModMainContribution[]
  readonly services: ServiceBundle
  readonly trustPolicy: DesktopModMainTrustPolicy
}): KernelModuleDefinition[] {
  const owners = new Map<string, string>()
  const modules: KernelModuleDefinition[] = []
  for (const contribution of selectTrustedMainContributions(
    input.contributions,
    input.trustPolicy
  )) {
    for (const registration of contribution.kernelModules) {
      claimRegistrationId(owners, 'kernelModules', registration.id, contribution.modId)
      const module = registration.create(input.services)
      if (module.manifest.id !== registration.id)
        throw new AppError(
          'VALIDATION',
          `Desktop Mod ${contribution.modId} 的 Kernel module 注册 id ${registration.id} 与 manifest.id ${module.manifest.id} 不一致。`
        )
      modules.push(module)
    }
  }
  return modules
}

/**
 * 把 capability 快捷注册轴收敛成普通 Kernel module definition。
 *
 * 这样它不会形成第二套能力注册表：最终仍由唯一 Kernel host 注册 service、执行权限检查与审计。
 */
export function createDesktopModMainCapabilities(input: {
  readonly contributions: readonly DesktopModMainContribution[]
  readonly services: ServiceBundle
  readonly trustPolicy: DesktopModMainTrustPolicy
}): KernelModuleDefinition[] {
  const owners = new Map<string, string>()
  const modules: KernelModuleDefinition[] = []
  for (const contribution of selectTrustedMainContributions(
    input.contributions,
    input.trustPolicy
  )) {
    for (const registration of contribution.capabilities) {
      claimRegistrationId(owners, 'capabilities', registration.id, contribution.modId)
      const moduleId = `${contribution.modId}.capability.${registration.id}`
      const token = createCapabilityToken<KernelCallableCapabilityService>(
        registration.id,
        registration.version
      )
      modules.push(
        defineKernelModule({
          manifest: {
            id: moduleId,
            version: registration.version,
            apiVersion: KernelModuleApiVersion,
            provides: [token],
            requires: [],
            optionalRequires: [],
            permissions: registration.permissions,
            isolation: 'in-process',
          },
          activate: (context) => {
            context.registerService(
              token,
              registration.create(input.services, {
                modId: contribution.modId,
                moduleId,
                state: context.state,
                signal: context.signal,
              })
            )
          },
        })
      )
    }
  }
  return modules
}

export interface DesktopModContributedPublicCapabilityOperation {
  /** 非空：只有同一个 owner Mod 的页面可以走这条 renderer 操作。 */
  readonly ownerModId: string
}

/**
 * 从可信编译期 main contribution 生成 renderer 能力闭集。
 *
 * 这只是“可寻址”声明；调用时仍须经过激活态、能力元数据、manifest 权限、Ring 0 与审计。
 */
export function createDesktopModContributedPublicCapabilityResolver(input: {
  readonly contributions: readonly DesktopModMainContribution[]
  readonly trustPolicy: DesktopModMainTrustPolicy
}): (
  capabilityId: string,
  operation: string
) => Nullable<DesktopModContributedPublicCapabilityOperation> {
  const operations = new Map<string, DesktopModContributedPublicCapabilityOperation>()
  for (const contribution of selectTrustedMainContributions(
    input.contributions,
    input.trustPolicy
  )) {
    for (const capability of contribution.capabilities) {
      for (const operation of capability.rendererOperations ?? []) {
        const key = `${capability.id}\u0000${operation}`
        if (operations.has(key))
          throw new AppError(
            'VALIDATION',
            `Desktop Mod renderer capability operation 重复登记：${capability.id}.${operation}`
          )
        operations.set(key, Object.freeze({ ownerModId: contribution.modId }))
      }
    }
  }
  return (capabilityId, operation) =>
    operations.get(`${capabilityId}\u0000${operation}`) ?? null
}

/**
 * ModService lifecycle 回调的统一 dispatcher。
 *
 * dispatcher 只派发目标 mod 自己的声明，不会因一个 Mod 启停而重放整张表。宿主级收尾（例如撤销
 * 权限账本）继续由 Composition 与本 dispatcher 组合，不塞进任何具体 Mod。
 */
export function createDesktopModMainLifecycleDispatcher(input: {
  readonly contributions: readonly DesktopModMainContribution[]
  readonly services: ServiceBundle
  readonly trustPolicy: DesktopModMainTrustPolicy
}): DesktopModMainLifecycleDispatcher {
  const selected = selectTrustedMainContributions(input.contributions, input.trustPolicy)
  const registrationsByModId = new Map<string, readonly DesktopModMainLifecycleRegistration[]>()
  const owners = new Map<string, string>()
  for (const contribution of selected) {
    for (const registration of contribution.lifecycle)
      claimRegistrationId(owners, 'lifecycle', registration.id, contribution.modId)
    registrationsByModId.set(contribution.modId, contribution.lifecycle)
  }

  async function dispatch(
    modId: string,
    callback: keyof Pick<
      DesktopModMainLifecycleRegistration,
      'onActivated' | 'onDisabled' | 'onUninstalled'
    >
  ): Promise<void> {
    for (const registration of registrationsByModId.get(modId) ?? [])
      await registration[callback]?.(input.services)
  }

  return {
    onActivated: (modId) => dispatch(modId, 'onActivated'),
    onDisabled: (modId) => dispatch(modId, 'onDisabled'),
    onUninstalled: (modId) => dispatch(modId, 'onUninstalled'),
  }
}

/**
 * main catalog 的 IPC 唯一物化入口。
 *
 * 只消费静态贡献对象，不读取 pack `module.entry`，因此外部 `.velarmod` 无法把任意 main 工厂
 * 塞进来。跨 Mod registration id 冲突直接拒绝，不按目录顺序猜 owner。
 */
export function createDesktopModMainIpcAdapters(input: {
  readonly contributions: readonly DesktopModMainContribution[]
  readonly services: ServiceBundle
  readonly trustPolicy: DesktopModMainTrustPolicy
}): IpcAdapter[] {
  const registrations = selectTrustedMainContributions(
    input.contributions,
    input.trustPolicy
  ).flatMap((contribution) =>
    contribution.ipc.map((registration) => ({ contribution, registration }))
  )
  const owners = new Map<string, string>()
  const adapters: IpcAdapter[] = []

  for (const { contribution, registration } of registrations) {
    claimRegistrationId(owners, 'ipc', registration.id, contribution.modId)
    const adapter = registration.create(input.services)
    if (adapter) adapters.push(adapter)
  }

  return adapters
}
