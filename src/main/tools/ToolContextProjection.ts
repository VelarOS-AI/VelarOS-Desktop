// 工具上下文的能力投影（「工具即能力边界」的执行点之二）。
//
// ## 补的是什么账
// 注册表原先只用权限做**可见性**过滤：没通过权限检查的工具不进模型工具列表。但所有进入执行的
// 工具拿到的是**同一个完整 `ToolContext`**——里面明摆着 `system`（含 runCommand）、`computer`
// （桌面控制）、`hostSandbox`（子沙箱）、`browser`、`project`。于是一个只声明了 `memory:read`
// 的 mod 工具，它的 `execute` 仍然能直接 `ctx.system.runCommand(...)`。声明层做得再细，传参层
// 一把梭，整套权限就退化成**设置页上的 UI 标签**，而不是能力边界。
//
// 本文件把「声明」翻译成「实际能拿到的槽位」：按工具声明的权限 + 注册类别投影出一份受限上下文，
// 未授予的能力槽位换成会抛 `PERMISSION` 的代理对象。越权从「静默可用」变成「响亮失败 + 有日志」。
//
// ## 三条不变量（改表前先读）
//  1. **核心面槽位不投影**。`abortSignal / log / codingSession / approval / execution / skills …`
//     是基础设施而非能力，工具没有它们连报错都报不出来；只有 {@link ToolCapabilitySlotNames}
//     这些宿主能力域受权限约束。
//  2. **未知权限位、未知类别一律不授予**（fail-closed）。类别是开放集（mod 可自带类别），
//     表里查不到就是「什么能力槽位都不给」，而不是回落成全量上下文。
//  3. **槽位本来就不存在（可选能力未注入）时保持 `undefined`**，不套代理。否则
//     `if (!ctx.scheduling) return '能力不可用'` 这类既有判空会被代理的真值骗过去。
//
// ## 为什么类别也参与授予
// 权限位词表（{@link ModPermissionCatalog}）描述的是**动作**（读文件、跑命令、控制输入），
// 而槽位归属的是**领域**。有几类工具的能力是类别内生的、词表里根本没有对应动作位：
// `system:notify` 只需要发一条系统通知、`browser:leave_site` 只是退出站点。给它们硬造权限位
// 是把词表污染成槽位名的同义词；因此这类由 {@link CategoryCapabilitySlotGrants} 按类别授予，
// 并且**只放行具体成员**（如 `system: ['sendNotification']`），不整槽位放行。

import type { ToolCategoryId, ToolPermission } from '@velaros-ai/agent/protocol'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { ToolContext } from './ToolContextTypes'

const log = Log.tag('ToolContextProjection')

/**
 * 受权限约束的宿主能力槽位。
 *
 * 与 `DesktopToolContextExtensions` 的域槽位一一对应；核心面（KernelToolContext）的字段是
 * 基础设施，不在此列。新增域槽位时必须同步进这张表，否则它会默认变成 ambient authority。
 */
const ToolCapabilitySlotNames = [
  'project',
  'workspaceSandbox',
  'memory',
  'knowledge',
  'feedback',
  'browser',
  'promptFeatures',
  'office',
  'scheduling',
  'computer',
  'governance',
  'hostSandbox',
  'system',
] as const

type ToolCapabilitySlotName = (typeof ToolCapabilitySlotNames)[number]

/** `'full'` = 整槽位放行；字符串数组 = 只放行这些成员，其余成员访问即抛错。 */
type ToolCapabilitySlotGrant = 'full' | readonly string[]

type ToolCapabilitySlotGrants = Readonly<
  Partial<Record<ToolCapabilitySlotName, ToolCapabilitySlotGrant>>
>

const ProjectReadMembers = [
  'getRootPath',
  'runInDirectory',
  'kernel',
  'readFile',
  'readFiles',
  'queryCode',
  'codeAnalysisAvailable',
] as const
const ProjectWriteMembers = [...ProjectReadMembers, 'runWithApproval', 'prepareMutation'] as const
const OfficeProjectReadMembers = ['getRootPath', 'runInDirectory'] as const
const ProjectKernelReadMembers = [
  'listFiles',
  'stat',
  'read',
  'search',
  'listSymbols',
  'resolveTarget',
  'getTransaction',
  'diff',
  'status',
] as const
const SystemReadMembers = [
  'globalSearch',
  'listProcesses',
  'listOpenPorts',
  'listBackgroundTasks',
  'canStartBackgroundCommands',
  'canRefreshShellEnvironment',
] as const
const MemoryReadMembers = [
  'describeBackend',
  'recall',
  'getMemory',
  'getTreeState',
  'getTreeStateAtVersion',
  'verifyTreeIntegrity',
  'getDiagnostics',
] as const
const ComputerReadMembers = ['ensureAvailable', 'screenSize', 'screenshot'] as const

