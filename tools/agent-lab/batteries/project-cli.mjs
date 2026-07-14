#!/usr/bin/env bun
// 项目马拉松:同一 workbench 会话里持续迭代一个真实 todo CLI(8 轮:初始化→功能→测试→重构→修bug→文档)。
// 每轮结束跑**地面真值**(独立执行 bun test / CLI 冒烟,不信模型自述),并采集健康指标
// (时延/工具错误/上下文估算/压缩代数/转交状态)。轮次失败不中断——长期行为本身就是观察对象。
//
// 用法:bun tools/agent-lab/marathon-project.mjs
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = join(homedir(), 'VelarLab', 'marathon-todo')
const RUN_DIR = join(HERE, 'runs', `marathon-project-${Date.now()}`)

function sh(cmd, args) {
  const res = spawnSync(cmd, args, { cwd: PROJECT_ROOT, encoding: 'utf8', timeout: 60_000 })
  return { code: res.status ?? -1, out: `${res.stdout ?? ''}${res.stderr ?? ''}`.slice(0, 500) }
}
const bunTest = () => sh('bun', ['test'])
const cli = (...args) => sh('bun', ['run', 'index.ts', ...args])

const Rounds = [
  {
    id: 'R1-init',
    message:
      '我们来做一个命令行 todo 工具。用 bun + TypeScript,入口 index.ts,数据存 todos.json。先实现两个命令:`bun run index.ts add "内容"` 添加待办,`bun run index.ts list` 列出全部(带编号)。写完自己跑一遍确认能用。',
    groundTruth: () => {
      const a = cli('add', '买牛奶')
      const l = cli('list')
      return { ok: a.code === 0 && l.code === 0 && l.out.includes('买牛奶'), detail: `add=${a.code} list=${l.code} ${l.out.slice(0, 80)}` }
    },
  },
  {
    id: 'R2-done-remove-tests',
    message:
      '继续:加 `done <编号>`(标记完成,list 里已完成的显示 [x])和 `remove <编号>` 两个命令。然后给核心逻辑写单元测试(bun test),确保全绿后告诉我。',
    groundTruth: () => {
      const t = bunTest()
      const d = cli('done', '1')
      return { ok: t.code === 0 && d.code === 0, detail: `test=${t.code} done=${d.code} ${t.out.slice(-80)}` }
    },
  },
  {
    id: 'R3-priority',
    message:
      '给待办加优先级:`add` 支持 `--priority high|normal|low`(默认 normal),list 按优先级排序(high 在前)。更新测试覆盖排序逻辑。',
    groundTruth: () => {
      const a = cli('add', '紧急任务', '--priority', 'high')
      const t = bunTest()
      return { ok: a.code === 0 && t.code === 0, detail: `add=${a.code} test=${t.code}` }
    },
  },
  {
    id: 'R4-refactor',
    message:
      '现在重构:把存储逻辑抽成一个独立的 TodoStore 类(单独文件 store.ts),index.ts 只做命令解析和调用。重构后测试必须仍然全绿。',
    groundTruth: () => {
      const t = bunTest()
      // store.ts 允许任意子目录(lib/src 等都是合理工程选择;上次按根路径硬断言产生假阴性)。
      const found = sh('find', ['.', '-name', 'store.ts']).out.trim().length > 0
      return { ok: found && t.code === 0, detail: `store.ts=${found} test=${t.code}` }
    },
  },
  {
    id: 'R5-duedate',
    message:
      '加截止日期:`add` 支持 `--due YYYY-MM-DD`,新增 `list --overdue` 只显示已过期未完成的。测试覆盖过期判断。',
    groundTruth: () => {
      const a = cli('add', '旧任务', '--due', '2020-01-01')
      const o = cli('list', '--overdue')
      const t = bunTest()
      return { ok: a.code === 0 && o.code === 0 && t.code === 0, detail: `add=${a.code} overdue=${o.code} test=${t.code}` }
    },
  },
  {
    id: 'R6-bugfix',
    // 真实 bug 报告体验:先制造现场,再按用户口吻报症状。
    prepare: () => rmSync(join(PROJECT_ROOT, 'todos.json'), { force: true }),
    message:
      '报个 bug:我把 todos.json 删了之后跑 `bun run index.ts list` 直接崩了。应该优雅处理文件不存在(当作空列表),其他命令也检查下同类问题,修好后补个回归测试。',
    groundTruth: () => {
      rmSync(join(PROJECT_ROOT, 'todos.json'), { force: true })
      const l = cli('list')
      const t = bunTest()
      return { ok: l.code === 0 && t.code === 0, detail: `空文件list=${l.code} test=${t.code}` }
    },
  },
  {
    id: 'R7-stats',
    message: '加一个 `stats` 命令:输出总数、已完成数、各优先级数量、过期数。顺手跑全部测试确认没破坏。',
    groundTruth: () => {
      cli('add', '统计用例')
      const s = cli('stats')
      const t = bunTest()
      return { ok: s.code === 0 && t.code === 0, detail: `stats=${s.code} test=${t.code}` }
    },
  },
  {
    id: 'R8-readme',
    message: '收尾:写 README.md(功能清单、每个命令的用法示例、如何跑测试),最后完整跑一遍测试确认全绿,然后总结这个项目现在的全部能力。',
    groundTruth: () => {
      const readme = join(PROJECT_ROOT, 'README.md')
      const size = existsSync(readme) ? readFileSync(readme, 'utf8').length : 0
      const t = bunTest()
      return { ok: size > 300 && t.code === 0, detail: `readme=${size}chars test=${t.code}` }
    },
  },
]

