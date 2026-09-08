import { isEmpty, toNullable } from '@velaros-ai/core'
import type {
  KernelPermissionBroker,
  KernelPermissionDecision,
  KernelPermissionRequest,
} from '@velaros-ai/kernel/contracts/abi'
import type { ModCapabilityOriginLease } from './ModCapabilityBroker'

/**
 * Ring 0 权限 broker 的 Desktop 实现 —— 「默认 deny」这条铁律的**正规放行面**。
 *
 * ## 补的是什么账
 * 裁决 9 只写了「装配层不提供任何『临时放行』的替代实现 / Ring 0 broker 默认 deny」，于是
 * `Composition` 干脆没注入 broker，宿主缺省是 `DenyAllKernelPermissionBroker`。净效果：
 * `invoke-capability`（蓝图 §10.4 明写的「唯一一条」出口）对**任何声明了权限位的能力操作**
 * 100% 走不通——office 那几个工具把 `['fs:read','fs:write','process:exec']` 原样写进操作元数据，
 * mod 作者按蓝图写好贡献、点按钮，永远只收到「Permission "fs:read" is denied by the host default」，
 * 而产品里不存在任何能把它变成 granted 的路径：没有确认卡、没有 mod 详情页开关、没有配置项。
 * 那不是 fail-closed，是没有出路的砖（尺子 §7 要求机械护栏须有出路 + 自愈出口）。
 *
 * 本文件保留默认 deny，补上出路：**查已授权集 → 未授权则问用户 → 记住 → 可撤销**。
 *
 * ## 三条不变量
 *  1. **默认 deny 不动**：没有落盘授权、没拿到用户的「同意」，一律 `denied`。授权失败、
 *     没有可用窗口、请求被中止——全部落在 deny 侧，没有任何一条分支回 granted。
 *  2. **批准不跨 mod 泛化**：记忆化按 `(modId, permission)` 二元组；同一权限位换个 mod 要重新问。
 *     权限位是不透明标识，宿主不解释包含关系（一解释就会有人写 `fs:*`）。
 *  3. **同一 (mod, 权限位) 的并发请求合流成一次询问**：一个 mod 的按钮连点三下不该弹三张卡；
 *     更要紧的是三张卡里用户点了「拒绝」再点「同意」时，落盘结果必须与最后一次判定一致，
 *     而不是取决于三个 Promise 的完成次序。
 *
 * ## 为什么授权面不是聊天里的确认卡
 * `ConfirmationRequestDetail` 那条链是**执行绑定**的：`ExecutionInteractions.awaitConfirmation`
 * 要一个 `executionId`，而本 broker 的唯一真实调用方是渲染层的一次按钮点击（
 * `System_InvokeModCapability`），它没有回合、没有执行。同仓已有先例把这件事写死过——
 * 游戏舞台的宿主端口注释：「壳没有回合，弹不出确认卡，因此 fail-closed 走 deny」。
 * 硬造一个合成 execution 只为托一张卡，是在「新增机制评审」上答不出话的第二套机制；
 * 而只加一个 `ConfirmationRequestDetail` kind 却没有真生产者，恰好撞上该类型自己的规矩
 * （「只加类型不加生产者 = 死枝」）。因此授权面走宿主自己的模态提示端口（`ModPermissionPrompt`），
 * 判定权仍然 100% 在主进程，渲染层不解释权限、不缓存判定。
 */

/**
 * Ring 0 权限公开目录。
 *
 * 用户选择的是“是否批准”，风险级只负责把后果讲清楚：外部 Mod 也可以申请高级能力。
 * 安全下限来自四道门：manifest 显式声明、目录内已知权限、导入/运行期用户批准、broker 审计。
 * 目录外新增位没有稳定语义与文案，一律 fail-closed，直到宿主显式补进目录。
 */

type ModPermissionRisk = 'standard' | 'sensitive' | 'high'

interface ModPermissionDescriptor {
  readonly id: string
  readonly label: string
  readonly description: string
  readonly risk: ModPermissionRisk
}

/**
 * Desktop v1 对外权限目录。
 *
 * 目录内的权限都允许外部 Mod **声明并请求用户批准**，包括执行进程、控制输入等高级能力；
 * 风险由导入确认页分级展示，而不是替用户把能力永久封死。目录外权限仍默认拒绝——新增宿主能力
 * 必须先补描述、风险级和审计语义，不能因为名字碰巧存在就自动成为公开 API。
 */
