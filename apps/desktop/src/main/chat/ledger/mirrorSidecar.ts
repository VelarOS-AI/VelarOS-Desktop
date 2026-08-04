// 域：影子镜像的**身份 sidecar**（WS2 阶段 B，P0-1/P0-2 根因修复）——纯逻辑层（类型 + 内存态 + 解析 + 路径推导）。
//
// 缺陷根因：镜像的 seen 集/ messageId→entryId 映射原本只活在内存（每次开档新建空集），而 MessageEntry 不带
// 源消息 id，无法从磁盘账本重建——于是**每次重启后任一次保存都把尾窗快照整窗重投**，账本线性膨胀；且
// recordCompaction 的 replacedEntryIds 恒空。修复=每会话一份旁存态（`<sessionId>.mirror.json`），记录
// 「哪些源消息已镜像成哪些账本 entry + 该消息投影的内容指纹」，开档加载重建 seen 集，写入与账本 append **同队列保序**。
//
// 持久化关注点隔在 storage 层（`sessionLedgerSidecarStore.ts`，原子写 + fs）；本文件零 fs——只做形状、内存态与解析。
import { isArray, isEmpty, isNonBlankString, isNull, isRecord, isString, numberOrNull, toNullable } from '@velaros-ai/core'

/** 一条已镜像消息的账本落点：源消息 id + 产出的 entry id 序列 + 该消息投影 draft 的规范指纹。 */
export interface MirrorSidecarMessage {
  messageId: string
  entryIds: string[]
  /** `canonicalJsonStringify(projectChatMessageToDrafts(message).drafts)`——检测已 seen 消息内容变异。 */
  fingerprint: string
}

/**
 * 每会话 sidecar 持久态（v2）。v2 表示镜像采用 run 生命周期终态门并支持指纹变异后回卷重投；
 * 旧版影子账本可能冻结过阶段性 assistant 内容，直接判无效并由当前快照重建，不保兼容读取。
 */
export interface MirrorSidecarSnapshot {
  version: 2
  sessionId: string
  /** sidecar 已确认的账本**总** entry 条数（消息 draft + session-info + compaction）；crash-residue 对账用。 */
  ledgerEntryCount: number
  /** 已镜像消息（追加序）。 */
  messages: MirrorSidecarMessage[]
}

/** sidecar 只读/写端口（把 fs 隔在镜像逻辑外；fs 实现在 storage 层，harness 可注入等价实现）。 */
export interface MirrorSidecarStore {
  /** 缺失/解析失败/形状不符一律返回 null（视作「无 sidecar」，交镜像开档逻辑走迁移/新建）。 */
  load(sessionId: string): Promise<Nullable<MirrorSidecarSnapshot>>
  save(sessionId: string, snapshot: MirrorSidecarSnapshot): Promise<void>
}

/** 由账本文件路径推导 sidecar 文件路径（同目录 `<sessionId>.mirror.json`，与 `.jsonl` 并列）。 */
export function deriveSidecarPath(ledgerPath: string): string {
  return `${ledgerPath.replace(/\.jsonl$/u, '')}.mirror.json`
}

/** 解析 sidecar JSON（边界收敛：一次解析，形状不符返回 null）。storage 层读回后调用。 */
export function parseSidecarSnapshot(sessionId: string, raw: string): Nullable<MirrorSidecarSnapshot> {
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return null // arch-guard:silent-catch-ok 半截/非法 JSON=视作无 sidecar（镜像走迁移/新建，非致命观察者）
  }
  if (!isRecord(json) || json.version !== 2) return null
  const ledgerEntryCount = numberOrNull(json.ledgerEntryCount)
  if (isNull(ledgerEntryCount) || ledgerEntryCount < 0) return null
  const rawMessages = isArray(json.messages) ? json.messages : []
  const messages: MirrorSidecarMessage[] = []
  for (const item of rawMessages) {
    if (!isRecord(item)) return null
    if (!isNonBlankString(item.messageId)) return null
    if (!isArray(item.entryIds) || !item.entryIds.every(isString)) return null
    if (!isString(item.fingerprint)) return null
    messages.push({
      messageId: item.messageId,
      entryIds: [...(item.entryIds as string[])],
      fingerprint: item.fingerprint,
    })
  }
  return { version: 2, sessionId, ledgerEntryCount, messages }
}

