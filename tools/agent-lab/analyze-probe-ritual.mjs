// 片8(项目根 anchors 开局注入)前后对比:project 会话「前3调用含探测工具」占比。
// 口径与审计的实证摩擦挖掘一致;探测清单来自 turnContextSources.ts 的 TurnContextProbeToolNames
// 并补 get_project_info/ws_list_files(审计首调用分布的高频探测项)。
// 用法:node analyze-probe-ritual.mjs <beforeGlob含> <afterGlob含>
//   例:node analyze-probe-ritual.mjs friction-F friction-F   (用 --after-ts 分界)
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const SESSIONS_DIR = join(process.cwd(), '..', '..', '.data', 'storage', 'chat', 'sessions')
const PROBE = new Set([
  'workspace_roots',
  'list_files',
  'ws_list_files',
  'get_project_info',
  'browser_get_page_state',
  'browser_list_page_targets',
  'tool_map',
])
const afterTs = Number(process.argv[2] ?? 0) // 分界毫秒时间戳:目录 mtime >= 此值算"后"

function firstCalls(sessionDir, n = 3) {
  // 从归档 provider turns 抽全会话首 n 个 tool-call 名
  const calls = []
  const archiveDir = join(sessionDir, 'archive')
  let files = []
  try {
    files = readdirSync(archiveDir, { recursive: true })
      .map(String)
      .filter((f) => f.endsWith('.json') || f.endsWith('.jsonl'))
      .map((f) => join(archiveDir, f))
  } catch {
    return null
  }
  for (const f of files) {
    let content = ''
    try { content = readFileSync(f, 'utf8') } catch { continue }
    // 粗提取:按出现顺序抓 "type":"tool-call"..."toolName":"xxx"
    const re = /"type"\s*:\s*"tool-call"[^}]*?"toolName"\s*:\s*"([a-z_0-9]+)"/g
    let m
    while ((m = re.exec(content)) && calls.length < n * 4) calls.push(m[1])
    if (calls.length >= n) break
  }
  return calls.length ? calls.slice(0, n) : null
}

const before = { total: 0, withProbe: 0 }
const after = { total: 0, withProbe: 0 }
for (const name of readdirSync(SESSIONS_DIR)) {
  const dir = join(SESSIONS_DIR, name)
  let mtime = 0
  try { mtime = statSync(dir).mtimeMs } catch { continue }
  // 只算最近 4 天的 project 类会话(friction/marathon/skill 前缀即 harness project 任务)
  if (Date.now() - mtime > 4 * 86400_000) continue
  const calls = firstCalls(dir)
  if (!calls) continue
  const bucket = mtime >= afterTs ? after : before
  bucket.total += 1
  if (calls.some((c) => PROBE.has(c))) bucket.withProbe += 1
}

function pct(b) { return b.total ? `${((b.withProbe / b.total) * 100).toFixed(1)}% (${b.withProbe}/${b.total})` : 'n/a' }
console.log(`分界时间戳: ${afterTs} (${new Date(afterTs).toLocaleString()})`)
console.log(`片8前 前3调用含探测: ${pct(before)}`)
console.log(`片8后 前3调用含探测: ${pct(after)}`)
