/**
 * 工具使用离线分析器（只读，事后统计）。
 *
 * 遍历本机聊天存档（v6 布局：storage/chat/sessions/<member>/archive/），把「哪个会话、
 * 在什么时间、属于哪个工作区、执行了什么任务、每个工具成功/失败多少次、失败原因是什么」
 * 全部算出来，产出一份 Markdown 报告（可选 JSON），供开发者做后续分析。
 *
 * 设计要点：
 *  - 纯只读、零运行时开销：不往 app 的热保存路径加任何写盘，信息全部复用已落盘的
 *    manifest + message chunk。
 *  - 版本防护是「降级 + 告警」而非崩溃：磁盘 schema 版本与本脚本的期望不一致时，仍尽力
 *    best-effort 解析并出数，但在报告顶部打红字警告，提示开发者回去核对 StateStore.ts。
 *    这样将来结构升级脚本不会「g」，只会提醒你复核。
 *  - 工具调用抽取用递归遍历 + 按 toolCallId 去重，不写死 block 路径，天然兼容主线消息、
 *    子 Agent 线程以及未来可能的嵌套结构。
 *
 * schema 真值来源：src/main/storage/chat/StateStore.ts
 * 运行：bun --conditions=source scripts/analyzeToolUsage.ts [选项]
 *   （无三方依赖，纯 node 内置 fs/path/os，用 node 亦可）
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// ─── schema 期望版本（镜像 src/main/storage/chat/StateStore.ts；改动那边时同步这里） ──────
const EXPECTED_MANIFEST_VERSION = 6
const EXPECTED_CHUNK_VERSION = 1
const EXPECTED_WORKER_THREADS_VERSION = 1
const EXPECTED_WORKER_DETAIL_VERSION = 1

// ─── 磁盘布局常量（同上，来自 StateStore.ts 与 constants/storage.ts） ───────────────────
const APP_ROOT_DIR = 'storage'
const DEV_ROOT_DIR = '.data'
const CHAT_SUBPATH = ['chat', 'sessions'] as const
const ARCHIVE_DIR = 'archive'
const MANIFEST_FILE = 'manifest-v6.json'
const MESSAGES_DIR = 'messages'
const WORKER_THREADS_FILE = 'worker-threads-v1.json'
const WORKER_DETAIL_DIR = 'worker-thread-details'
/** 生产环境 Electron userData 目录名（app 的 productName）。 */
const PRODUCT_DIR = 'velaros-desktop'

// ─── CLI 选项 ─────────────────────────────────────────────────────────────────────────
interface Options {
  root?: string
  out: string
  json: boolean
  sessionRows: number
  includeWorkers: boolean
  space?: string
  since?: number
  until?: number
}

function parseArgs(argv: string[]): Options {
  const opts: Options = {
    out: join(process.cwd(), 'scratchpad', 'tool-usage-report.md'),
    json: false,
    sessionRows: 40,
    includeWorkers: true,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => argv[++i]
    switch (a) {
      case '--root':
        opts.root = next()
        break
      case '--out':
        opts.out = next()
        break
      case '--json':
        opts.json = true
        break
      case '--sessions':
        opts.sessionRows = Math.max(0, Number(next()) || 0)
        break
      case '--no-workers':
        opts.includeWorkers = false
        break
      case '--space':
        opts.space = next()
        break
      case '--since':
        opts.since = parseDateArg(next())
        break
      case '--until':
        opts.until = parseDateArg(next())
        break
      case '--help':
      case '-h':
        printHelp()
        process.exit(0)
        break
      default:
        console.warn(`[warn] 未知参数已忽略: ${a}`)
    }
  }
  return opts
}

function parseDateArg(v: string | undefined): number | undefined {
  if (!v) return undefined
  const t = Date.parse(v)
  return Number.isFinite(t) ? t : undefined
}

