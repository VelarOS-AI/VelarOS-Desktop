// 用途：把现有 ChatStateStore 会话存档（manifest.json + message chunks + PayloadStore blob）**只读**投影成
//       SessionStore 树形账本的 entry draft 序列。WS2 阶段 A/B 验证专用——不改现有 store 一行、不接线任何
//       生产路径。
//
// 本文件只负责 **disk → 归一化投影输入** 这一层薄壳：读 manifest（活跃 timeline / runtime marker）、按
// timeline 拼 message chunks、把 offloaded 结果 blob 读取器注入。真正的归位规则（§6 entry 类型学）住在
// 主进程与镜像共用的**唯一投影权威** apps/desktop/src/main/chat/ledger/chatSessionLedgerProjection.ts，
// 磁盘转换器与影子镜像共用同一套规则，杜绝双投影漂移（§12.7 两个表示之间最多一个转换器）。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { projectChatSessionToLedgerDrafts } from '../../apps/desktop/src/main/chat/ledger/chatSessionLedgerProjection.ts'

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

/**
 * 投影一个会话存档为 { drafts, gaps }（委托共用投影权威，只在此拼归一化输入）。
 *
 * @param {string} sessionDir 会话目录（含 archive/）。
 * @returns {{ sessionId: string, drafts: object[], gaps: object[], messageCount: number, convertible: boolean }}
 */
export function convertSessionToLedgerDrafts(sessionDir) {
  const archiveDir = join(sessionDir, 'archive')
  const manifestPath = join(archiveDir, 'manifest.json')
  if (!existsSync(manifestPath))
    return { sessionId: basename(sessionDir), drafts: [], gaps: [], messageCount: 0, convertible: false }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const sessionId = manifest.sessionId ?? basename(sessionDir)
  const activeTimelineKey = manifest.activeTimelineKey ?? ''
  const { messages, timelineKeys } = loadTimelineMessages(archiveDir, activeTimelineKey)
  const runMarkers = manifest.session?.messageRunMarkers
  const hasRuntimeMarkers = Array.isArray(runMarkers) && runMarkers.length > 0

  const projection = projectChatSessionToLedgerDrafts({
    sessionId,
    activeTimelineKey,
    timelineKeys,
    messages,
    hasRuntimeMarkers,
    resolveOffloadedToolResult: (ref) => readToolPayloadBlob(archiveDir, ref),
  })

  return {
    sessionId: projection.sessionId,
    drafts: projection.drafts,
    gaps: projection.gaps,
    messageCount: projection.messageCount,
    convertible: true,
  }
}

/** 取路径末段（避免额外依赖 path.basename 的语义差异）。 */
function basename(p) {
  const parts = p.split(/[\\/]/u).filter(Boolean)
  return parts[parts.length - 1] ?? p
}
