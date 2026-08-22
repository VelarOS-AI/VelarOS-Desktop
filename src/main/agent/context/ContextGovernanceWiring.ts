import { appendFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  type ContextClassificationInput,
  ContextDedupeVetoTarget,
  ContextEpochRequestToolName,
  type ContextMigrationEventSink,
  type ContextRecordClassifier,
  JsonlContextMigrationEventSink,
} from '@velaros-ai/agent'
import { isEmpty, isNull, isPlainObject, trimmedStringOrEmpty } from '@velaros-ai/core'
import { logRuntime } from '@velaros-ai/core/logger'

import { storagePathService } from '../../storage/core/PathService'

const log = logRuntime.tag('ContextGovernanceWiring')

/** 目录内最多保留多少个会话迁移日志文件，超出按 mtime 淘汰最旧。 */
const MaxMigrationLogFiles = 24
/** 单个会话日志的滚动上限；超过后清空重写（观测数据，最近的比最全的有用）。 */
const MaxMigrationLogBytes = 2_000_000
/** 每建多少个会话 sink 顺带淘汰一次旧日志（装配那一刻只跑一次的话，长跑机器会涨到几百个文件）。 */
const PruneEveryNewSinks = 16

function sanitizeSessionFileName(sessionId: string): string {
  return sessionId.replaceAll(/[^\w.-]+/gu, '_').slice(0, 120) || 'unknown-session'
}

function pruneOldMigrationLogs(dir: string): void {
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.jsonl'))
    .map((name) => {
      const filePath = join(dir, name)
      return { filePath, mtimeMs: statSync(filePath).mtimeMs }
    })
    .sort((left, right) => right.mtimeMs - left.mtimeMs)

  for (const { filePath } of files.slice(MaxMigrationLogFiles)) {
    unlinkSync(filePath)
  }
}

/**
 * 构建驻留迁移事件汇工厂，接到应用存储：每个会话一个 JSONL。
 *
 * 这条流是 v1 注意力 replay 的继任者，且严格更全——v1 只记路由打分，这里记的是**每一次驻留态
 * 变化**（含因果与 token 差）加上每一次 fault，所以"这条记录现在为什么在/不在上下文里"随时可答。
 * 也是 B4 离线重放的输入。
 *
 * 落盘目录不可用时返回 null（无持久化降级），治理链路照跑——日志写不了不是停止治理的理由。
 */
export function createContextMigrationSinkFactory(): Nullable<
  (sessionId: string) => Nullable<ContextMigrationEventSink>
> {
  try {
    const dir = storagePathService.getContextMigrationsDir()
    pruneOldMigrationLogs(dir)
    log.info('context migration event persistence installed', { dir })
    let createdSinks = 0
    return (sessionId) => {
      createdSinks += 1
      // 装配那一刻淘汰一次不够：进程内新建多少会话就长多少文件（注册表上限 128 > 保留上限 24）。
      if (createdSinks % PruneEveryNewSinks === 0) tryPruneOldMigrationLogs(dir)
      const filePath = join(dir, `${sanitizeSessionFileName(sessionId)}.jsonl`)
      const writer = createBufferedJsonlWriter(filePath)
      return new JsonlContextMigrationEventSink({ write: writer })
    }
  } catch (error) {
    log.warn('context migration event persistence unavailable; governance continues without it', {
      error: String(error),
    })
    return null
  }
}

function tryPruneOldMigrationLogs(dir: string): void {
  try {
    pruneOldMigrationLogs(dir)
  } catch (error) {
    // arch-guard:silent-catch-ok 观测日志淘汰失败不影响治理，降级为一行诊断。
    log.debug('prune context migration logs failed', { error: String(error) })
  }
}