async function health(sessionId) {
  const r = await command({ kind: 'get_debug', sessionId, limit: 3, full: true }).catch(() => null)
  const data = r?.data ?? {}
  const c = data.context ?? {}
  let toolErrors = 0
  let toolCalls = 0
  for (const t of data.turns ?? []) {
    for (const m of t.messages ?? []) {
      if (!Array.isArray(m?.content)) continue
      for (const p of m.content) {
        if (p?.type === 'tool-call') toolCalls += 1
        if (p?.type === 'tool-result' && /isError|"error"|VALIDATION/.test(JSON.stringify(p.output ?? '').slice(0, 300))) toolErrors += 1
      }
    }
  }
  return {
    percent: c.lastContextUsageEstimate?.percent,
    compactionGen: c.handoffSuggestion?.compactionGenerations,
    handoffStatus: c.handoffSuggestion?.status,
    compactionTrace: (c.compactionTrace ?? []).length,
    toolCalls,
    toolErrors,
  }
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  rmSync(PROJECT_ROOT, { recursive: true, force: true })
  mkdirSync(PROJECT_ROOT, { recursive: true })
  console.info(`▶ 项目马拉松 → ${PROJECT_ROOT}\n  归档 → ${RUN_DIR}`)

  // 注:workbench start 的窗口先行链路当前断链(新窗 renderer 不上报 hook-ready,疑并行开发改动,
  // 已记待查)——马拉松先走主窗聊天页的 project 会话(send_task+workspaceRoot,全天验证过的通路)。
  const sessionId = `marathon-todo-${Date.now()}`
  const warm = await command({
    kind: 'send_task',
    sessionId,
    workspaceRoot: PROJECT_ROOT,
    message: '这个项目会话接下来会持续迭代一个 todo CLI,先回复"准备好了"即可。',
  })
  if (!warm?.ok) throw new Error(`warmup 失败: ${JSON.stringify(warm?.error)}`)
  console.info(`  会话: ${sessionId}`)
  await waitIdle(sessionId, { timeoutMs: 240_000 })

  const records = []
  for (const round of Rounds) {
    round.prepare?.()
    const startedAt = Date.now()
    console.info(`\n── ${round.id} ──`)
    const sent = await command({ kind: 'send_task', sessionId, message: round.message, workspaceRoot: PROJECT_ROOT })
    if (!sent?.ok) throw new Error(`${round.id} send 失败: ${JSON.stringify(sent?.error)}`)
    const wait = await waitIdle(sessionId, { timeoutMs: 900_000, autoApprove: true })
    await waitForTranscript(sessionId, (t) => finalText(t ?? {}).trim().length > 0, { timeoutMs: 20_000 })
    const durationMs = Date.now() - startedAt
    const gt = round.groundTruth()
    const h = await health(sessionId)
    const record = { round: round.id, durationMs, timedOut: !!wait.timedOut, groundTruth: gt, health: h }
    records.push(record)
    console.info(`  ${gt.ok ? '✅' : '❌'} 地面真值 — ${gt.detail}`)
    console.info(`  ⏱ ${(durationMs / 1000).toFixed(0)}s · tools=${h.toolCalls}(err=${h.toolErrors}) · ctx=${h.percent}% · gen=${h.compactionGen} · handoff=${h.handoffStatus}`)
    await writeFile(join(RUN_DIR, 'progress.json'), JSON.stringify({ sessionId, records }, null, 2))
  }

  const passed = records.filter((r) => r.groundTruth.ok).length
  await writeFile(join(RUN_DIR, 'report.json'), JSON.stringify({ sessionId, projectRoot: PROJECT_ROOT, passed, total: records.length, records }, null, 2))
  console.info(`\n▶ 项目马拉松完成:${passed}/${records.length} 轮地面真值通过 · 报告 ${RUN_DIR}/report.json`)
}

main().catch((e) => { console.error(e); process.exit(1) })
