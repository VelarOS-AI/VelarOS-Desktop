import { appendFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  type ContextClassificationInput,
  type ContextMigrationEventSink,
  type ContextRecordClassifier,
  JsonlContextMigrationEventSink,
} from '@velaros-ai/agent'
import { logRuntime } from '@velaros-ai/core/logger'

import { storagePathService } from '../../storage/core/PathService'

const log = logRuntime.tag('ContextGovernanceWiring')

/** 目录内最多保留多少个会话迁移日志文件，超出按 mtime 淘汰最旧。 */
const MaxMigrationLogFiles = 24
/** 单个会话日志的滚动上限；超过后清空重写（观测数据，最近的比最全的有用）。 */
const MaxMigrationLogBytes = 2_000_000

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
    return (sessionId) => {
      const filePath = join(dir, `${sanitizeSessionFileName(sessionId)}.jsonl`)
      return new JsonlContextMigrationEventSink({
        write: (line) => appendMigrationLine(filePath, line),
      })
    }
  } catch (error) {
    log.warn('context migration event persistence unavailable; governance continues without it', {
      error: String(error),
    })
    return null
  }
}

/**
 * 追加一行 JSONL；超过滚动上限时清空重写。
 *
 * 抛错交给 `JsonlContextMigrationEventSink` 吞（它按端口契约自行隔离 IO 失败）：
 * 观测日志写不进去是可接受的降级，把治理链路带崩不是。
 */
function appendMigrationLine(filePath: string, line: string): void {
  const sizeBytes = readFileSizeBytes(filePath)
  if (sizeBytes > MaxMigrationLogBytes) {
    writeFileSync(filePath, `${line}\n`, 'utf8')
    return
  }

  appendFileSync(filePath, `${line}\n`, 'utf8')
}

function readFileSizeBytes(filePath: string): number {
  try {
    return statSync(filePath).size
  } catch {
    // 文件还不存在 = 尺寸 0，交给 append 建它。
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

/**
 * Desktop 领域语义分类器：agent 包不认工具名单（B0 裁决），领域语义由宿主注入。
 *
 * 刻意只声明这两族。分类器返回 nullish = "我不表态"，回落 agent 包的结构默认
 * （带资源定位符的工具结果即可重取），所以名单短不等于覆盖差——它只在结构信号不够用的地方发言。
 */
export function createDesktopContextRecordClassifier(): ContextRecordClassifier {
  return {
    isRefetchable: (input: ContextClassificationInput): LooseOptional<boolean> => {
      if (!input.toolName) return undefined
      if (BrowserSnapshotToolNames.has(input.toolName)) return true
      if (FileReadToolNames.has(input.toolName)) return true

      return undefined
    },
    resolveDedupeTarget: (input: ContextClassificationInput): LooseOptional<string> => {
      // 只有快照族参与去重；其余一律不表态，交回结构信号（参数里的 url/path 定位符）。
      if (!input.toolName || !BrowserSnapshotToolNames.has(input.toolName)) return undefined

      // 浏览器快照的"目标"就是当前页：同一会话内连续两次 inspect 即前一次过时。
      // 结构信号在这里不够用——inspect_page 的参数常常不带 URL（它读的是"当前页"）。
      return 'browser-active-page'
    },
  }
}