/**
 * 缓冲式 JSONL 行写入器：同一 tick 内的事件攒成一次 append。
 *
 * 每一次驻留态变化都会调这里——含每轮准入的每条消息，以及账本整本重建时的**全量**再准入。
 * 逐条 `statSync + appendFileSync` 等于一次 500 条消息的回卷在 Electron 主线程上打 1000 次同步
 * fs 调用，而这条流是纯旁路观测（desktop-wiring 优化 3）。两点收敛：
 *  ① 文件尺寸缓存在闭包里（写入时自增，只在首次与滚动后重新读），把 stat 从「每条一次」降到「每文件一次」；
 *  ② 按微任务批量拼行，一次 append 落一批——治理的事件是成批产生的，批内不需要中间可见性。
 *
 * 抛错交给 `JsonlContextMigrationEventSink` 吞（它按端口契约自行隔离 IO 失败）：
 * 观测日志写不进去是可接受的降级，把治理链路带崩不是。
 */
function createBufferedJsonlWriter(filePath: string): (line: string) => void {
  let sizeBytes: Nullable<number> = null
  let pending: string[] = []
  let scheduled = false

  const flush = (): void => {
    scheduled = false
    if (isEmpty(pending)) return

    const chunk = `${pending.join('\n')}\n`
    pending = []
    if (isNull(sizeBytes)) sizeBytes = readFileSizeBytes(filePath)

    if (sizeBytes > MaxMigrationLogBytes) {
      writeFileSync(filePath, chunk, 'utf8')
      sizeBytes = Buffer.byteLength(chunk, 'utf8')
      return
    }

    appendFileSync(filePath, chunk, 'utf8')
    sizeBytes += Buffer.byteLength(chunk, 'utf8')
  }

  return (line) => {
    pending.push(line)
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      try {
        flush()
      } catch (error) {
        // arch-guard:silent-catch-ok 微任务里抛出去就是未捕获拒绝：这里必须自己吞，
        // 且要把尺寸缓存作废（写失败后闭包里的尺寸不再可信）。
        sizeBytes = null
        log.debug('append context migration lines failed', { error: String(error) })
      }
    })
  }
}

function readFileSizeBytes(filePath: string): number {
  try {
    return statSync(filePath).size
  } catch {
    // arch-guard:silent-catch-ok 文件还不存在 = 尺寸 0，交给 append 建它。
    return 0
  }
}

/**
 * 浏览器页面快照工具族：同一个 target 反复取的**同一份易变事实**。
 *
 * 治理语义有两条：`refetchable`（原文丢了再跑一次就能拿回来，所以 I0 逐出优先）与去重
 * （同 target 的旧快照被新快照取代——相似而过时的内容比无关内容更毒）。快照工具两条都吃。
 */
const BrowserSnapshotToolNames = new Set([
  'browser:inspect_page',
  'browser:observe_actions',
  'browser:query_elements',
])

/**
 * 文件读取工具族：可重取，但**不去重**。
 *
 * 与快照工具的差别是刻意的：连读同一个文件两次通常意味着中间改过它，把旧的那次判为"过时快照"
 * 会把 edit 前后的对照证据吞掉。可重取给 I0 一个便宜的逐出候选，这就够了。
 */
const FileReadToolNames = new Set(['project:read', 'system:read'])
/** 召回结果已经证明当前阶段需要原文；短期重新驻留，避免下一轮再次缺页。 */
const ContextRecallToolName = 'context:recall'
/** 权限与确认结论属于治理证据，不能由内容密度或年龄推断为可丢弃。 */
const GovernanceDecisionToolNames = new Set([
  'interaction:confirm',
  'browser:handle_permission',
  'context:handoff',
])

/**
 * 浏览器快照族的去重目标：当前页 + **该次调用问的是页面的哪一面**。
 *
 * 只写常量 `browser-active-page` 的话，`query_elements({selector:'.price'})` 与
 * `query_elements({selector:'.title'})` 同 key，先取到的价格会被后取的标题判成"过时快照"折掉
 * ——丢的不是过时快照，是同一页面的另一份事实（审计 U15）。inspect_page 没有这种参数轴
 * （它就是"读当前页正文"），保持常量即可。
 */
