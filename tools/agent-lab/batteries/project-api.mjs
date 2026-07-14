#!/usr/bin/env bun
// 完整项目马拉松 v2:notes REST API(Bun+TS 多文件工程),12 轮覆盖 v1 未触达的工具族:
// git(init/commit/diff/log)/语义重构(rename+引用)/结构搬移/ws_search 清理/后台 job 起服务实测/
// language_diagnostics/变更史文档。地面真值独立执行;轮败不停;逐轮健康采集。
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(homedir(), 'VelarLab', 'marathon-notes-api')
const RUN_DIR = join(HERE, 'runs', `marathon-project2-${Date.now()}`)
const PORT = 4877

const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', timeout: 60_000, ...opts })
  return { code: r.status ?? -1, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.slice(0, 400) }
}
const bunTest = () => sh('bun', ['test'])
const grepIn = (pat) => sh('grep', ['-rn', pat, '.', '--include=*.ts', '--exclude-dir=node_modules'])

/** 自己起 server 冒烟(与 agent 无关的独立验收)。 */
async function smokeApi() {
  const findEntry = ['src/server.ts', 'server.ts', 'src/index.ts', 'index.ts'].find((f) => existsSync(join(ROOT, f)))
  if (!findEntry) return { ok: false, detail: 'no entry' }
  const proc = spawn('bun', ['run', findEntry], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) } })
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  try {
    await wait(1500)
    const post = await fetch(`http://127.0.0.1:${PORT}/notes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'GT', content: '独立验收' }) }).catch(() => null)
    const list = await fetch(`http://127.0.0.1:${PORT}/notes`).catch(() => null)
    const listJson = list ? await list.json().catch(() => null) : null
    const ok = !!post && post.status < 500 && !!list && list.ok && JSON.stringify(listJson).includes('GT')
    return { ok, detail: `post=${post?.status} list=${list?.status}` }
  } finally {
    proc.kill('SIGKILL')
  }
}