/** 权限位按动作授予成员；命令执行只由 process:exec 权限授予。 */
const PermissionCapabilitySlotGrants: Readonly<Record<string, ToolCapabilitySlotGrants>> = {
  'fs:read': {
    project: ProjectReadMembers,
    office: ['hasProjectRoot', 'project'],
    system: SystemReadMembers,
  },
  'fs:write': {
    project: ProjectWriteMembers,
    workspaceSandbox: 'full',
    office: ['hasProjectRoot', 'project', 'system'],
    system: SystemReadMembers,
  },
  'process:exec': {
    project: 'full',
    workspaceSandbox: 'full',
    office: 'full',
    system: 'full',
    hostSandbox: 'full',
  },
  'process:exec:unsafe': {
    project: 'full',
    workspaceSandbox: 'full',
    office: 'full',
    system: 'full',
    hostSandbox: 'full',
  },
  'system:open': { system: ['openPath', 'revealPath', 'openApplication'] },
  // network 只授予反馈上报通道。浏览器整族能力由 browser:control 或 browser-* 类别授予——
  // 否则任何一个「能联网」的工具都顺带握着导航、点击、截屏。
  network: { feedback: 'full' },
  'browser:control': { browser: 'full' },
  'memory:read': {
    memory: MemoryReadMembers,
    knowledge: ['getDiagnostics', 'searchKnowledge', 'ensureWorkspaceSynced'],
  },
  'memory:write': { memory: 'full', knowledge: 'full' },
  'screen:capture': { computer: ComputerReadMembers },
  'input:control': { computer: 'full' },
  'agent:execute': { scheduling: 'full', governance: 'full' },
  'agent:tools': { governance: 'full' },
}

/** browser 七页共享同一域能力，逐个列出而不是前缀匹配——类别是开放集，前缀匹配等于给 mod 留后门。 */
const BrowserCapabilitySlotGrants: ToolCapabilitySlotGrants = { browser: 'full' }
const SystemCapabilitySlotGrants: ToolCapabilitySlotGrants = { system: SystemReadMembers }
const ProjectCapabilitySlotGrants: ToolCapabilitySlotGrants = {
  project: ['getRootPath'],
}

/**
 * 注册类别 → 能力槽位。
 *
 * 只补权限词表表达不了的类别内生能力；能用权限位说清楚的一律不写进来。
 * 表外类别（含 mod 自带类别）不授予任何槽位。
 */
const CategoryCapabilitySlotGrants: Readonly<Record<string, ToolCapabilitySlotGrants>> = {
  // 交互类工具的「通知」是这一页的产品语义（确认、提问、动作卡与通知），词表里没有对应动作位；
  // 只放行 sendNotification，绝不连带整个 system（否则一张动作卡就能跑命令）。
  interaction: {
    system: ['sendNotification'],
    browser: ['isActive'],
    promptFeatures: ['isAvailable'],
  },
  // 方案评审要读用户给的方案文档；浏览器空间下该文档经 browser 工作区读取。
  planning: { browser: ['isActive', 'readFile'] },
  'agent-control': { governance: 'full' },
  memory: { memory: ['describeBackend'] },
  // 知识工具用工程根做作用域键，只需要根路径，不需要整个 project 文件 API。
  knowledge: { project: ['getRootPath'] },
  office: { office: ['hasProjectRoot', 'project'] },
  scheduling: { scheduling: 'full' },
  'computer-control': { computer: ['ensureAvailable'] },
  browser: BrowserCapabilitySlotGrants,
  'browser-core': BrowserCapabilitySlotGrants,
  'browser-session': BrowserCapabilitySlotGrants,
  'browser-observe': BrowserCapabilitySlotGrants,
  'browser-network': BrowserCapabilitySlotGrants,
  'browser-events': BrowserCapabilitySlotGrants,
  'browser-files': BrowserCapabilitySlotGrants,
  'browser-advanced': BrowserCapabilitySlotGrants,
  system: SystemCapabilitySlotGrants,
  'system-files': SystemCapabilitySlotGrants,
  'system-execution': { system: [...SystemReadMembers, 'refreshShellEnvironment'] },
  'system-processes': SystemCapabilitySlotGrants,
  'system-desktop': SystemCapabilitySlotGrants,
  project: ProjectCapabilitySlotGrants,
  'project-files': ProjectCapabilitySlotGrants,
  'project-changes': ProjectCapabilitySlotGrants,
  'project-execution': ProjectCapabilitySlotGrants,
  'development-code': ProjectCapabilitySlotGrants,
}

/** 被投影工具的身份；错误信息与日志要能一眼指回是谁越权。 */
interface ProjectedToolIdentity {
  toolName: string
  categoryId: ToolCategoryId
  permissions: readonly ToolPermission[]
}