function printHelp(): void {
  console.log(`工具使用离线分析器

用法: bun --conditions=source scripts/analyzeToolUsage.ts [选项]

选项:
  --root <path>      指定 storage 根（默认自动探测：开发 .data/storage，生产 userData）
  --out <file>       Markdown 报告输出路径（默认 scratchpad/tool-usage-report.md）
  --json             同时输出同名 .json 结构化数据
  --sessions <N>     会话明细最多列出 N 行（默认 40，0 表示不列）
  --no-workers       不统计子 Agent 线程里的工具调用
  --space <name>     只统计某工作区（system|project|browser）
  --since <date>     只统计该日期之后更新的会话（如 2026-06-01）
  --until <date>     只统计该日期之前更新的会话
  -h, --help         显示帮助`)
}

// ─── 存储根探测 ───────────────────────────────────────────────────────────────────────
function resolveStorageRoot(explicit?: string): string {
  if (explicit) {
    const dir = existsSync(join(explicit, ...CHAT_SUBPATH)) ? explicit : join(explicit, APP_ROOT_DIR)
    if (!existsSync(join(dir, ...CHAT_SUBPATH)))
      fail(`--root 下找不到 ${CHAT_SUBPATH.join('/')}: ${explicit}`)
    return dir
  }
  const candidates = [
    join(process.cwd(), DEV_ROOT_DIR, APP_ROOT_DIR), // 开发
    join(homedir(), 'Library', 'Application Support', PRODUCT_DIR, APP_ROOT_DIR), // macOS 生产
    join(homedir(), '.config', PRODUCT_DIR, APP_ROOT_DIR), // Linux 生产
    join(process.env.APPDATA ?? '', PRODUCT_DIR, APP_ROOT_DIR), // Windows 生产
  ]
  for (const c of candidates) {
    if (c && existsSync(join(c, ...CHAT_SUBPATH))) return c
  }
  fail(
    `未能自动定位 storage 根，试过:\n  ${candidates.filter(Boolean).join('\n  ')}\n用 --root 手动指定。`,
  )
}

function fail(msg: string): never {
  console.error(`[error] ${msg}`)
  process.exit(1)
}

// ─── 数据模型 ─────────────────────────────────────────────────────────────────────────
type ToolStatus = 'ok' | 'failed' | 'incomplete'

interface ToolCallRecord {
  toolCallId: string
  toolName: string
  categoryId: string
  status: ToolStatus
  error?: string
  durationMs?: number
  timestamp?: number
  source: 'main' | 'worker'
}

interface SessionRecord {
  memberId: string
  sessionId: string
  title: string
  space: string
  /** 用户选择的模型/档位（可能是 AirJelly 的 `auto` 隐藏档，甚至为空）。 */
  selectedModel: string
  /** 本会话实际跑过的真实底层模型（从 turnContexts.roleRuntimeModel.providerModel 解析，去重）。 */
  actualModels: string[]
  rootPath?: string
  browserSiteUrl?: string
  createdAt?: number
  updatedAt?: number
  toolCalls: ToolCallRecord[]
  unexpectedSchema: boolean
}

interface Warnings {
  manifestVersions: Set<number | string>
  chunkVersions: Set<number | string>
  workerVersions: Set<number | string>
  parseErrors: string[]
}

// ─── 工具调用递归抽取（不写死 block 路径，抗结构变化） ──────────────────────────────────
function collectToolCalls(
  root: unknown,
  source: 'main' | 'worker',
  fallbackTs: number | undefined,
  out: Map<string, ToolCallRecord>,
): void {
  const seen = new Set<unknown>()
  const walk = (node: unknown, inheritedTs: number | undefined): void => {
    if (!node || typeof node !== 'object') return
    if (seen.has(node)) return
    seen.add(node)
    if (Array.isArray(node)) {
      for (const item of node) walk(item, inheritedTs)
      return
    }
    const obj = node as Record<string, unknown>
    // 消息节点带自身 timestamp，向下继承给其 block 的时间兜底
    const ts = typeof obj.timestamp === 'number' ? obj.timestamp : inheritedTs
    if (obj.type === 'tool-call' && typeof obj.toolName === 'string') {
      const rec = toToolCallRecord(obj, source, ts ?? fallbackTs)
      // 按 toolCallId 去重；先到者（主线）优先，避免主线/子线重复计数
      if (!out.has(rec.toolCallId)) out.set(rec.toolCallId, rec)
    }
    for (const key of Object.keys(obj)) walk(obj[key], ts)
  }
  walk(root, fallbackTs)
}