export const ModPermissionCatalog: readonly ModPermissionDescriptor[] = [
  {
    id: 'fs:read',
    label: '读取文件',
    description: '读取用户已授权工作区或选择范围内的文件。',
    risk: 'standard',
  },
  {
    id: 'browser:control',
    label: '控制浏览器',
    description: '查看并操作 VelarOS 管理的浏览器页面与会话。',
    risk: 'standard',
  },
  {
    id: 'network',
    label: '访问网络',
    description: '向互联网或局域网服务发起请求。',
    risk: 'sensitive',
  },
  {
    id: 'memory:read',
    label: '读取记忆',
    description: '读取与当前任务相关的 VelarOS 记忆内容。',
    risk: 'sensitive',
  },
  {
    id: 'system:open',
    label: '打开系统资源',
    description: '使用系统默认应用打开文件、目录或链接。',
    risk: 'sensitive',
  },
  {
    id: 'screen:capture',
    label: '捕获屏幕',
    description: '读取窗口或屏幕画面，可能包含敏感信息。',
    risk: 'sensitive',
  },
  {
    id: 'fs:write',
    label: '修改文件',
    description: '创建、修改或删除用户已授权范围内的文件。',
    risk: 'high',
  },
  {
    id: 'memory:write',
    label: '写入记忆',
    description: '新增或修改 VelarOS 的长期记忆内容。',
    risk: 'high',
  },
  {
    id: 'input:control',
    label: '控制键盘与鼠标',
    description: '模拟键盘或鼠标输入并操作其他应用。',
    risk: 'high',
  },
  {
    id: 'process:exec',
    label: '运行本地命令',
    description: '在受宿主管理的执行环境中启动本地进程。',
    risk: 'high',
  },
  {
    id: 'agent:execute',
    label: '执行 AI Agent',
    description: '发起可使用模型、工具和工作区能力的 Agent 执行。',
    risk: 'high',
  },
  {
    id: 'agent:hooks',
    label: '订阅 Agent 事件',
    description: '读取 Hook 声明匹配的 Agent 事件，并在允许的节点拦截或改写数据。',
    risk: 'high',
  },
  {
    id: 'agent:tools',
    label: '扩展 Agent 工具',
    description: '向 Agent 注册外部工具并在被调用时启动其受控 command handler。',
    risk: 'high',
  },
  {
    id: 'process:exec:unsafe',
    label: '不受限地运行命令',
    description: '绕过常规执行限制启动本地进程，可能影响整个系统。',
    risk: 'high',
  },
] as const

const ModPermissionById = new Map(
  ModPermissionCatalog.map((permission) => [permission.id, permission])
)

export const CommunityRequestablePermissions: readonly string[] = ModPermissionCatalog.map(
  (permission) => permission.id
)

export function getModPermissionDescriptor(
  permission: string
): ModPermissionDescriptor | undefined {
  return ModPermissionById.get(permission.trim())
}

export function isKnownModPermission(permission: string): boolean {
  return !!getModPermissionDescriptor(permission)
}

/** 一次授权询问的入参；实现方负责把它渲染成用户看得懂的一句话。 */
export interface ModPermissionPromptRequest {
  modId: string
  permission: string
  /** 发起方给的自然语言理由（`mod「x」的壳 UI 贡献请求 a.b`）。 */
  reason: Nullable<string>
  /** 审计线索：contributionId / operation / trust 等，供实现方展示。 */
  details: Readonly<Record<string, unknown>>
}

/**
 * 授权询问端口。
 *
 * 返回 `true` 才算批准。**实现方必须把「没有可用窗口 / 用户关掉了对话框 / 出错」全部映射成
 * `false`**——这个端口没有第三态，任何模糊情况都归拒绝。
 */
export interface ModPermissionPrompt {
  requestGrant(request: ModPermissionPromptRequest): Promise<boolean>
}

/** 落盘授权集的读写面（`DesktopModPermissionGrantStore` 的最小接缝）。 */
export interface ModPermissionGrantLedger {
  isGranted(modId: string, permission: string): boolean
  grant(modId: string, permission: string): Promise<void>
  createGrantLease(
    modId: string,
    permission: string
  ): { isCurrent(): boolean; grant(): Promise<boolean> }
}

interface ModPermissionBrokerPorts {
  grants: ModPermissionGrantLedger
  prompt: ModPermissionPrompt
  acquireCallerLease?: (modId: string) => Nullable<ModCapabilityOriginLease>
  /** 每条判定都留痕：granted 与 denied 各一条，「哪些副作用可能发生」必须可枚举。 */
  audit?: (entry: ModPermissionAuditEntry) => void
}

interface ModPermissionAuditEntry {
  modId: string
  permission: string
  decision: KernelPermissionDecision['status']
  /** 判定的来源：未知位拒绝 / 已落盘授权 / 本次用户批准 / 用户拒绝。 */
  source:
    'unknown-permission' | 'stored-grant' | 'user-approved' | 'user-denied' | 'stale-lifecycle'
}

function normalize(value: string): string {
  return value.trim()
}

/**
 * 默认 deny + 正规授权面的 Ring 0 broker。
 *
 * 注意 `KernelModuleHost` 在调到这里**之前**已经做过两道门：能力必须有活跃提供者，
 * 且该权限位必须写在 mod 自己的 `manifest.permissions` 里。因此本文件只需回答一个问题：
 * 「用户同意这个 mod 用这一位吗」。
 */