/**
 * 代理上放行的通用成员。
 *
 * 这些是宿主/运行时探测对象时会摸的口子（`await`、序列化、日志打印），它们抛错只会把越权
 * 现场变成一条看不懂的栈，而不是拦住任何能力。
 */
const ProbeMembers = new Set(['then', 'toJSON', 'toString', 'valueOf', 'inspect', 'constructor'])

function mergeGrant(
  left: ToolCapabilitySlotGrant | undefined,
  right: ToolCapabilitySlotGrant
): ToolCapabilitySlotGrant {
  if (left === undefined) return right
  if (left === 'full' || right === 'full') return 'full'
  return [...new Set([...left, ...right])]
}

/** 汇总某个工具最终拿到的槽位授予；权限与类别取并集，`'full'` 覆盖成员白名单。 */
function resolveCapabilitySlotGrants(
  identity: ProjectedToolIdentity
): Partial<Record<ToolCapabilitySlotName, ToolCapabilitySlotGrant>> {
  const resolved: Partial<Record<ToolCapabilitySlotName, ToolCapabilitySlotGrant>> = {}
  const sources: Array<ToolCapabilitySlotGrants | undefined> = [
    CategoryCapabilitySlotGrants[identity.categoryId],
    ...identity.permissions.map((permission) => PermissionCapabilitySlotGrants[permission]),
  ]

  for (const source of sources) {
    if (!source) continue
    for (const [slot, grant] of Object.entries(source) as Array<
      [ToolCapabilitySlotName, ToolCapabilitySlotGrant]
    >) {
      resolved[slot] = mergeGrant(resolved[slot], grant)
    }
  }
  return resolved
}

function denyCapabilityAccess(
  identity: ProjectedToolIdentity,
  slot: ToolCapabilitySlotName,
  member: string
): never {
  log.warn('tool touched an undeclared capability slot', {
    toolName: identity.toolName,
    categoryId: identity.categoryId,
    slot,
    member,
    permissions: identity.permissions,
  })
  throw new AppError(
    'PERMISSION',
    `工具「${identity.toolName}」访问了未声明的能力「${slot}.${member}」。` +
      `已声明权限：${identity.permissions.join('、') || '（无）'}。` +
      `请在工具声明里补上对应权限，而不是绕过投影。`,
    undefined,
    {
      toolName: identity.toolName,
      categoryId: identity.categoryId,
      slot,
      member,
      permissions: [...identity.permissions],
    }
  )
}

/** 整槽位未授予：任何成员访问都抛错。 */
function createRevokedSlot(identity: ProjectedToolIdentity, slot: ToolCapabilitySlotName): object {
  return new Proxy(
    {},
    {
      get: (_target, property) => {
        if (typeof property === 'symbol' || ProbeMembers.has(property)) return undefined
        return denyCapabilityAccess(identity, slot, property)
      },
      set: (_target, property) =>
        denyCapabilityAccess(identity, slot, typeof property === 'symbol' ? '<symbol>' : property),
      has: () => false,
    }
  )
}

/** 槽位按成员白名单放行：白名单外的成员访问抛错。 */
function createMemberScopedSlot(
  target: object,
  members: readonly string[],
  identity: ProjectedToolIdentity,
  slot: ToolCapabilitySlotName,
  overrides: ReadonlyMap<string, unknown> = new Map()
): object {
  const allowed = new Set(members)
  const read = (property: string | symbol): unknown => {
    if (typeof property === 'symbol' || ProbeMembers.has(property)) return undefined
    if (!allowed.has(property)) return denyCapabilityAccess(identity, slot, property)
    if (overrides.has(property)) return overrides.get(property)
    const value = Reflect.get(target, property)
    return typeof value === 'function' ? value.bind(target) : value
  }
  // 空门面不保留真实对象的 prototype/descriptor，反射访问也只能得到已授予成员。
  return new Proxy(Object.create(null), {
    get: (_facade, property) => read(property),
    set: (_proxied, property) =>
      denyCapabilityAccess(identity, slot, typeof property === 'symbol' ? '<symbol>' : property),
    has: (_proxied, property) => typeof property === 'string' && allowed.has(property),
    ownKeys: () => members.filter((member) => member in target),
    getOwnPropertyDescriptor: (_facade, property) =>
      typeof property === 'string' && allowed.has(property) && property in target
        ? { configurable: true, enumerable: true, value: read(property), writable: false }
        : undefined,
    defineProperty: (_facade, property) => denyCapabilityAccess(identity, slot, String(property)),
    setPrototypeOf: () => false,
  })
}