/**
 * 内存态 sidecar：镜像运行期持有的可变身份账。承载 seen 集（messageId → 记录）与追加序列表，
 * 追加消息即登记，dirty 标记驱动按需持久化（每会话串行 op 内 append 后 persist）。
 */
export class MutableMirrorSidecar {
  private readonly byMessageId = new Map<string, MirrorSidecarMessage>()
  private dirty = false

  private constructor(
    public readonly sessionId: string,
    private readonly messages: MirrorSidecarMessage[]
  ) {
    for (const message of messages) this.byMessageId.set(message.messageId, message)
  }

  /** 全新会话（空 sidecar）。 */
  public static fresh(sessionId: string): MutableMirrorSidecar {
    return new MutableMirrorSidecar(sessionId, [])
  }

  /** 从持久态重建（开档加载）。 */
  public static from(snapshot: MirrorSidecarSnapshot): MutableMirrorSidecar {
    return new MutableMirrorSidecar(
      snapshot.sessionId,
      snapshot.messages.map((message) => ({ ...message, entryIds: [...message.entryIds] }))
    )
  }

  public get isEmpty(): boolean {
    return isEmpty(this.messages)
  }

  /** 最近一条已镜像消息的源 id（追加序末条），空时 null——append 锚点。 */
  public get lastMessageId(): Nullable<string> {
    return isEmpty(this.messages) ? null : this.messages[this.messages.length - 1].messageId
  }

  public has(messageId: string): boolean {
    return this.byMessageId.has(messageId)
  }

  public fingerprintOf(messageId: string): Nullable<string> {
    return toNullable(this.byMessageId.get(messageId)?.fingerprint)
  }

  /** 从指定消息起返回镜像记录快照（含其后所有记录），供账本回卷先计算安全截断点。 */
  public recordsFrom(messageId: string): MirrorSidecarMessage[] {
    const index = this.messages.findIndex((message) => message.messageId === messageId)
    if (index < 0) return []
    return this.messages.slice(index).map((message) => ({
      ...message,
      entryIds: [...message.entryIds],
    }))
  }

  /** 指纹变异后移除指定消息及其后所有身份记录；调用方须先完成对应账本文件截断。 */
  public truncateFrom(messageId: string): void {
    const index = this.messages.findIndex((message) => message.messageId === messageId)
    if (index < 0) return
    const removed = this.messages.splice(index)
    for (const message of removed) this.byMessageId.delete(message.messageId)
    this.dirty = true
  }

  /** 登记一条新镜像消息（append 后调用）。 */
  public recordMessage(messageId: string, entryIds: string[], fingerprint: string): void {
    const record: MirrorSidecarMessage = { messageId, entryIds: [...entryIds], fingerprint }
    this.messages.push(record)
    this.byMessageId.set(messageId, record)
    this.dirty = true
  }

  /** 非消息账本 append（session-info / compaction）也要让 sidecar「变脏」以刷新 ledgerEntryCount。 */
  public markDirty(): void {
    this.dirty = true
  }

  public get isDirty(): boolean {
    return this.dirty
  }

  /** 以当前真实账本总条数为准生成持久态（ledgerEntryCount 取账本权威值，不手工累加）。 */
  public toSnapshot(ledgerEntryCount: number): MirrorSidecarSnapshot {
    this.dirty = false
    return {
      version: 2,
      sessionId: this.sessionId,
      ledgerEntryCount,
      messages: this.messages.map((message) => ({ ...message, entryIds: [...message.entryIds] })),
    }
  }
}