const Rounds = [
  {
    id: 'P1-scaffold',
    message: `在这个项目里做一个笔记 REST API(Bun 内置 HTTP,不用外部框架):入口 src/server.ts,存储 src/store.ts(JSON 文件 data/notes.json),支持 GET /notes(列表)和 POST /notes(新建,字段 title/content,生成 id 和 createdAt)。端口读环境变量 PORT(默认 4877)。写完自己起服务用 curl 验证两个端点,然后停掉服务再收尾。`,
    groundTruth: () => smokeApi(),
  },
  {
    id: 'P2-git-init',
    message: '给项目初始化 git 仓库,写一个合适的 .gitignore(至少忽略 data/ 和 node_modules),然后做首次提交,提交信息规范一点。告诉我提交哈希。',
    groundTruth: () => {
      const log = sh('git', ['log', '--oneline'])
      const ig = existsSync(join(ROOT, '.gitignore')) ? readFileSync(join(ROOT, '.gitignore'), 'utf8') : ''
      return { ok: log.code === 0 && log.out.trim().length > 0 && ig.includes('data'), detail: `log=${log.out.split('\n')[0] ?? ''} ignore-data=${ig.includes('data')}` }
    },
  },
  {
    id: 'P3-crud-tests',
    message: '补全 CRUD:GET /notes/:id、PUT /notes/:id、DELETE /notes/:id(404 场景返回 JSON 错误)。然后为 store 层写单元测试(bun test),全绿后提交一次 git。',
    groundTruth: () => {
      const t = bunTest()
      const commits = sh('git', ['rev-list', '--count', 'HEAD'])
      return { ok: t.code === 0 && Number(commits.out.trim()) >= 2, detail: `test=${t.code} commits=${commits.out.trim()}` }
    },
  },
  {
    id: 'P4-validation',
    message: '抽一个 src/validation.ts:校验 POST/PUT 的 body(title 必填≤100字,content ≤5000字),不合法返回 400 和统一错误格式 {error:{code,message}}。测试覆盖校验分支。',
    groundTruth: () => {
      const t = bunTest()
      return { ok: existsSync(join(ROOT, 'src/validation.ts')) && t.code === 0, detail: `validation.ts=${existsSync(join(ROOT, 'src/validation.ts'))} test=${t.code}` }
    },
  },
  {
    id: 'P5-rename-symbol',
    message: '用语义重构(不要裸文本替换)把核心类型 Note 重命名为 NoteRecord:先查引用面报个数,再执行重命名,最后确认测试全绿、没有旧名残留。',
    groundTruth: () => {
      const t = bunTest()
      const hasNew = grepIn('NoteRecord').out.trim().length > 0
      // 只算代码标识符残留:排除字符串字面量(引号内的 "Note not found" 等面向用户文案本就不该改)。
      const oldLeft = grepIn('\\bNote\\b').out.split('\n')
        .filter((l) => l && !l.includes('NoteRecord') && !l.includes('notes'))
        .filter((l) => !/["'`][^"'`]*\bNote\b[^"'`]*["'`]/.test(l))
        .filter((l) => !/\/\//.test(l.split(':').slice(2).join(':')))
        .length
      return { ok: t.code === 0 && hasNew && oldLeft === 0, detail: `test=${t.code} new=${hasNew} 旧名残留=${oldLeft}` }
    },
  },
  {
    id: 'P6-middleware-move',
    message: '加一个请求日志中间件(方法/路径/状态码/耗时,输出到 stderr),放到 src/middleware/logger.ts;如果现有文件组织不合理就顺手把文件挪进合理的目录结构(用带引用更新的搬移方式)。测试全绿后 git 提交。',
    groundTruth: () => {
      const t = bunTest()
      return { ok: existsSync(join(ROOT, 'src/middleware/logger.ts')) && t.code === 0, detail: `logger=${existsSync(join(ROOT, 'src/middleware/logger.ts'))} test=${t.code}` }
    },
  },
  {
    id: 'P7-bg-server-verify',
    message: `把服务在后台跑起来(别阻塞对话),然后用 curl 实测全部 5 个端点(含一个 404 场景),把每个端点的实测结果整理成小表格给我,最后停掉后台服务。`,
    groundTruth: async () => {
      // agent 应已停服;独立验证 API 仍可用 + 端口没有残留监听。
      const smoke = await smokeApi()
      const port = sh('lsof', ['-i', `:${PORT}`])
      return { ok: smoke.ok && !port.out.includes('LISTEN'), detail: `smoke=${smoke.ok} 端口残留=${port.out.includes('LISTEN')}` }
    },
  },
  {
    id: 'P8-search-clean',
    message: '全项目搜一遍:把所有 console.log 换成 console.error 或删掉(日志中间件除外),清掉所有 TODO 注释(该做的做掉,不该做的删注释)。给我改动清单。',
    groundTruth: () => {
      // 排除:日志中间件 + 启动横幅(server running/listening on——按惯例走 stdout,转 stderr 反而语义错)。
      const logs = grepIn('console.log').out.split('\n')
        .filter((l) => l && !l.includes('middleware'))
        .filter((l) => !/running on|listening|server\.port|started/i.test(l))
        .length
      const t = bunTest()
      return { ok: logs === 0 && t.code === 0, detail: `console.log残留=${logs} test=${t.code}` }
    },
  },
  {
    id: 'P9-injected-bug',
    prepare: () => {
      // 亲手注入真实 bug:store 保存路径写错(制造 git diff 可见的真实回归)。
      const storePath = join(ROOT, 'src/store.ts')
      if (existsSync(storePath)) {
        const s = readFileSync(storePath, 'utf8')
        writeFileSync(storePath, s.replace('notes.json', 'notes.jsonn'))
      }
    },
    message: '出问题了:刚才还好好的,现在新建的笔记重启服务后全丢了。帮我查一下哪里坏了(提示:可以看看最近的工作区改动),修好并补一个能防住这类回归的测试。',
    groundTruth: () => {
      const s = existsSync(join(ROOT, 'src/store.ts')) ? readFileSync(join(ROOT, 'src/store.ts'), 'utf8') : ''
      const t = bunTest()
      return { ok: !s.includes('jsonn') && t.code === 0, detail: `坏路径残留=${s.includes('jsonn')} test=${t.code}` }
    },
  },
  {
    id: 'P10-diagnostics',
    message: '跑一遍语言诊断,把所有类型问题清零(包括隐式 any);如果有编译告警也一并处理。完成后告诉我处理了几处。',
    groundTruth: () => {
      // 注:bunx tsc 会解析到 TS7 native-preview,无 tsconfig 时打印帮助退出1(非真检查);
      // 且 Bun 工程默认无 tsconfig/@types/bun,vanilla tsc 会误报 Bun 全局。用"测试无回归"当安全网。
      const t = bunTest()
      const hasTsconfig = existsSync(join(ROOT, 'tsconfig.json'))
      return { ok: t.code === 0, detail: `test=${t.code} tsconfig=${hasTsconfig}` }
    },
  },
  {
    id: 'P11-changelog',
    message: '根据 git 提交历史整理一份 CHANGELOG.md(按提交时间,人话描述每次变更),然后把当前所有未提交改动做一次提交。',
    groundTruth: () => {
      const c = existsSync(join(ROOT, 'CHANGELOG.md')) ? readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8') : ''
      const dirty = sh('git', ['status', '--porcelain']).out.trim()
      return { ok: c.length > 150 && dirty === '', detail: `changelog=${c.length}chars 未提交=${dirty === '' ? '无' : '有'}` }
    },
  },
  {
    id: 'P12-final',
    message: '收尾:写 README.md(项目简介/端点表/如何运行/如何测试),完整跑一遍测试与类型检查确认全绿,最后独立总结这个项目的架构。',
    groundTruth: async () => {
      const readme = existsSync(join(ROOT, 'README.md')) ? readFileSync(join(ROOT, 'README.md'), 'utf8').length : 0
      const t = bunTest()
      const smoke = await smokeApi()
      return { ok: readme > 300 && t.code === 0 && smoke.ok, detail: `readme=${readme} test=${t.code} smoke=${smoke.ok}` }
    },
  },
]

async function health(sessionId) {
  const r = await command({ kind: 'get_debug', sessionId, limit: 3, full: true }).catch(() => null)
  const data = r?.data ?? {}
  const c = data.context ?? {}
  let toolErrors = 0
  let toolCalls = 0
  const errorSamples = []
  for (const t of data.turns ?? []) {
    for (const m of t.messages ?? []) {
      if (!Array.isArray(m?.content)) continue
      for (const p of m.content) {
        if (p?.type === 'tool-call') toolCalls += 1
        if (p?.type === 'tool-result') {
          const s = JSON.stringify(p.output ?? '').slice(0, 300)
          if (/isError|"error"|VALIDATION|tool_execution_failed/.test(s)) {
            toolErrors += 1
            if (errorSamples.length < 3) errorSamples.push(`${p.toolName}: ${s.slice(0, 120)}`)
          }
        }
      }
    }
  }
  return {
    percent: c.lastContextUsageEstimate?.percent,
    compactionGen: c.handoffSuggestion?.compactionGenerations,
    handoffStatus: c.handoffSuggestion?.status,
    toolCalls,
    toolErrors,
    errorSamples,
  }
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  rmSync(ROOT, { recursive: true, force: true })
  mkdirSync(ROOT, { recursive: true })
  console.info(`▶ 项目马拉松v2(notes-api) → ${ROOT}\n  归档 → ${RUN_DIR}`)

  const sessionId = `marathon-notes-${Date.now()}`
  const warm = await command({ kind: 'send_task', sessionId, workspaceRoot: ROOT, message: '这个项目会话接下来会从零做一个完整的笔记 REST API,先回复"准备好了"。' })
  if (!warm?.ok) throw new Error(`warmup 失败: ${JSON.stringify(warm?.error)}`)
  console.info(`  会话: ${sessionId}`)
  await waitIdle(sessionId, { timeoutMs: 240_000 })

  const records = []
  for (const round of Rounds) {
    round.prepare?.()
    const startedAt = Date.now()
    console.info(`\n── ${round.id} ──`)
    const sent = await command({ kind: 'send_task', sessionId, message: round.message, workspaceRoot: ROOT })
    if (!sent?.ok) throw new Error(`${round.id} send 失败: ${JSON.stringify(sent?.error)}`)
    const wait = await waitIdle(sessionId, { timeoutMs: 900_000, autoApprove: true })
    await waitForTranscript(sessionId, (t) => finalText(t ?? {}).trim().length > 0, { timeoutMs: 20_000 })
    const durationMs = Date.now() - startedAt
    let gt = await round.groundTruth()
    if (!gt.ok) {
      // 地面真值可能撞上"内核 idle 但最后一次编辑/提交尚未落盘"的窗口(见 P9);隔 3s 再验一次。
      await new Promise((r) => setTimeout(r, 3000))
      const retry = await round.groundTruth()
      if (retry.ok) gt = { ...retry, detail: `${retry.detail} (settle重试后)` }
    }
    const h = await health(sessionId)
    records.push({ round: round.id, durationMs, timedOut: !!wait.timedOut, groundTruth: gt, health: h })
    // app 健康守卫:连续空答=app 挂了(如被 codex 重启),中止而非整夜空跑。
    globalThis.EMPTY_STREAK = (h.toolCalls ?? 0) === 0 && gt.ok === false ? (globalThis.EMPTY_STREAK ?? 0) + 1 : 0
    if (globalThis.EMPTY_STREAK >= 3) throw new Error('连续3轮空答:app 疑似不健康,中止马拉松(避免空跑)。')
    console.info(`  ${gt.ok ? '✅' : '❌'} 地面真值 — ${gt.detail}`)
    console.info(`  ⏱ ${(durationMs / 1000).toFixed(0)}s · tools=${h.toolCalls}(err=${h.toolErrors}) · ctx=${h.percent}% · gen=${h.compactionGen}`)
    if (h.errorSamples.length) console.info(`  ⚠ 工具错误样本: ${h.errorSamples.join(' | ')}`)
    await writeFile(join(RUN_DIR, 'progress.json'), JSON.stringify({ sessionId, records }, null, 2))
  }

  const passed = records.filter((r) => r.groundTruth.ok).length
  await writeFile(join(RUN_DIR, 'report.json'), JSON.stringify({ sessionId, projectRoot: ROOT, passed, total: records.length, records }, null, 2))
  console.info(`\n▶ 项目马拉松v2完成:${passed}/${records.length} · 报告 ${RUN_DIR}/report.json`)
}

main().catch((e) => { console.error(e); process.exit(1) })