/** 返回值和嵌套域也收窄，避免 project.kernel()/office.project 重新暴露命令或写入入口。 */
function scopedSlotOverrides(
  target: object,
  slot: ToolCapabilitySlotName,
  identity: ProjectedToolIdentity
): ReadonlyMap<string, unknown> {
  const overrides = new Map<string, unknown>()
  const canWriteFiles = identity.permissions.includes('fs:write')
  const canExecute = identity.permissions.some(
    (permission) => permission === 'process:exec' || permission === 'process:exec:unsafe'
  )
  if (slot === 'project' && !canWriteFiles && !canExecute) {
    const kernel = Reflect.get(target, 'kernel')
    if (typeof kernel === 'function')
      overrides.set('kernel', async () =>
        createMemberScopedSlot(await kernel.call(target), ProjectKernelReadMembers, identity, slot)
      )
  }
  if (slot === 'office' && !canExecute) {
    const project = Reflect.get(target, 'project')
    if (project)
      overrides.set(
        'project',
        createMemberScopedSlot(
          project,
          canWriteFiles
            ? [...OfficeProjectReadMembers, 'prepareMutation']
            : OfficeProjectReadMembers,
          identity,
          slot
        )
      )
    const system = Reflect.get(target, 'system')
    if (system)
      overrides.set(
        'system',
        createMemberScopedSlot(
          system,
          ['inspectEnvironment', 'createSystemToolInstallSuggestion'],
          identity,
          slot
        )
      )
  }
  if (slot === 'knowledge' && !identity.permissions.includes('memory:write')) {
    const sync = Reflect.get(target, 'ensureWorkspaceSynced')
    // 搜索零命中时允许维护派生索引缓存；强制重建仍属于 memory:write。
    if (typeof sync === 'function')
      overrides.set('ensureWorkspaceSynced', (root: string, options?: { force?: boolean }) => {
        if (options?.force)
          return denyCapabilityAccess(identity, slot, 'ensureWorkspaceSynced.force')
        return sync.call(target, root)
      })
  }
  return overrides
}

/**
 * (上下文, 工具身份) → 投影结果。
 *
 * `isAvailable` 每轮对全部工具各调一次，同一个上下文重复投影上百次纯属浪费；身份对象按注册条目
 * 唯一，两级 WeakMap 让缓存随上下文和注册条目一起回收。
 */
const projectionCache = new WeakMap<ToolContext, WeakMap<ProjectedToolIdentity, ToolContext>>()

/**
 * 按工具声明投影出受限上下文。
 *
 * 用 Proxy 而不是浅拷贝：上下文 shell 里有 getter（如 memoryScope），展开会把它们冻成快照。
 * 没有任何槽位需要收窄时原样返回，避免给内置全权工具白加一层间接。
 */
function projectToolContext(ctx: ToolContext, identity: ProjectedToolIdentity): ToolContext {
  const cached = projectionCache.get(ctx)?.get(identity)
  if (cached) return cached

  const projected = createProjectedToolContext(ctx, identity)
  const byIdentity = projectionCache.get(ctx) ?? new WeakMap<ProjectedToolIdentity, ToolContext>()
  byIdentity.set(identity, projected)
  projectionCache.set(ctx, byIdentity)
  return projected
}

function createProjectedToolContext(
  ctx: ToolContext,
  identity: ProjectedToolIdentity
): ToolContext {
  const grants = resolveCapabilitySlotGrants(identity)
  const projectedSlots = new Map<string, unknown>()

  for (const slot of ToolCapabilitySlotNames) {
    const grant = grants[slot]
    if (grant === 'full') continue

    const current = ctx[slot] as unknown
    // 可选能力本来就没注入：保持 undefined，既有的判空分支才继续成立。
    if (current === undefined || current === null) continue

    projectedSlots.set(
      slot,
      grant && typeof current === 'object'
        ? createMemberScopedSlot(
            current as object,
            grant,
            identity,
            slot,
            scopedSlotOverrides(current as object, slot, identity)
          )
        : createRevokedSlot(identity, slot)
    )
  }

  if (projectedSlots.size === 0) return ctx

  const read = (property: string | symbol): unknown => {
    // 执行上下文继承 Query 的宿主端口；Object.prototype 的别名同样不能返回真实父对象。
    if (property === '__proto__') return null
    if (typeof property === 'string' && ProbeMembers.has(property)) return undefined
    return typeof property === 'string' && projectedSlots.has(property)
      ? projectedSlots.get(property)
      : Reflect.get(ctx, property)
  }
  return new Proxy(Object.create(null), {
    get: (_facade, property) => read(property),
    has: (_facade, property) => property in ctx,
    ownKeys: () => Reflect.ownKeys(ctx),
    getOwnPropertyDescriptor: (_facade, property) =>
      property in ctx
        ? { configurable: true, enumerable: true, value: read(property), writable: false }
        : undefined,
    set: () => false,
    defineProperty: () => false,
    setPrototypeOf: () => false,
  }) as ToolContext
}

export { projectToolContext, ToolCapabilitySlotNames }
export type { ProjectedToolIdentity }