function resolveBrowserSnapshotTarget(input: ContextClassificationInput): string {
  const args = isPlainObject(input.toolArgs) ? input.toolArgs : {}
  const facet =
    input.toolName === 'browser:query_elements'
      ? args.selector
      : input.toolName === 'browser:observe_actions'
        ? args.instruction
        : null
  const normalized = trimmedStringOrEmpty(facet)

  return normalized ? `browser-active-page::${normalized}` : 'browser-active-page'
}

/**
 * Desktop 领域语义分类器：agent 包不认工具名单（B0 裁决），领域语义由宿主注入。
 *
 * 分类器返回 nullish = "我不表态"。agent 包对未知工具保守判为不可重取；只有宿主明确知道读取操作
 * 无副作用时才允许重跑。已有 payloadRef 的结果仍可直接 page-out，不需要重跑外部工具。
 */
export function createDesktopContextRecordClassifier(): ContextRecordClassifier {
  return {
    isRefetchable: (input: ContextClassificationInput): LooseOptional<boolean> => {
      if (!input.toolName) return undefined
      // 蒸馏便签是压缩的产物本身，没有"再跑一次就能拿回来"这回事（下面还会把它钉住）。
      if (input.toolName === ContextEpochRequestToolName) return false
      if (input.toolName === ContextRecallToolName) return false
      if (GovernanceDecisionToolNames.has(input.toolName)) return false
      if (BrowserSnapshotToolNames.has(input.toolName)) return true
      if (FileReadToolNames.has(input.toolName)) return true

      return undefined
    },
    resolveDedupeTarget: (input: ContextClassificationInput): LooseOptional<string> => {
      if (!input.toolName) return undefined
      if (BrowserSnapshotToolNames.has(input.toolName)) return resolveBrowserSnapshotTarget(input)

      // 文件读与蒸馏便签**显式否决**去重，而不是弃权：弃权会回落结构信号，把 args 里的绝对路径
      // 当成去重目标——`system:read('/tmp/a.log', 1..120)` 与续读的 `120..240` 就同 key，
      // 前一页被当"过时快照"折掉；改文件前后各读一次同样只剩后一次（审计 U42/U24）。
      if (FileReadToolNames.has(input.toolName)) return ContextDedupeVetoTarget
      if (input.toolName === ContextEpochRequestToolName) return ContextDedupeVetoTarget
      if (input.toolName === ContextRecallToolName) return ContextDedupeVetoTarget
      if (GovernanceDecisionToolNames.has(input.toolName)) return ContextDedupeVetoTarget

      // 其余一律不表态；未知工具不会因 args 里恰好有 url/path 就被判成安全可重跑。
      return undefined
    },
    isPinned: (input: ContextClassificationInput): LooseOptional<boolean> => {
      // `context:distill` 的工具描述对模型作出过承诺：「蒸馏便签本身不会被折叠，是压缩后仍在的
      // 断点锚」。这条承诺此前没有任何机制兑现——便签是普通 tool-result，两轮后就能被当陈旧快照
      // 逐出（审计 U24）。pinned 兑现的是**完全免疫**：治理器不把 pinned 记录收进降级候选，也
      // 不把它放进蒸馏段，所以便签连 EXCERPT 都不会被降；账本层的 EXCERPT 地板只是拦住绕过候选
      // 集的直接迁移的第二道保险（审计 R7：此处曾写成"可以变薄"，与实现不符）。
      // 便签本来就短，占住的预算可以忽略；真正的代价在超长记录上，那类记录不该走 pinned。
      if (input.toolName === ContextEpochRequestToolName) return true
      if (input.toolName && GovernanceDecisionToolNames.has(input.toolName)) return true

      return undefined
    },
    resolveWarmLeaseTurns: (input: ContextClassificationInput): LooseOptional<number> => {
      // 召回是最直接的需求信号：结果至少跨过一个多步执行阶段，原记录本身还会由 fault 租约保护。
      if (input.toolName === ContextRecallToolName) return 16
      return undefined
    },
  }
}
