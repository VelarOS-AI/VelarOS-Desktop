// 域：会话账本的 JSONL 磁盘形状（宪章 §6「会话账本的数据契约进 kernel-protocol，实现不进核」）。
//
// 每会话单文件 append-only 账本，一行一条 {@link SessionEntry}（JSON）。本文件只管**字节 ↔ entry**
// 的纯转换与崩溃安全读取：
//   - 规范序列化（键序稳定）——让「写盘→重读」逐字节可比，是存储级验证 harness 的地基；
//   - 尾行损坏容忍——最后一行半截（崩溃在 write 中途）时截断到最后完整行并告警；中段损坏不容忍（抛错）。
import { existsSync } from 'node:fs'
import { open, readFile } from 'node:fs/promises'

import { isArray, isEmpty, isNull, isRecord } from '@velaros/core'
import { type SessionEntry, SessionEntrySchema } from '@velaros/kernel-protocol'

/** 账本行分隔符：始终以 `\n` 结尾写入，便于崩溃时区分「完整行」与「半截尾行」。 */
export const LEDGER_LINE_SEPARATOR = '\n'

/** 账本行分隔符的字节值（`\n` = 0x0A）；用于字节级偏移计算（canonical JSON 内部的换行已转义成 `\\n`，不会撞到）。 */
const LINE_FEED_BYTE = 0x0a

/** 读取账本的结果：解析出的 entry 序列 + 是否发生过尾行截断修复。 */
export interface LedgerReadResult {
  entries: SessionEntry[]
  /** 是否检测到并跳过了半截尾行（调用方据此决定是否回写修复）。 */
  truncatedTail: boolean
}

/** 规范 JSON 序列化：递归按键名排序，保证同一 entry 落盘字节稳定（跨进程、跨重放一致）。 */
export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(sortValue(value))
}

/** 把一条 entry 序列化成账本行（含行尾分隔符）。 */
export function serializeLedgerLine(entry: SessionEntry): string {
  return `${canonicalJsonStringify(entry)}${LEDGER_LINE_SEPARATOR}`
}

/**
 * 崩溃安全读取账本文件。
 *
 * 不存在 → 空账本。存在 → 逐行解析：首个解析失败的行若是**最后一行**，判为半截尾行，截断并标记
 * `truncatedTail`；若出现在中段，判为不可容忍的损坏，抛错（宪章 §6 只承诺尾行容忍）。
 */
export async function readLedgerFile(path: string): Promise<LedgerReadResult> {
  if (!existsSync(path)) return { entries: [], truncatedTail: false }

  const raw = await readFile(path, 'utf-8')
  return parseLedgerText(raw, path)
}

/** {@link readLedgerFile} 的纯文本内核，抽出便于单点复用与推理。 */
export function parseLedgerText(raw: string, path: string): LedgerReadResult {
  const lines = raw.split(LEDGER_LINE_SEPARATOR)
  // 以分隔符结尾时最后一段是空串，非账本行；去掉尾部空串再逐行解析。
  while (!isEmpty(lines) && isEmpty(lines[lines.length - 1])) lines.pop()

  const entries: SessionEntry[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const parsed = tryParseEntryLine(lines[index])
    if (parsed) {
      entries.push(parsed)
      continue
    }
    const isLastLine = index === lines.length - 1
    if (isLastLine) return { entries, truncatedTail: true }
    throw new Error(
      `session ledger corrupted at interior line ${index + 1} of ${lines.length} (${path})`
    )
  }
  return { entries, truncatedTail: false }
}

/** 解析单行为 entry；不可解析或不满足 schema 时返回 null，由调用方按尾行/中段区分处理。 */
function tryParseEntryLine(line: string): Nullable<SessionEntry> {
  let json: unknown
  try {
    json = JSON.parse(line)
  } catch {
    return null // arch-guard:silent-catch-ok 半截/非法行由调用方按位置判尾行容忍或中段抛错，此处只做「不可解析」信号
  }
  const parsed = SessionEntrySchema.safeParse(json)
  return parsed.success ? parsed.data : null
}

/**
 * 「前 N 条完整行」的字节长度：扫描第 N 个 `\n` 字节所在位置 + 1（含该换行符）。
 *
 * N ≤ 0 返回 0（截空）；完整行不足 N 条返回 null（无法定位，调用方按需回落）。字节级扫描保证多字节 UTF-8
 * 内容也能算出**精确截断偏移**（entry 内部的换行在 canonical JSON 里已转义成 `\\n`，不会误计）。
 */
export function completeLineByteLength(buffer: Buffer, lineCount: number): Nullable<number> {
  if (lineCount <= 0) return 0
  let seen = 0
  for (let i = 0; i < buffer.length; i += 1) {
    if (buffer[i] !== LINE_FEED_BYTE) continue
    seen += 1
    if (seen === lineCount) return i + 1
  }
  return null
}

/**
 * 把账本文件截断到「前 `entryCount` 条完整行」的字节边界（`ftruncate` + `fsync`）。
 *
 * 崩溃安全的尾部修复原语（宪章 §1 数据根单写者 + 任务 P1-3）：**只缩短文件、绝不重写已提交的前缀字节**——
 * 与「读全量 → `writeFile` 整文件重写」相反，后者崩在重写中途会抹掉已 fsync 的完整后缀。用途三处同源：
 *   - `SessionLedger` 开档尾行修复（截掉半截尾行）；
 *   - 影子镜像 crash residue 回收（账本领先 sidecar 时截回 sidecar 已确认的条数）；
 *   - 影子镜像 sidecar 缺失迁移（`entryCount=0` 截空后从头重镜像）。
 *
 * 文件不存在、或完整行不足 `entryCount` 条(目标偏移 = 文件长度或更长)时为 no-op；仅当存在**多余字节**
 * (残留完整行 / 半截尾行)时才 truncate。返回是否真的截断过。
 */
export async function truncateLedgerToEntryCount(path: string, entryCount: number): Promise<boolean> {
  if (!existsSync(path)) return false
  const buffer = await readFile(path)
  const offset = completeLineByteLength(buffer, entryCount)
  // 完整行不足 entryCount（offset=null）：无法把文件"补长"，留给上层按 sidecar>ledger 分支处理。
  if (isNull(offset)) return false
  if (offset >= buffer.length) return false // 已恰好对齐（含末尾换行），无多余字节
  const handle = await open(path, 'r+')
  try {
    await handle.truncate(offset)
    await handle.sync() // fsync：截断落盘，崩溃安全
  } finally {
    await handle.close()
  }
  return true
}

/** 递归排序对象键，数组保序，标量原样返回。 */
function sortValue(value: unknown): unknown {
  if (isArray(value)) return value.map(sortValue)
  if (isRecord(value)) {
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(value).sort()) sorted[key] = sortValue(value[key])
    return sorted
  }
  return value
}
