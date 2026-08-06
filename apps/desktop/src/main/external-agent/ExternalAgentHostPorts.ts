import type { ExternalAgentBridgeAppEdition } from '@velaros/ipc'

/**
 * 外部 agent 桥向宿主索取的端口。
 *
 * 会话执行面在隔壁 `WebConversationSessionPort`；本文件是另外两格——工作区目标与身份/可用性。
 * 三个端口加起来就是这座桥对 Desktop 的**全部**要求：装配面因此不再点名任何宿主运行时。
 */

/** 一条会话的工作区快照。三次读合成一次查询：枚举与读取本来就是同一个问题。 */
interface ProviderWorkspaceSessionSnapshot {
  readonly sessionId: string
  readonly activeProjectRootPath: Nullable<string>
  readonly browserSiteUrl: Nullable<string>
}

/**
 * 目标落地方式。
 *
 * 由领域侧按空间的 `descriptor.binding`（root | site）派生，宿主只负责执行——空间语义是
 * 领域知识，让宿主去判 `space === 'browser'` 就是把可组装空间退回硬编码枚举。
 */
export type ProviderWorkspaceActivation =
  | { readonly kind: 'project', readonly rootPath: string }
  | { readonly kind: 'browser-site', readonly url: string }
  | { readonly kind: 'system' }

export interface ProviderWorkspacePort {
  /** 当前 Kernel 已知的会话与其工作区状态。 */
  listSessions(): readonly ProviderWorkspaceSessionSnapshot[]
  /** 重绑前清掉旧授权根与站点；缺失是正常的，不该抛。 */
  release(sessionId: string): Promise<void>
  activate(sessionId: string, activation: ProviderWorkspaceActivation): void
}

/**
 * 身份与可用性。
 *
 * 「这座桥现在能不能用」有三个来源（账号 entitlement、插件是否装了、以及授权动作），对桥来说
 * 它们是同一个问题，所以并成一格。版本与 edition 是配对时报给扩展的身份，同属这一格。
 */
export interface BridgeHostIdentityPort {
  isAvailable(): boolean
  authorizeAccess(): Promise<void>
  resolveExtensionRoot(): Nullable<string>
  readonly appVersion: string
  readonly appEdition: ExternalAgentBridgeAppEdition
}
