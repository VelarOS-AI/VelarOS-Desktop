import type {
  KernelCallableCapabilityService,
  KernelPermissionDecision,
} from '@velaros-ai/kernel/contracts/abi'

import type { ModCapabilityInvocationRequest, ModCapabilityInvocationResult } from '@velaros/ipc'

/**
 * `invoke-capability` 意图的**唯一出口**（蓝图 §十 10.4 第三条意图 + 裁决 9 的 Ring 0 铁律）。
 *
 * 一条链，没有旁路：
 *
 * ```
 * 渲染层意图 → IPC → 发起方回查(激活态) → 能力解析(getCapability)
 *            → 操作元数据(未知操作即拒) → Ring 0 permission broker(默认 deny) → invoke → 审计
 * ```
 *
 * 三条设计约束：
 *  1. **纯函数 + 注入端口**：本文件零 Electron、零 kernel 实例——四个端口全由装配层注入，
 *     构造级探针因此可以直驱整条判定链（含默认 deny 与未注册能力两条 fail-closed 分支）；
 *  2. **渲染层身份只是审计线索**：`origin.modId` 由渲染层带上来，主进程**不拿它当许可证**，
 *     而是回查激活表——渲染层能声明的东西，主进程一律重判一遍；
 *  3. **每个终态都留审计**：`granted` 与四种拒绝各一条记录。「哪些副作用可能发生」必须可枚举，
 *     否则权限门就只是个装饰。
 */

/** 一条审计记录：谁、调了什么、判成了什么。 */
interface ModCapabilityAuditEntry {
  capabilityId: string
  operation: string
  modId: string
  contributionId: string
  decision: ModCapabilityInvocationResult['status']
  reason: Nullable<string>
  /** 本次调用实际过了哪些权限位（空数组 = 该操作零权限声明）。 */
  permissions: readonly string[]
}

/** 发起方回查结果：激活态 mod 的最小事实。 */
interface ModCapabilityOriginFacts {
  /** 该 mod 当前是否处于激活态（active / partial）。 */
  active: boolean
  trust: string
  /** 导入或内置信封中 `module.permissions` 的宿主盖章投影。 */
  declaredPermissions: readonly string[]
}

export interface ModCapabilityBrokerPorts {
  acquireOriginLease(modId: string): Nullable<ModCapabilityOriginLease>
  acquirePermissionLease(modId: string, permission: string): { isCurrent(): boolean }
  /** 能力解析：进程内 Kernel 的服务注册表查询；未注册返回 null。 */
  resolveCapability(capabilityId: string): Nullable<KernelCallableCapabilityService>
  /**
   * Ring 0 权限判定。
   *
   * 实现必须是 `KernelModuleHost.requestCapabilityPermission`（宿主默认 `DenyAllKernelPermissionBroker`），
   * **不许**在这里塞一个「先放行再说」的临时实现——那等于把默认 deny 改成默认 allow。
   */
  requestPermission(
    capabilityId: string,
    request: { permission: string; reason?: string; details?: Readonly<Record<string, unknown>> },
    /**
     * 本次调用**代表谁**——已过激活态回查的发起 mod。
     *
     * 不传的话，Kernel 只能按能力**提供方**的 moduleId 记账：mod A 批准之后，任何调同一个
     * 提供方的 mod B 都会静默复用那张批准，「批准不跨 mod 泛化」这条不变量在装配上直接失效。
     * 这里传的是主进程回查过的身份，不是渲染层自报的那个。
     */
    attribution: { readonly callerModuleId: string }
  ): Promise<KernelPermissionDecision>
  /** 发起 mod 的激活态回查。 */
  resolveOrigin(modId: string): Promise<Nullable<ModCapabilityOriginFacts>>
  /** 可信编译期 Mod 显式声明给自己 renderer 的 operation；缺省无动态公开面。 */
  resolveContributedPublicOperation?: (
    capabilityId: string,
    operation: string
  ) => Nullable<{ readonly ownerModId: string }>
  audit(entry: ModCapabilityAuditEntry): void
}

export interface ModCapabilityOriginLease {
  readonly signal: AbortSignal
  isCurrent(): boolean
}

/** 单次调用的墙钟上限：能力实现挂住不许把渲染层的按钮永远吊在那里。 */
const ModCapabilityInvocationTimeoutMs = 30_000

/**
 * Desktop v1 明确承诺给 Mod 壳贡献调用的 capability/operation 闭集。
 *
 * Kernel 内部注册表会继续增长；若直接把“当前能 resolve 的一切”都视为 Mod API，新模块一注册就会
 * 被外部 Mod 自动发现。新增公开操作必须在这里显式登记并补权限、输入与审计测试。
 */
const DesktopPublicModCapabilityOperations: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    'velaros.model': Object.freeze(['supports_provider']),
    'velaros.browser': Object.freeze(['close_session', 'close_all_sessions']),
    'velaros.agent': Object.freeze(['health', 'execute']),
  })

