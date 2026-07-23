// 用途：把现有 ChatStateStore 会话存档（manifest.json + message chunks + PayloadStore blob）**只读**投影成
//       SessionStore 树形账本的 entry draft 序列，并如实登记无法归位的形状（切写阶段的形状缺口账）。
//       WS2 阶段 A 验证专用——不改现有 store 一行、不接线任何生产路径。
//
// 归位规则（宪章 §6 会话树 entry 类型学）：
//   - 消息文本 → MessageEntry（ModelMessage strict wire：role + text/tool-call/tool-result parts）；
//   - 工具调用块 → assistant 消息里的 tool-call part + 紧随一条 role:'tool' 的 tool-result 消息（inline
//     result 优先，缺失时按 payload ref 读 blob）；
//   - 其余块（thinking / html-artifact / user-action-card / 未知）→ CustomEntry（落盘不进上下文），并登记缺口；
//   - 无法归位的会话级形状（多 timeline 分支 / 无持久化压缩摘要 / runtime 元数据）→ 登记为会话级缺口。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** wire 消息角色集（对齐 kernel-protocol ModelMessageRoleSchema）。 */
const WIRE_ROLES = new Set(['system', 'user', 'assistant', 'tool'])

/** 判平坦对象（非数组、非 null 的对象）。 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 递归收集目录下所有 .json 文件路径。 */
function collectJsonFiles(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) collectJsonFiles(full, out)
    else if (entry.name.endsWith('.json')) out.push(full)
  }
  return out
}

/** 载入某 timeline 的消息（按 chunk.start 排序拼接），并返回存档里出现过的全部 timeline key。 */
function loadTimelineMessages(archiveDir, activeKey) {
  const messagesDir = join(archiveDir, 'messages')
  const chunks = []
  const timelineKeys = new Set()
  for (const file of collectJsonFiles(messagesDir)) {
    let chunk
    try {
      chunk = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      continue // 坏 chunk 交由上层 harness 的会话失败明细体现；本读取只做尽力而为
    }
    const key = typeof chunk.timelineKey === 'string' ? chunk.timelineKey : ''
    timelineKeys.add(key)
    if (key === activeKey) chunks.push(chunk)
  }
  chunks.sort((a, b) => (a.start ?? 0) - (b.start ?? 0))
  const messages = []
  for (const chunk of chunks) for (const m of chunk.messages ?? []) messages.push(m)
  return { messages, timelineKeys: [...timelineKeys] }
}

/** 尝试从 PayloadStore blob 目录按 hash 读回一个工具结果（阶段 A 真机数据里 0 命中，为完备保留）。 */
function readToolPayloadBlob(archiveDir, hash) {
  if (typeof hash !== 'string' || hash.length === 0) return { found: false, value: null }
  const path = join(archiveDir, 'payloads', 'tools', `${hash}.json`)
  if (!existsSync(path)) return { found: false, value: null }
  try {
    return { found: true, value: JSON.parse(readFileSync(path, 'utf8')) }
  } catch {
    return { found: false, value: null }
  }
}

/** 把 tool-call 块的 args 强制成 wire input 需要的 record；非 record 时空对象兜底并登记。 */
function coerceToolInput(args, gaps, sessionId) {
  if (isPlainObject(args)) return args
  if (args === undefined || args === null) return {}
  bumpGap(gaps, sessionId, 'tool-call:args-non-record', 'tool-call args 非 record，空对象兜底')
  return {}
}

/** 缺口计数器。 */
function bumpGap(gaps, sessionId, kind, detail) {
  const key = `${kind}`
  const existing = gaps.get(key)
  if (existing) {
    existing.count += 1
    return
  }
  gaps.set(key, { sessionId, kind, detail, count: 1 })
}

/**
 * 投影一个会话存档为 { drafts, gaps }。
 *
 * @param {string} sessionDir 会话目录（含 archive/）。
 * @returns {{ sessionId: string, drafts: object[], gaps: object[], messageCount: number }}
 */
export function convertSessionToLedgerDrafts(sessionDir) {
  const archiveDir = join(sessionDir, 'archive')
  const manifestPath = join(archiveDir, 'manifest.json')
  const gaps = new Map()
  if (!existsSync(manifestPath)) return { sessionId: basename(sessionDir), drafts: [], gaps: [], messageCount: 0, convertible: false }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const sessionId = manifest.sessionId ?? basename(sessionDir)
  const activeKey = manifest.activeTimelineKey ?? ''

  const { messages, timelineKeys } = loadTimelineMessages(archiveDir, activeKey)

  // 会话级缺口：多 timeline（分支）只投影 active spine；无持久化压缩摘要；runtime 元数据不投影。
  const otherTimelines = timelineKeys.filter((k) => k !== activeKey && k !== '')
  if (otherTimelines.length > 0) {
    bumpGap(gaps, sessionId, 'session:multi-timeline', `${otherTimelines.length} 条旁支 timeline 未投影（只取 active spine，分支 fork 点重建属阶段 B）`)
  }
  bumpGap(gaps, sessionId, 'session:no-compaction-source', '当前存储不持久化压缩摘要文本，CompactionEntry 无来源形状（阶段 B：压缩须写 entry）')
  if (Array.isArray(manifest.session?.messageRunMarkers) && manifest.session.messageRunMarkers.length > 0) {
    bumpGap(gaps, sessionId, 'session:manifest-runtime-dropped', 'messageRunMarkers / workspaceCheckpointDiff / runtime 状态属会话运行态，非转录 wire，不投影')
  }

  const drafts = []
  for (const message of messages) {
    projectMessage(message, archiveDir, sessionId, drafts, gaps)
  }

  return {
    sessionId,
    drafts,
    gaps: [...gaps.values()],
    messageCount: messages.length,
    convertible: true,
  }
}