function toToolCallRecord(
  b: Record<string, unknown>,
  source: 'main' | 'worker',
  ts: number | undefined,
): ToolCallRecord {
  const error = normalizeErrorRaw(b.error)
  const startedAt = numOrUndef(b.startedAt)
  const finishedAt = numOrUndef(b.finishedAt)
  const hasResult = b.result !== undefined || typeof b.serializedResult === 'string' || b.resultStoredInWorkspace === true
  let status: ToolStatus
  if (error) status = 'failed'
  else if (finishedAt !== undefined || hasResult) status = 'ok'
  else status = 'incomplete' // 仍在跑 / 被中途打断，无结果无错误
  const durationMs =
    startedAt !== undefined && finishedAt !== undefined && finishedAt >= startedAt
      ? finishedAt - startedAt
      : undefined
  const toolCallId =
    typeof b.toolCallId === 'string' && b.toolCallId ? b.toolCallId : `anon:${source}:${Math.random()}`
  return {
    toolCallId,
    toolName: String(b.toolName),
    categoryId: typeof b.categoryId === 'string' ? b.categoryId : 'unknown',
    status,
    error: error || undefined,
    durationMs,
    timestamp: startedAt ?? ts,
    source,
  }
}

function numOrUndef(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

function normalizeErrorRaw(v: unknown): string {
  if (v === undefined || v === null) return ''
  const s = String(v).trim()
  return s
}

// ─── 失败原因归一化（把路径/id/数字抹成占位符再聚类） ──────────────────────────────────
function normalizeErrorKey(err: string): string {
  return (
    err
      .split('\n')[0] // 只取首行
      .replace(/[A-Za-z]:\\[^\s'"]+|\/[^\s'":]+/g, '<path>') // 绝对路径
      .replace(/\b[0-9a-f]{8,}\b/gi, '<id>') // 长 hex / uuid / hash
      .replace(/\b\d[\d.,]*\b/g, '<n>') // 数字
      .replace(/'[^']*'|"[^"]*"/g, '<str>') // 引号内容
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140) || '(空错误信息)'
  )
}

// ─── 单会话读取 ───────────────────────────────────────────────────────────────────────
function readSession(
  memberDir: string,
  memberId: string,
  opts: Options,
  warnings: Warnings,
): SessionRecord | null {
  const archiveDir = join(memberDir, ARCHIVE_DIR)
  const manifestPath = join(archiveDir, MANIFEST_FILE)
  if (!existsSync(manifestPath)) return null

  let manifest: Record<string, unknown>
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>
  } catch (e) {
    warnings.parseErrors.push(`${memberId}/manifest: ${(e as Error).message}`)
    return null
  }

  const version = manifest.version
  let unexpectedSchema = false
  if (version !== EXPECTED_MANIFEST_VERSION) {
    warnings.manifestVersions.add(version as number | string)
    unexpectedSchema = true
  }

  const session = (manifest.session ?? {}) as Record<string, unknown>
  const rec: SessionRecord = {
    memberId,
    sessionId: str(session.id) || memberId,
    title: str(session.title) || '(无标题)',
    space: str(session.space) || 'unknown',
    selectedModel: str(session.selectedModel) || '',
    actualModels: extractActualModels(session.turnContexts),
    rootPath: str(session.rootPath) || undefined,
    browserSiteUrl: str(session.browserSiteUrl) || undefined,
    createdAt: numOrUndef(session.createdAt),
    updatedAt: numOrUndef(session.updatedAt),
    toolCalls: [],
    unexpectedSchema,
  }

  // 时间/空间过滤（在读 chunk 前先判，省 IO）
  if (opts.space && rec.space !== opts.space) return null
  const filterTs = rec.updatedAt ?? rec.createdAt
  if (opts.since !== undefined && filterTs !== undefined && filterTs < opts.since) return null
  if (opts.until !== undefined && filterTs !== undefined && filterTs > opts.until) return null

  const calls = new Map<string, ToolCallRecord>()

  // 主线消息 chunk：messages/<hash>/<chunkId>.json（两级），递归读所有文件
  for (const file of walkFiles(join(archiveDir, MESSAGES_DIR))) {
    let chunk: Record<string, unknown>
    try {
      chunk = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    } catch (e) {
      warnings.parseErrors.push(`${memberId}/chunk: ${(e as Error).message}`)
      continue
    }
    if (chunk.version !== EXPECTED_CHUNK_VERSION) warnings.chunkVersions.add(chunk.version as number)
    collectToolCalls(chunk.messages ?? chunk, 'main', rec.createdAt, calls)
  }

  // 子 Agent 线程详情：worker-thread-details/*.json
  if (opts.includeWorkers) {
    for (const file of walkFiles(join(archiveDir, WORKER_DETAIL_DIR))) {
      let detail: Record<string, unknown>
      try {
        detail = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      } catch (e) {
        warnings.parseErrors.push(`${memberId}/worker-detail: ${(e as Error).message}`)
        continue
      }
      if (detail.version !== EXPECTED_WORKER_DETAIL_VERSION)
        warnings.workerVersions.add(detail.version as number)
      collectToolCalls(detail.workerThread ?? detail, 'worker', rec.createdAt, calls)
    }
    // 汇总文件（旧结构可能把线程直接放这里）
    const wtFile = join(archiveDir, WORKER_THREADS_FILE)
    if (existsSync(wtFile)) {
      try {
        const wt = JSON.parse(readFileSync(wtFile, 'utf8')) as Record<string, unknown>
        if (wt.version !== EXPECTED_WORKER_THREADS_VERSION)
          warnings.workerVersions.add(wt.version as number)
        collectToolCalls(wt.workerThreads ?? wt, 'worker', rec.createdAt, calls)
      } catch (e) {
        warnings.parseErrors.push(`${memberId}/worker-threads: ${(e as Error).message}`)
      }
    }
  }

  rec.toolCalls = [...calls.values()]
  return rec
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/**
 * 从 turnContexts 抽取本会话实际跑过的真实底层模型（去重、按首次出现排序）。
 *
 * AirJelly 等网关会把用户选的档位（如 `auto`）在运行时解析成真实模型，真实值落在
 * `roleRuntimeModel.providerModel`；`selectedModel` 只是用户选择、可能为空或为档位名。
 * 字段路径参见 packages/core/src/types/agent.ts 的 StreamTurnContextPayload。
 */
function extractActualModels(turnContexts: unknown): string[] {
  if (!Array.isArray(turnContexts)) return []
  const models: string[] = []
  for (const tc of turnContexts) {
    const rrm = (tc as Record<string, unknown>)?.roleRuntimeModel as
      | Record<string, unknown>
      | null
      | undefined
    if (!rrm) continue
    const real = str(rrm.providerModel) || str(rrm.model)
    if (real && !models.includes(real)) models.push(real)
  }
  return models
}

/** 会话在报告里展示的模型：优先真实模型，其次用户选择，最后 unknown。 */
function sessionModelLabel(s: SessionRecord): string {
  if (s.actualModels.length) return s.actualModels.join(', ')
  return s.selectedModel || 'unknown'
}

/** 会话在「按模型」聚合里的归属 key：单模型直接归它，多模型归 mixed。 */
function sessionModelKey(s: SessionRecord): string {
  if (s.actualModels.length === 1) return s.actualModels[0]
  if (s.actualModels.length > 1) return 'mixed'
  return s.selectedModel || 'unknown'
}

/** 递归列出目录下所有文件（目录不存在返回空）。 */
function walkFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  const stack = [dir]
  while (stack.length) {
    const cur = stack.pop()!
    let entries: string[]
    try {
      entries = readdirSync(cur)
    } catch {
      continue
    }
    for (const name of entries) {
      const p = join(cur, name)
      let st
      try {
        st = statSync(p)
      } catch {
        continue
      }
      if (st.isDirectory()) stack.push(p)
      else if (st.isFile()) out.push(p)
    }
  }
  return out
}

// ─── 聚合 ─────────────────────────────────────────────────────────────────────────────
interface Stat {
  calls: number
  ok: number
  failed: number
  incomplete: number
}
function emptyStat(): Stat {
  return { calls: 0, ok: 0, failed: 0, incomplete: 0 }
}
function addToStat(s: Stat, c: ToolCallRecord): void {
  s.calls++
  s[c.status]++
}
function successRate(s: Stat): string {
  const done = s.ok + s.failed
  return done ? `${((s.ok / done) * 100).toFixed(1)}%` : '—'
}

function percentile(sorted: number[], p: number): number | undefined {
  if (!sorted.length) return undefined
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
  return sorted[idx]
}

interface Analysis {
  sessions: SessionRecord[]
  global: Stat
  bySpace: Map<string, { stat: Stat; sessions: number }>
  byModel: Map<string, { stat: Stat; sessions: number }>
  byTool: Map<string, { stat: Stat; durations: number[] }>
  failures: Map<string, { count: number; tool: string; example: string }>
  timeRange: { min?: number; max?: number }
}

function analyze(sessions: SessionRecord[]): Analysis {
  const global = emptyStat()
  const bySpace = new Map<string, { stat: Stat; sessions: number }>()
  const byModel = new Map<string, { stat: Stat; sessions: number }>()
  const byTool = new Map<string, { stat: Stat; durations: number[] }>()
  const failures = new Map<string, { count: number; tool: string; example: string }>()
  let min: number | undefined
  let max: number | undefined

  for (const s of sessions) {
    const space = bySpace.get(s.space) ?? { stat: emptyStat(), sessions: 0 }
    space.sessions++
    bySpace.set(s.space, space)

    const modelKey = sessionModelKey(s)
    const model = byModel.get(modelKey) ?? { stat: emptyStat(), sessions: 0 }
    model.sessions++
    byModel.set(modelKey, model)

    for (const c of s.toolCalls) {
      addToStat(global, c)
      addToStat(space.stat, c)
      addToStat(model.stat, c)
      const tool = byTool.get(c.toolName) ?? { stat: emptyStat(), durations: [] }
      addToStat(tool.stat, c)
      if (c.durationMs !== undefined) tool.durations.push(c.durationMs)
      byTool.set(c.toolName, tool)

      if (c.timestamp !== undefined) {
        min = min === undefined ? c.timestamp : Math.min(min, c.timestamp)
        max = max === undefined ? c.timestamp : Math.max(max, c.timestamp)
      }

      if (c.status === 'failed' && c.error) {
        const key = `${c.toolName} :: ${normalizeErrorKey(c.error)}`
        const f = failures.get(key) ?? {
          count: 0,
          tool: c.toolName,
          example: `${s.memberId}${c.timestamp ? ' @' + fmtDate(c.timestamp) : ''}`,
        }
        f.count++
        failures.set(key, f)
      }
    }
  }
  return { sessions, global, bySpace, byModel, byTool, failures, timeRange: { min, max } }
}

// ─── 格式化 ───────────────────────────────────────────────────────────────────────────
function fmtDate(ts?: number): string {
  if (ts === undefined) return '—'
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
function fmtMs(ms?: number): string {
  if (ms === undefined) return '—'
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function renderMarkdown(a: Analysis, opts: Options, warnings: Warnings): string {
  const L: string[] = []
  const g = a.global
  L.push(`# 工具使用分析`)
  L.push('')
  L.push(
    `范围: ${fmtDate(a.timeRange.min)} → ${fmtDate(a.timeRange.max)} · ${a.sessions.length} 会话 · 生成于 ${fmtDate(Date.now())}`,
  )
  if (opts.space) L.push(`过滤: 仅工作区 \`${opts.space}\``)
  L.push('')

  // 版本告警横幅
  const versionIssues = [
    warnings.manifestVersions.size &&
      `manifest 版本出现非预期值 {${[...warnings.manifestVersions].join(', ')}}（期望 ${EXPECTED_MANIFEST_VERSION}）`,
    warnings.chunkVersions.size &&
      `chunk 版本非预期 {${[...warnings.chunkVersions].join(', ')}}（期望 ${EXPECTED_CHUNK_VERSION}）`,
    warnings.workerVersions.size &&
      `worker 线程版本非预期 {${[...warnings.workerVersions].join(', ')}}（期望 ${EXPECTED_WORKER_THREADS_VERSION}/${EXPECTED_WORKER_DETAIL_VERSION}）`,
  ].filter(Boolean) as string[]
  if (versionIssues.length) {
    L.push(`> ⚠️ **磁盘 schema 版本与脚本期望不一致，数据可能不完整——请核对 \`src/main/storage/chat/StateStore.ts\` 后更新本脚本顶部的 EXPECTED_* 常量。**`)
    for (const v of versionIssues) L.push(`> - ${v}`)
    L.push('')
  }

  L.push(`## 全局`)
  L.push('')
  L.push(
    `调用 **${g.calls}** · 成功 **${g.ok}** · 失败 **${g.failed}** · 未完成 ${g.incomplete} · 成功率 **${successRate(g)}**`,
  )
  L.push('')

  // 按工作区
  L.push(`## 按工作区`)
  L.push('')
  L.push(`| 工作区 | 会话 | 调用 | 成功 | 失败 | 未完成 | 成功率 |`)
  L.push(`|--------|-----:|-----:|-----:|-----:|-------:|-------:|`)
  for (const [space, v] of [...a.bySpace.entries()].sort((x, y) => y[1].stat.calls - x[1].stat.calls)) {
    L.push(
      `| ${space} | ${v.sessions} | ${v.stat.calls} | ${v.stat.ok} | ${v.stat.failed} | ${v.stat.incomplete} | ${successRate(v.stat)} |`,
    )
  }
  L.push('')

  // 按模型（真实底层模型；AirJelly 等隐藏档在此还原成实跑模型）
  L.push(`## 按模型（实际运行的底层模型）`)
  L.push('')
  L.push(`| 模型 | 会话 | 调用 | 成功 | 失败 | 成功率 |`)
  L.push(`|------|-----:|-----:|-----:|-----:|-------:|`)
  for (const [model, v] of [...a.byModel.entries()].sort((x, y) => y[1].stat.calls - x[1].stat.calls)) {
    L.push(
      `| ${escapePipe(model)} | ${v.sessions} | ${v.stat.calls} | ${v.stat.ok} | ${v.stat.failed} | ${successRate(v.stat)} |`,
    )
  }
  L.push('')

  // 按工具
  L.push(`## 按工具`)
  L.push('')
  L.push(`| 工具 | 调用 | 成功 | 失败 | 未完成 | 成功率 | P50 | P95 |`)
  L.push(`|------|-----:|-----:|-----:|-------:|-------:|----:|----:|`)
  for (const [tool, v] of [...a.byTool.entries()].sort((x, y) => y[1].stat.calls - x[1].stat.calls)) {
    const d = [...v.durations].sort((p, q) => p - q)
    L.push(
      `| ${tool} | ${v.stat.calls} | ${v.stat.ok} | ${v.stat.failed} | ${v.stat.incomplete} | ${successRate(v.stat)} | ${fmtMs(percentile(d, 50))} | ${fmtMs(percentile(d, 95))} |`,
    )
  }
  L.push('')

  // 失败 TOP
  L.push(`## 失败明细（开发者重点）`)
  L.push('')
  const fails = [...a.failures.entries()].sort((x, y) => y[1].count - x[1].count)
  if (!fails.length) {
    L.push(`_无失败记录 🎉_`)
  } else {
    L.push(`| 次数 | 工具 | 归一化失败原因 | 样例 |`)
    L.push(`|-----:|------|----------------|------|`)
    for (const [key, f] of fails.slice(0, 40)) {
      const reason = key.split(' :: ').slice(1).join(' :: ')
      L.push(`| ${f.count} | ${f.tool} | ${escapePipe(reason)} | ${f.example} |`)
    }
  }
  L.push('')

  // 会话明细
  if (opts.sessionRows > 0) {
    L.push(`## 会话明细（按最近更新，最多 ${opts.sessionRows} 条）`)
    L.push('')
    const rows = [...a.sessions]
      .sort((x, y) => (y.updatedAt ?? 0) - (x.updatedAt ?? 0))
      .slice(0, opts.sessionRows)
    L.push(`| 时间 | 工作区 | 任务 | 调用 | 失败 | 模型 |`)
    L.push(`|------|--------|------|-----:|-----:|------|`)
    for (const s of rows) {
      const st = emptyStat()
      for (const c of s.toolCalls) addToStat(st, c)
      L.push(
        `| ${fmtDate(s.updatedAt ?? s.createdAt)} | ${s.space} | ${escapePipe(truncate(s.title, 40))} | ${st.calls} | ${st.failed} | ${escapePipe(sessionModelLabel(s))} |`,
      )
    }
    L.push('')
  }

  if (warnings.parseErrors.length) {
    L.push(`## 解析告警（${warnings.parseErrors.length} 条，已跳过）`)
    L.push('')
    for (const e of warnings.parseErrors.slice(0, 20)) L.push(`- ${escapePipe(e)}`)
    L.push('')
  }

  return L.join('\n')
}

function escapePipe(s: string): string {
  return s.replace(/\|/g, '\\|').replace(/\n/g, ' ')
}
function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

// ─── 主流程 ───────────────────────────────────────────────────────────────────────────
function main(): void {
  const opts = parseArgs(process.argv.slice(2))
  const root = resolveStorageRoot(opts.root)
  const sessionsDir = join(root, ...CHAT_SUBPATH)
  console.error(`[info] storage 根: ${root}`)

  const warnings: Warnings = {
    manifestVersions: new Set(),
    chunkVersions: new Set(),
    workerVersions: new Set(),
    parseErrors: [],
  }

  const members = readdirSync(sessionsDir).filter((name) => {
    try {
      return statSync(join(sessionsDir, name)).isDirectory()
    } catch {
      return false
    }
  })

  const sessions: SessionRecord[] = []
  for (const memberId of members) {
    const rec = readSession(join(sessionsDir, memberId), memberId, opts, warnings)
    if (rec) sessions.push(rec)
  }
  console.error(`[info] 解析 ${sessions.length}/${members.length} 个会话目录`)

  const analysis = analyze(sessions)
  const md = renderMarkdown(analysis, opts, warnings)

  writeFileSync(opts.out, md, 'utf8')
  console.error(`[info] 报告已写入: ${opts.out}`)

  if (opts.json) {
    const jsonPath = opts.out.replace(/\.md$/, '') + '.json'
    const payload = {
      generatedAt: Date.now(),
      storageRoot: root,
      expected: {
        manifest: EXPECTED_MANIFEST_VERSION,
        chunk: EXPECTED_CHUNK_VERSION,
        workerThreads: EXPECTED_WORKER_THREADS_VERSION,
      },
      warnings: {
        manifestVersions: [...warnings.manifestVersions],
        chunkVersions: [...warnings.chunkVersions],
        workerVersions: [...warnings.workerVersions],
        parseErrors: warnings.parseErrors,
      },
      timeRange: analysis.timeRange,
      global: analysis.global,
      bySpace: Object.fromEntries(
        [...analysis.bySpace].map(([k, v]) => [k, { ...v.stat, sessions: v.sessions }]),
      ),
      byModel: Object.fromEntries(
        [...analysis.byModel].map(([k, v]) => [k, { ...v.stat, sessions: v.sessions }]),
      ),
      byTool: Object.fromEntries(
        [...analysis.byTool].map(([k, v]) => [
          k,
          {
            ...v.stat,
            p50Ms: percentile([...v.durations].sort((a, b) => a - b), 50) ?? null,
            p95Ms: percentile([...v.durations].sort((a, b) => a - b), 95) ?? null,
          },
        ]),
      ),
      failures: [...analysis.failures]
        .sort((a, b) => b[1].count - a[1].count)
        .map(([key, f]) => ({ key, count: f.count, tool: f.tool, example: f.example })),
      sessions: analysis.sessions.map((s) => ({
        memberId: s.memberId,
        sessionId: s.sessionId,
        title: s.title,
        space: s.space,
        selectedModel: s.selectedModel,
        actualModels: s.actualModels,
        rootPath: s.rootPath,
        browserSiteUrl: s.browserSiteUrl,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        toolCallCount: s.toolCalls.length,
      })),
    }
    writeFileSync(jsonPath, JSON.stringify(payload, null, 2), 'utf8')
    console.error(`[info] JSON 已写入: ${jsonPath}`)
  }

  // 终端速览
  const g = analysis.global
  console.error(
    `[done] 调用 ${g.calls} · 成功 ${g.ok} · 失败 ${g.failed} · 未完成 ${g.incomplete} · 成功率 ${successRate(g)}`,
  )
}

main()
