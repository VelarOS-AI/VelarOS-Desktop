import type {
  VelarHookCommand,
  VelarHookHttpEndpoint,
  VelarHookSessionMemberSummary,
} from '@velaros/ipc'

/** PNG 快照的持久化输入；目录缺席时采用宿主默认目录。 */
export interface HookCaptureInput {
  readonly outputDir?: string
  readonly sessionId: string
  readonly png: Uint8Array
}

/**
 * 每会话执行活动摘要：「这个会话在本进程里跑过没有、最后一次动是什么时候」。
 *
 * 为什么不让调用方去数事件：事件数组有保留上限（`retentionLimit`），忙碌进程里一个会话的
 * 执行事件会被后来者挤掉——数出来的 0 分不清"没跑过"与"跑过但被裁了"。而这个摘要恰恰要被
 * `wait_for_idle` 用来把「跑过并已结束」与「压根没起跑」分开，一次误报就会让驱动方去重启桥
 * 或重发任务，把一条已经正常完成的任务再跑一遍。所以它只增不减、不随裁剪失忆。
 */
export interface VelarHookSessionActivity {
  /** 该会话累计记账过的 `execution.*` 事件条数（只增）。 */
  executionEventCount: number
  /** 最近一条 `execution.*` 事件的时刻；从未跑过为 null。 */
  lastExecutionEventAt: Nullable<number>
}

/** 端点凭据文件的数据格式；与 CLI 共用当前发现协议。 */
export interface VelarHookEndpointRecord extends VelarHookHttpEndpoint {
  token: string
  updatedAt: number
}

/** 命令登记所需的身份字段，非法载荷不会进入领域适配器。 */
export type HookCommandIdentity = Pick<VelarHookCommand, 'kind' | 'id' | 'source' | 'sessionId'>

export interface HookCommandError {
  code: string
  message: string
}

/** 同伴操作只寻址当前目录中的真实会话。 */
export interface PeerContext {
  selfSessionId: string
  sessions: readonly VelarHookSessionMemberSummary[]
}