/** 投影单条 renderer 消息 → 0..n 个 entry draft。 */
function projectMessage(message, archiveDir, sessionId, drafts, gaps) {
  const role = message.role
  if (!WIRE_ROLES.has(role)) {
    bumpGap(gaps, sessionId, 'message:unknown-role', `角色 ${role} 不在 wire role 集，整条消息登记为 custom`)
    drafts.push({ type: 'custom', customType: `legacy-message:${role}`, data: message })
    return
  }

  // runId / turnId / timestamp 不进 MessageEntry（entry 只有引擎 createdAt）——登记一次。
  if (message.runId || message.turnId || message.timestamp) {
    bumpGap(gaps, sessionId, 'message:metadata-dropped', 'runId / turnId / 原始 timestamp 未进 entry 模型（createdAt 为账本追加时刻，非原始消息时刻）')
  }

  const parts = []
  const trailing = [] // tool-result 消息 + custom 块，紧随本条消息之后追加
  for (const block of message.blocks ?? []) {
    switch (block.type) {
      case 'text': {
        parts.push({ type: 'text', text: typeof block.text === 'string' ? block.text : '' })
        break
      }
      case 'tool-call': {
        parts.push({
          type: 'tool-call',
          toolCallId: String(block.toolCallId ?? ''),
          toolName: String(block.toolName ?? ''),
          input: coerceToolInput(block.args, gaps, sessionId),
        })
        const resolved = resolveToolResult(block, archiveDir, gaps, sessionId)
        if (resolved.present) {
          trailing.push({
            type: 'message',
            message: {
              role: 'tool',
              content: [
                {
                  type: 'tool-result',
                  toolCallId: String(block.toolCallId ?? ''),
                  toolName: String(block.toolName ?? ''),
                  output: resolved.output,
                },
              ],
            },
          })
        }
        break
      }
      case 'thinking':
      case 'html-artifact':
      case 'user-action-card': {
        bumpGap(gaps, sessionId, `block:${block.type}`, `${block.type} 块非 wire part，登记为 custom entry（落盘不进上下文）`)
        trailing.push({ type: 'custom', customType: `legacy-block:${block.type}`, data: block })
        break
      }
      default: {
        bumpGap(gaps, sessionId, 'block:unknown', `未知块类型 ${block.type}，登记为 custom entry`)
        trailing.push({ type: 'custom', customType: `legacy-block:${block.type ?? 'unnamed'}`, data: block })
      }
    }
  }

  if (parts.length > 0) {
    drafts.push({ type: 'message', message: { role, content: parts } })
  } else if (trailing.length === 0) {
    bumpGap(gaps, sessionId, 'message:empty-content-skipped', '消息无 wire part 也无可登记块，整条跳过')
  } else {
    bumpGap(gaps, sessionId, 'message:empty-content-skipped', '消息无 wire part（仅非 wire 块），MessageEntry 跳过，块另登记 custom')
  }
  for (const entry of trailing) drafts.push(entry)
}

/** 解析 tool-call 块的结果：inline result 优先，缺失时尝试 payload blob，均无则登记缺口。 */
function resolveToolResult(block, archiveDir, gaps, sessionId) {
  if (block.result !== undefined && block.result !== null) return { present: true, output: block.result }
  const ref = block.serializedResultRef ?? block.resultRef ?? block.resultStoredInWorkspace
  if (typeof ref === 'string') {
    const blob = readToolPayloadBlob(archiveDir, ref)
    if (blob.found) {
      bumpGap(gaps, sessionId, 'tool-result:payload-blob-hydrated', 'tool 结果从 PayloadStore blob 回填')
      return { present: true, output: blob.value }
    }
  }
  bumpGap(gaps, sessionId, 'tool-call:missing-result', 'tool-call 无 inline 结果也无可读 blob（运行中/中止的调用），无 tool-result 消息')
  return { present: false, output: null }
}

/** 取路径末段（避免额外依赖 path.basename 的语义差异）。 */
function basename(p) {
  const parts = p.split(/[\\/]/u).filter(Boolean)
  return parts[parts.length - 1] ?? p
}