function resolveDesktopPublicModCapabilityOperation(
  capabilityId: string,
  operation: string,
  ports: ModCapabilityBrokerPorts
): Nullable<{ readonly ownerModId: Nullable<string> }> {
  if (DesktopPublicModCapabilityOperations[capabilityId]?.includes(operation))
    return { ownerModId: null }
  return ports.resolveContributedPublicOperation?.(capabilityId, operation) ?? null
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 能力调用。
 *
 * 返回值恒是四态之一，**从不抛**：调用方是 IPC 边界，抛出去只会变成一个没有判定语义的
 * 「IPC 失败」，而 mod 作者需要知道自己是被拒了、还是这个宿主没这个能力。
 */
export async function invokeModCapability(
  request: ModCapabilityInvocationRequest,
  ports: ModCapabilityBrokerPorts
): Promise<ModCapabilityInvocationResult> {
  const capabilityId = request.capabilityId.trim()
  const operation = request.operation.trim()
  const modId = request.modId.trim()
  const contributionId = request.contributionId.trim()
  const finish = (
    result: ModCapabilityInvocationResult,
    permissions: readonly string[] = []
  ): ModCapabilityInvocationResult => {
    ports.audit({
      capabilityId,
      operation,
      modId,
      contributionId,
      decision: result.status,
      reason: result.status === 'ok' ? null : result.reason,
      permissions,
    })
    return result
  }

  if (capabilityId.length === 0 || operation.length === 0)
    return finish({
      status: 'denied',
      reason: 'invoke-capability 缺少 capabilityId / operation',
    })
  // 壳自身的内置贡献走 builtin-callback，不经这条总线；没有 mod 身份就没有可审计的发起方。
  if (modId.length === 0) return finish({ status: 'denied', reason: '能力调用必须带发起 mod 身份' })
  if (request.input !== undefined && !isPlainRecord(request.input))
    return finish({
      status: 'denied',
      reason: 'invoke-capability 的 input 必须是对象',
    })

  const lease = ports.acquireOriginLease(modId)
  const origin = await ports.resolveOrigin(modId)
  // 停用 / 卸载后残留的界面仍可能派发意图——激活态是调用资格的一部分，不只是渲染条件。
  if (!origin?.active || !lease?.isCurrent())
    return finish({
      status: 'denied',
      reason: `mod「${modId}」不在激活列表内，能力调用已拒绝`,
    })

  const publicOperation = resolveDesktopPublicModCapabilityOperation(capabilityId, operation, ports)
  if (!publicOperation)
    return finish({
      status: 'unavailable',
      reason: `能力操作「${capabilityId}.${operation}」不是 Desktop v1 公开的 Mod API`,
    })
  if (publicOperation.ownerModId && publicOperation.ownerModId !== modId)
    return finish({
      status: 'unavailable',
      reason: `能力操作「${capabilityId}.${operation}」不对 mod「${modId}」公开`,
    })

  const capability = ports.resolveCapability(capabilityId)
  if (!capability)
    return finish({
      status: 'unavailable',
      reason: `能力「${capabilityId}」在当前宿主没有活跃提供者`,
    })

  // 未知操作在**申请权限之前**就拒：让权限门去判一个不存在的操作，等于让它替我们猜语义。
  const metadata = capability.getOperationMetadata(operation)
  if (!metadata)
    return finish({
      status: 'unavailable',
      reason: `能力「${capabilityId}」没有操作「${operation}」`,
    })

  const permissions = metadata.permissions
  const permissionLeases = permissions.map((permission) =>
    ports.acquirePermissionLease(modId, permission)
  )
  const isCurrent = () =>
    lease.isCurrent() && permissionLeases.every((permissionLease) => permissionLease.isCurrent())
  const declaredPermissions = new Set(origin.declaredPermissions)
  const undeclaredPermissions = permissions.filter(
    (permission) => !declaredPermissions.has(permission)
  )
  if (undeclaredPermissions.length > 0)
    return finish(
      {
        status: 'denied',
        reason: `mod「${modId}」未在 manifest 声明权限「${undeclaredPermissions.join(', ')}」`,
      },
      permissions
    )
  for (const permission of permissions) {
    const decision = await ports.requestPermission(
      capabilityId,
      {
        permission,
        reason: `mod「${modId}」的壳 UI 贡献请求 ${capabilityId}.${operation}`,
        details: { modId, contributionId, operation, trust: origin.trust },
      },
      // `modId` 到这一步已过 `resolveOrigin` 的激活态回查，是主进程认定的身份，不是渲染层自报值。
      { callerModuleId: modId }
    )
    if (decision.status === 'denied')
      return finish({ status: 'denied', reason: decision.reason }, permissions)
    if (!isCurrent())
      return finish(
        { status: 'denied', reason: 'Mod lifecycle changed during permission approval' },
        permissions
      )
  }

  if (!isCurrent())
    return finish(
      { status: 'denied', reason: 'Mod lifecycle changed before capability execution' },
      permissions
    )

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), ModCapabilityInvocationTimeoutMs)
  try {
    const result = await capability.invoke(
      operation,
      undefined,
      request.input,
      AbortSignal.any([controller.signal, lease.signal])
    )
    return finish({ status: 'ok', result }, permissions)
  } catch (error) {
    const reason = lease.isCurrent()
      ? describeError(error)
      : `Operation outcome was not confirmed after the Mod lifecycle changed: ${describeError(error)}`
    return finish({ status: 'failed', reason }, permissions)
  } finally {
    clearTimeout(timeout)
  }
}
