/**
 * 记忆后端的**只读诊断契约**（mod-architecture-blueprint §九 9.2 叠加语义的设置页投影）。
 *
 * 这里刻意只有读数、没有动词——**启停归 mod 生命周期**：后端是装出来的，不是在设置页勾出来的。
 * 唯一的写动作是「手动重建派生索引」，那不是启停，是承认派生物可以重建（§九 9.4）。
 *
 * 形状是**后端无关**的：不出现 concept / episode / 向量维度这类某一档的 schema，只出现
 * 「谁是权威层 / 叠了哪些派生索引 / 过期没」。设置页因此不会因为换了后端就要改一次。
 */

/** 一个在册后端的自述（对应包侧 `MemoryBackendDescriptor`）。 */
export interface MemoryStoreBackendView {
  id: string
  /** `authority` = 内容真相住这里；`derived-index` = 可摘的加速器，丢了能重建。 */
  role: 'authority' | 'derived-index'
  displayName: string
  /** 该后端实现了六动词面的哪几个（未列出的在实现上必须缺席）。 */
  verbs: readonly string[]
}

/** 一个已叠加的派生索引的运行读数。 */
export interface MemoryDerivedIndexView {
  id: string
  displayName: string
  /** 索引里的指针条数；派生层读数失败时为 null（诊断失败从不改写权威读数）。 */
  itemCount: Nullable<number>
  /** 落盘版本戳 ≠ 当前版本戳（换了嵌入模型 / 索引 schema 升级 / 从没建过）。 */
  stale: boolean
}

export interface MemoryStoreOverview {
  /** 记忆当前跑在哪个后端上；叠加体的身份就是权威层的身份（叠加不产生第三个 id）。 */
  active: MemoryStoreBackendView
  /** 本次装配在册的全部后端（含被优先序跳过的、含没被叠上的派生索引）。 */
  registered: readonly MemoryStoreBackendView[]
  /** 真正叠上的派生索引；空 = 纯权威层。 */
  derived: readonly MemoryDerivedIndexView[]
  /** 任一派生索引过期即为真（只报状态，绝不在召回路径上偷跑一次全量重建）。 */
  hasStaleDerivedIndex: boolean
  /**
   * 重建可不可能：权威层要能被全量枚举，派生索引才重建得出来。
   *
   * 为假时界面**不该给一个能按的重建按钮**——包侧在没有枚举源时是明确抛错的
   * （残缺索引比没有索引更坏），把它表现成一次失败的点击是把设计意图翻译成了 bug。
   */
  canRebuildDerivedIndexes: boolean
  /** 权威层持有的条目数。 */
  itemCount: number
  /** 还没被整理 / 索引的待处理量；无此概念的后端为 0。 */
  pendingCount: number
  /** 权威层自有的单调版本号；无版本概念的后端为 0。 */
  version: number
}

/**
 * 一次会话级排除的结果（govern 动词）。
 *
 * `supported: false` 是**正常返回**而不是异常：默认文件后端没有证据可用性状态机，界面据此
 * 把入口藏掉。把「这个后端没这个能力」抛成错误，会让一个设计内的缺席看起来像一次失败。
 */
export interface MemorySessionExclusionSummary {
  supported: boolean
  /** 实际被撤出召回的记忆条数；不支持时为 0。 */
  excludedCount: number
}

/**
 * 单条会话的「自动记忆」状态。
 *
 * `override` 是三档而不是布尔：`null` = 没设过，跟随全局；`true` / `false` = 用户在这条会话上
 * 显式覆盖过。界面要的是 `enabled`（合取后的实际效果），但**改**的时候必须知道是不是覆盖态，
 * 否则「取消覆盖、跟回全局」这一档没法表达。
 */
export interface SessionMemoryCaptureState {
  /** 实际效果：全局采集开着 **且** 本会话没有被关掉。 */
  enabled: boolean
  /** 全局聊天采集开关（`memory.capture.chat`）。 */
  globalEnabled: boolean
  override: Nullable<boolean>
}

/** 一次派生索引重建的结果（对应包侧 `MemoryDerivedIndexRebuildResult`）。 */
export interface MemoryDerivedIndexRebuildSummary {
  indexedCount: number
  removedOrphanCount: number
  version: string
}

/**
 * 旧记忆树的运行与诊断快照，原先借用 `@velaros-ai/memory` 0.4.6 的契约。记忆树已按 ADR 0010
 * 废弃，这两个形状只服务于尚未改造的记忆页。
 */

export interface MemoryDreamRunResult {
  runId: string
  state: 'committed' | 'skipped' | 'failed' | 'cancelled'
  frontierBefore: number
  frontierAfter: number
  candidateCount: number
  acceptedCount: number
  rejectedCount: number
  treeVersionBefore: number
  treeVersionAfter: number
}

export interface MemoryTreeDiagnostics {
  evidenceCount: number
  conceptCount: number
  episodeCount: number
  claimCount: number
  relationCount: number
  treeNodeCount: number
  dreamRunCount: number
  ingestFrontier: number
  dreamFrontier: number
  treeVersion: number
  pendingEvidenceCount: number
  stalledDreamRunCount: number
}
