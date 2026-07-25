// 用途：离线分析本机聊天存档里的工具调用统计。
/**
 * 工具使用离线分析器（只读，事后统计）。
 *
 * 遍历本机聊天存档（storage/chat/sessions/<member>/archive/），把「哪个会话、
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
 * schema 真值来源：apps/desktop/src/main/storage/chat/StateStore.ts
 * 运行：bun --conditions=source scripts/tools/analyzeToolUsage.mjs [选项]
 *   （无三方依赖，纯 node 内置 fs/path/os，用 node 亦可）
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
// ─── schema 期望版本（镜像 apps/desktop/src/main/storage/chat/StateStore.ts；改动那边时同步这里） ──────
const EXPECTED_MANIFEST_VERSION = 6
const EXPECTED_CHUNK_VERSION = 1
const EXPECTED_WORKER_THREADS_VERSION = 1
const EXPECTED_WORKER_DETAIL_VERSION = 1
// ─── 磁盘布局常量（同上，来自 StateStore.ts 与 constants/storage.ts） ───────────────────
const APP_ROOT_DIR = 'storage'
const DEV_ROOT_DIR = '.data'
const CHAT_SUBPATH = ['chat', 'sessions']
const ARCHIVE_DIR = 'archive'
const MANIFEST_FILE = 'manifest.json'
const MESSAGES_DIR = 'messages'
const WORKER_THREADS_FILE = 'worker-threads-v1.json'
const WORKER_DETAIL_DIR = 'worker-thread-details'
/** 生产环境 Electron userData 目录名（app 的 productName）。 */
const PRODUCT_DIR = 'velaros-desktop'
function parseArgs(argv) {
  const opts = {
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
function parseDateArg(v) {
  if (!v) return undefined
  const t = Date.parse(v)
  return Number.isFinite(t) ? t : undefined
}
function printHelp() {
  console.log(`工具使用离线分析器

用法: bun --conditions=source scripts/tools/analyzeToolUsage.mjs [选项]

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
function resolveStorageRoot(explicit) {
  if (explicit) {
    const dir = existsSync(join(explicit, ...CHAT_SUBPATH))
      ? explicit
      : join(explicit, APP_ROOT_DIR)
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
    `未能自动定位 storage 根，试过:\n  ${candidates.filter(Boolean).join('\n  ')}\n用 --root 手动指定。`
  )
}
function fail(msg) {
  console.error(`[error] ${msg}`)
  process.exit(1)
}
// ─── 工具调用递归抽取（不写死 block 路径，抗结构变化） ──────────────────────────────────
function collectToolCalls(root, source, fallbackTs, out) {
  const seen = new Set()
  const walk = (node, inheritedTs) => {
    if (!node || typeof node !== 'object') return
    if (seen.has(node)) return
    seen.add(node)
    if (Array.isArray(node)) {
      for (const item of node) walk(item, inheritedTs)
      return
    }
    const obj = node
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
function toToolCallRecord(b, source, ts) {
  const error = normalizeErrorRaw(b.error)
  const startedAt = numOrUndef(b.startedAt)
  const finishedAt = numOrUndef(b.finishedAt)
  const hasResult =
    b.result !== undefined ||
    typeof b.serializedResult === 'string' ||
    b.resultStoredInWorkspace === true
  let status
  if (error) status = 'failed'
  else if (finishedAt !== undefined || hasResult) status = 'ok'
  else status = 'incomplete' // 仍在跑 / 被中途打断，无结果无错误
  const durationMs =
    startedAt !== undefined && finishedAt !== undefined && finishedAt >= startedAt
      ? finishedAt - startedAt
      : undefined
  const toolCallId =
    typeof b.toolCallId === 'string' && b.toolCallId
      ? b.toolCallId
      : `anon:${source}:${Math.random()}`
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
function numOrUndef(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}
function normalizeErrorRaw(v) {
  if (v === undefined || v === null) return ''
  const s = String(v).trim()
  return s
}
// ─── 失败原因归一化（把路径/id/数字抹成占位符再聚类） ──────────────────────────────────
function normalizeErrorKey(err) {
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
function readSession(memberDir, memberId, opts, warnings) {
  const archiveDir = join(memberDir, ARCHIVE_DIR)
  const manifestPath = join(archiveDir, MANIFEST_FILE)
  if (!existsSync(manifestPath)) return null
  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (e) {
    warnings.parseErrors.push(`${memberId}/manifest: ${e.message}`)
    return null
  }
  const version = manifest.version
  let unexpectedSchema = false
  if (version !== EXPECTED_MANIFEST_VERSION) {
    warnings.manifestVersions.add(version)
    unexpectedSchema = true
  }
  const session = manifest.session ?? {}
  const rec = {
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
  const calls = new Map()
  // 主线消息 chunk：messages/<hash>/<chunkId>.json（两级），递归读所有文件
  for (const file of walkFiles(join(archiveDir, MESSAGES_DIR))) {
    let chunk
    try {
      chunk = JSON.parse(readFileSync(file, 'utf8'))
    } catch (e) {
      warnings.parseErrors.push(`${memberId}/chunk: ${e.message}`)
      continue
    }
    if (chunk.version !== EXPECTED_CHUNK_VERSION) warnings.chunkVersions.add(chunk.version)
    collectToolCalls(chunk.messages ?? chunk, 'main', rec.createdAt, calls)
  }
  // 子 Agent 线程详情：worker-thread-details/*.json
  if (opts.includeWorkers) {
    for (const file of walkFiles(join(archiveDir, WORKER_DETAIL_DIR))) {
      let detail
      try {
        detail = JSON.parse(readFileSync(file, 'utf8'))
      } catch (e) {
        warnings.parseErrors.push(`${memberId}/worker-detail: ${e.message}`)
        continue
      }
      if (detail.version !== EXPECTED_WORKER_DETAIL_VERSION)
        warnings.workerVersions.add(detail.version)
      collectToolCalls(detail.workerThread ?? detail, 'worker', rec.createdAt, calls)
    }
    // 汇总文件（旧结构可能把线程直接放这里）
    const wtFile = join(archiveDir, WORKER_THREADS_FILE)
    if (existsSync(wtFile)) {
      try {
        const wt = JSON.parse(readFileSync(wtFile, 'utf8'))
        if (wt.version !== EXPECTED_WORKER_THREADS_VERSION) warnings.workerVersions.add(wt.version)
        collectToolCalls(wt.workerThreads ?? wt, 'worker', rec.createdAt, calls)
      } catch (e) {
        warnings.parseErrors.push(`${memberId}/worker-threads: ${e.message}`)
      }
    }
  }
  rec.toolCalls = [...calls.values()]
  return rec
}
function str(v) {
  return typeof v === 'string' ? v : ''
}
/**
 * 从 turnContexts 抽取本会话实际跑过的真实底层模型（去重、按首次出现排序）。
 *
 * 注入式网关会把用户选择在运行时解析成真实模型，真实值落在
 * `roleRuntimeModel.providerModel`；`selectedModel` 只是用户选择、可能为空或为档位名。
 * 字段路径参见 packages/core/src/types/agent.ts 的 StreamTurnContextPayload。
 */
function extractActualModels(turnContexts) {
  if (!Array.isArray(turnContexts)) return []
  const models = []
  for (const tc of turnContexts) {
    const rrm = tc?.roleRuntimeModel
    if (!rrm) continue
    const real = str(rrm.providerModel) || str(rrm.model)
    if (real && !models.includes(real)) models.push(real)
  }
  return models
}
/** 会话在报告里展示的模型：优先真实模型，其次用户选择，最后 unknown。 */
function sessionModelLabel(s) {
  if (s.actualModels.length) return s.actualModels.join(', ')
  return s.selectedModel || 'unknown'
}
/** 会话在「按模型」聚合里的归属 key：单模型直接归它，多模型归 mixed。 */
function sessionModelKey(s) {
  if (s.actualModels.length === 1) return s.actualModels[0]
  if (s.actualModels.length > 1) return 'mixed'
  return s.selectedModel || 'unknown'
}
/** 递归列出目录下所有文件（目录不存在返回空）。 */
function walkFiles(dir) {
  if (!existsSync(dir)) return []
  const out = []
  const stack = [dir]
  while (stack.length) {
    const cur = stack.pop()
    let entries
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
function emptyStat() {
  return { calls: 0, ok: 0, failed: 0, incomplete: 0 }
}
function addToStat(s, c) {
  s.calls++
  s[c.status]++
}
function successRate(s) {
  const done = s.ok + s.failed
  return done ? `${((s.ok / done) * 100).toFixed(1)}%` : '—'
}
function percentile(sorted, p) {
  if (!sorted.length) return undefined
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
  return sorted[idx]
}
function analyze(sessions) {
  const global = emptyStat()
  const bySpace = new Map()
  const byModel = new Map()
  const byTool = new Map()
  const failures = new Map()
  let min
  let max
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
function fmtDate(ts) {
  if (ts === undefined) return '—'
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
function fmtMs(ms) {
  if (ms === undefined) return '—'
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}
function renderMarkdown(a, opts, warnings) {
  const L = []
  const g = a.global
  L.push(`# 工具使用分析`)
  L.push('')
  L.push(
    `范围: ${fmtDate(a.timeRange.min)} → ${fmtDate(a.timeRange.max)} · ${a.sessions.length} 会话 · 生成于 ${fmtDate(Date.now())}`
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
  ].filter(Boolean)
  if (versionIssues.length) {
    L.push(
      `> ⚠️ **磁盘 schema 版本与脚本期望不一致，数据可能不完整——请核对 \`apps/desktop/src/main/storage/chat/StateStore.ts\` 后更新本脚本顶部的 EXPECTED_* 常量。**`
    )
    for (const v of versionIssues) L.push(`> - ${v}`)
    L.push('')
  }
  L.push(`## 全局`)
  L.push('')
  L.push(
    `调用 **${g.calls}** · 成功 **${g.ok}** · 失败 **${g.failed}** · 未完成 ${g.incomplete} · 成功率 **${successRate(g)}**`
  )
  L.push('')
  // 按工作区
  L.push(`## 按工作区`)
  L.push('')
  L.push(`| 工作区 | 会话 | 调用 | 成功 | 失败 | 未完成 | 成功率 |`)
  L.push(`|--------|-----:|-----:|-----:|-----:|-------:|-------:|`)
  for (const [space, v] of [...a.bySpace.entries()].sort(
    (x, y) => y[1].stat.calls - x[1].stat.calls
  )) {
    L.push(
      `| ${space} | ${v.sessions} | ${v.stat.calls} | ${v.stat.ok} | ${v.stat.failed} | ${v.stat.incomplete} | ${successRate(v.stat)} |`
    )
  }
  L.push('')
  // 按模型（真实底层模型；注入式网关的逻辑选择在此还原成实跑模型）
  L.push(`## 按模型（实际运行的底层模型）`)
  L.push('')
  L.push(`| 模型 | 会话 | 调用 | 成功 | 失败 | 成功率 |`)
  L.push(`|------|-----:|-----:|-----:|-----:|-------:|`)
  for (const [model, v] of [...a.byModel.entries()].sort(
    (x, y) => y[1].stat.calls - x[1].stat.calls
  )) {
    L.push(
      `| ${escapePipe(model)} | ${v.sessions} | ${v.stat.calls} | ${v.stat.ok} | ${v.stat.failed} | ${successRate(v.stat)} |`
    )
  }
  L.push('')
  // 按工具
  L.push(`## 按工具`)
  L.push('')
  L.push(`| 工具 | 调用 | 成功 | 失败 | 未完成 | 成功率 | P50 | P95 |`)
  L.push(`|------|-----:|-----:|-----:|-------:|-------:|----:|----:|`)
  for (const [tool, v] of [...a.byTool.entries()].sort(
    (x, y) => y[1].stat.calls - x[1].stat.calls
  )) {
    const d = [...v.durations].sort((p, q) => p - q)
    L.push(
      `| ${tool} | ${v.stat.calls} | ${v.stat.ok} | ${v.stat.failed} | ${v.stat.incomplete} | ${successRate(v.stat)} | ${fmtMs(percentile(d, 50))} | ${fmtMs(percentile(d, 95))} |`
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
        `| ${fmtDate(s.updatedAt ?? s.createdAt)} | ${s.space} | ${escapePipe(truncate(s.title, 40))} | ${st.calls} | ${st.failed} | ${escapePipe(sessionModelLabel(s))} |`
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
function escapePipe(s) {
  return s.replace(/\|/g, '\\|').replace(/\n/g, ' ')
}
function truncate(s, n) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}
// ─── 主流程 ───────────────────────────────────────────────────────────────────────────
function main() {
  const opts = parseArgs(process.argv.slice(2))
  const root = resolveStorageRoot(opts.root)
  const sessionsDir = join(root, ...CHAT_SUBPATH)
  console.error(`[info] storage 根: ${root}`)
  const warnings = {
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
  const sessions = []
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
        [...analysis.bySpace].map(([k, v]) => [k, { ...v.stat, sessions: v.sessions }])
      ),
      byModel: Object.fromEntries(
        [...analysis.byModel].map(([k, v]) => [k, { ...v.stat, sessions: v.sessions }])
      ),
      byTool: Object.fromEntries(
        [...analysis.byTool].map(([k, v]) => [
          k,
          {
            ...v.stat,
            p50Ms:
              percentile(
                [...v.durations].sort((a, b) => a - b),
                50
              ) ?? null,
            p95Ms:
              percentile(
                [...v.durations].sort((a, b) => a - b),
                95
              ) ?? null,
          },
        ])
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
    `[done] 调用 ${g.calls} · 成功 ${g.ok} · 失败 ${g.failed} · 未完成 ${g.incomplete} · 成功率 ${successRate(g)}`
  )
}
main()