export class DesktopModPermissionBroker implements KernelPermissionBroker {
  /** 同一 (mod, 权限位) 在飞的询问；合流用，见类注释不变量 3。 */
  private readonly inFlight = new Map<string, { task: Promise<boolean>; isCurrent(): boolean }>()

  public constructor(private readonly ports: ModPermissionBrokerPorts) {}

  public async request(request: KernelPermissionRequest): Promise<KernelPermissionDecision> {
    // 记在**调用方**头上，不是能力提供方。
    //
    // `moduleId` 是提供方（`KernelModuleHost` 用 `handle.ownerModuleId` 填的），按它记账
    // 会让不变量 2 在装配上失效：mod A 批准 `office` 提供的 `fs:write` 之后，mod B 调同一个
    // 提供方就静默复用那张批准。宿主认证过调用方时用 `callerModuleId`；没有调用方的
    // 内核内部调用回落提供方，那时"谁在用"与"谁提供"本来就是同一个。
    const modId = normalize(request.callerModuleId ?? request.moduleId)
    const permission = normalize(request.permission)
    // 身份或权限位缺席时没有可记忆化的二元组——记不住的批准等于每次都问，
    // 而"每次都问"对一个连自己是谁都说不清的请求方是错的答案。直接拒。
    if (isEmpty(modId) || isEmpty(permission))
      return { status: 'denied', reason: 'Permission request is missing a module id or permission' }

    // 目录外权限没有稳定的文案、风险级和宿主承诺，不能进入授权面。新增权限必须先扩目录。
    if (!isKnownModPermission(permission)) {
      this.ports.audit?.({ modId, permission, decision: 'denied', source: 'unknown-permission' })
      return {
        status: 'denied',
        reason: `mod「${modId}」请求了宿主未公开的权限「${permission}」。未知权限默认拒绝。`,
      }
    }

    const needsCallerLease = !!request.callerModuleId && !!this.ports.acquireCallerLease
    const callerLease = needsCallerLease ? this.ports.acquireCallerLease?.(modId) : null
    if (needsCallerLease && !callerLease?.isCurrent()) {
      this.ports.audit?.({ modId, permission, decision: 'denied', source: 'stale-lifecycle' })
      return { status: 'denied', reason: 'Mod lifecycle changed before permission approval' }
    }
    if (this.ports.grants.isGranted(modId, permission)) {
      this.ports.audit?.({ modId, permission, decision: 'granted', source: 'stored-grant' })
      return { status: 'granted' }
    }

    const decisionLease = this.ports.grants.createGrantLease(modId, permission)
    const approved = await this.askOnce(modId, permission, request, callerLease)
    if (!decisionLease.isCurrent() || (callerLease && !callerLease.isCurrent())) {
      this.ports.audit?.({ modId, permission, decision: 'denied', source: 'stale-lifecycle' })
      return { status: 'denied', reason: 'Mod lifecycle or permission changed during approval' }
    }
    if (!approved) {
      this.ports.audit?.({ modId, permission, decision: 'denied', source: 'user-denied' })
      return {
        status: 'denied',
        reason: `用户未授权 mod「${modId}」使用权限「${permission}」。授权只在下次调用时的原生模态里发生；已授权项可在 Mods 管理页该 mod 名下撤销。`,
      }
    }

    this.ports.audit?.({ modId, permission, decision: 'granted', source: 'user-approved' })
    return { status: 'granted' }
  }

  private async askOnce(
    modId: string,
    permission: string,
    request: KernelPermissionRequest,
    callerLease: LooseOptional<Nullable<ModCapabilityOriginLease>>
  ): Promise<boolean> {
    const key = `${modId}\u0000${permission}\u0000${request.callerModuleId ? 'caller' : 'provider'}`
    const pending = this.inFlight.get(key)
    if (pending?.isCurrent()) return pending.task
    const grantLease = this.ports.grants.createGrantLease(modId, permission)
    const isCurrent = () => grantLease.isCurrent() && (!callerLease || callerLease.isCurrent())

    const task = (async (): Promise<boolean> => {
      const approved = await this.ports.prompt
        .requestGrant({
          modId,
          permission,
          reason: toNullable(request.reason),
          details: request.details ?? {},
        })
        // 端口自己应当吞掉异常；这里再兜一层，保证"出错 = 拒绝"而不是把异常抛进 Ring 0。
        .catch(() => false)
      if (!approved || !isCurrent()) return false
      const granted = await grantLease.grant()
      return granted && isCurrent()
    })()

    this.inFlight.set(key, { task, isCurrent })
    try {
      return await task
    } finally {
      if (this.inFlight.get(key)?.task === task) this.inFlight.delete(key)
    }
  }
}
