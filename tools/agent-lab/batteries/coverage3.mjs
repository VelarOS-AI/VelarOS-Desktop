#!/usr/bin/env bun
// 覆盖马拉松三期:补覆盖项目类高价值工具——
//   get_git_commits(git 历史)、web_read(取网页正文,直传 URL 已支持)、rename_symbol(重构)、
//   run_verification_plan(收尾验证)、create_goal/get_goal/update_goal(目标)、
//   list_active_directives(长期指令列表)、code_graph/ws_search(查引用,见 REF1 前提修正)。
// 注意:LanguageNavigation.tool.ts 里定义的 find_references 等 8 个语言导航工具自 90e715e01
// 起未注册进 chat 工具目录(仅 code_graph action 形态存在),别再按独立工具名断言。
// 全在 project 空间连续跑;GT=目标工具 any-of fired;tool-result 里 isError/VALIDATION 归档为发现。
// 顺序:引用先于重命名(rename 改名后 greet 就没了)。
import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUN_DIR = join(HERE, 'runs', `marathon-coverage3-${Date.now()}`)
const SESSION = `marathon-cov3-${Date.now()}`
const PROJ = join(homedir(), 'VelarLab', 'coverage2-proj')

const Rounds = [
  {
    id: 'G1-gitlog',
    need: ['get_git_commits'],
    message: '看一下这个项目最近的 git 提交历史,列出最近几条的提交信息和哈希。',
  },
  {
    id: 'W1-webread',
    need: ['web_read'],
    message:
      '把 https://example.com 这个网页的正文内容抓下来读一遍,告诉我它的主标题和大意(用取网页正文的工具,不是搜索)。',
  },
  {
    // ⚠ 前提修正(2026-07-12 调查):find_references 自 90e715e01 起已从 chat 工具目录注销,
    // 仅存于 code_graph 的 action——按 fired 工具名断言 find_references 结构性不可达。
    // 语义查引用走 code_graph(语言服务 action);模型用 ws_search 拿到正确结果也算合理路径,
    // 故 need 收敛为 any-of[code_graph, ws_search]。
    id: 'REF1-references',
    need: ['code_graph', 'ws_search'],
    message:
      '在 src/greeter.ts 里,找出 greet 这个函数在整个项目中的所有引用位置(优先用语义级的查找引用能力),列出文件和行号。',
  },
  {
    id: 'R1-rename',
    need: ['rename_symbol'],
    message:
      '把 src/greeter.ts 里的 greet 函数重命名为 sayHello,所有调用点一起更新(用符号重命名重构工具,别手动逐个改)。改完告诉我动了哪些地方。',
  },
  {
    id: 'V1-verify',
    need: ['run_verification_plan'],
    message: '给这个项目跑一遍收尾验证(测试/类型检查那套验证计划),把结果告诉我。',
  },
  {
    id: 'GO1-goal-create',
    need: ['create_goal'],
    message: '给这个项目正式建一个开发目标:"给 greeter 模块补齐单元测试"。用目标工具建,别只嘴上说。',
  },
  {
    id: 'GO2-goal-update',
    need: ['update_goal', 'get_goal'],
    message: '看一下刚建的那个目标当前状态,然后把它标记为进行中。',
  },
  {
    id: 'D1-directive-list',
    need: ['list_active_directives'],
    message: '列出当前这个会话生效的所有长期指令(active directives),没有就直接说没有。',
  },
]

async function firedAndErrors(sessionId) {
  const r = await command({ kind: 'get_debug', sessionId, limit: 4, full: true }).catch(() => null)
  const fired = new Set()
  const errors = []
  for (const t of r?.data?.turns ?? []) {
    for (const m of t.messages ?? []) {
      if (!Array.isArray(m?.content)) continue
      for (const p of m.content) {
        if (p?.type === 'tool-call') fired.add(p.toolName)
        if (p?.type === 'tool-result') {
          const s = JSON.stringify(p.output ?? '').slice(0, 600)
          if (/isError|tool_execution_failed|VALIDATION|"error"/.test(s))
            errors.push({ tool: p.toolName, sample: s.slice(0, 240) })
        }
      }
    }
  }
  return { fired: [...fired], errors }
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  const records = []
  const findings = []
  for (const round of Rounds) {
    const startedAt = Date.now()
    console.info(`\n── ${round.id} ──`)
    const sent = await command({
      kind: 'send_task',
      sessionId: SESSION,
      message: round.message,
      workspaceRoot: PROJ,
    })
    if (!sent?.ok) throw new Error(`${round.id} send 失败: ${JSON.stringify(sent?.error)}`)
    const wait = await waitIdle(SESSION, { timeoutMs: 300_000, autoApprove: true })
    const data = await waitForTranscript(SESSION, (t) => finalText(t ?? {}).trim().length > 0, {
      timeoutMs: 20_000,
    })
    const answer = finalText(data ?? {})
    let fe = await firedAndErrors(SESSION)
    let hit = round.need.filter((n) => fe.fired.includes(n))
    if (hit.length === 0) {
      await new Promise((r) => setTimeout(r, 3000))
      const fe2 = await firedAndErrors(SESSION)
      const hit2 = round.need.filter((n) => fe2.fired.includes(n))
      if (hit2.length > 0) {
        fe = fe2
        hit = hit2
      }
    }
    const ok = hit.length > 0
    for (const e of fe.errors) findings.push({ round: round.id, ...e })
    globalThis.EMPTY_STREAK =
      fe.fired.length === 0 && answer.trim().length === 0 ? (globalThis.EMPTY_STREAK ?? 0) + 1 : 0
    if (globalThis.EMPTY_STREAK >= 3)
      throw new Error('连续3轮空答:app 疑似不健康,中止马拉松(避免空跑)。')
    records.push({
      round: round.id,
      durationMs: Date.now() - startedAt,
      timedOut: !!wait.timedOut,
      need: round.need,
      hit,
      fired: fe.fired,
      ok,
      errors: fe.errors,
      answerHead: answer.slice(0, 140),
    })
    console.info(`  ${ok ? '✅' : '❌'} 命中 [${hit.join(',')}] · fired=[${fe.fired.join(',')}]`)
    if (fe.errors.length)
      console.info(`  ⚠ 调用失败 ${fe.errors.length}: ${fe.errors.map((e) => e.tool).join(',')}`)
    await writeFile(join(RUN_DIR, 'progress.json'), JSON.stringify({ sessionId: SESSION, records, findings }, null, 2))
  }
  const passed = records.filter((r) => r.ok).length
  await writeFile(join(RUN_DIR, 'report.json'), JSON.stringify({ sessionId: SESSION, passed, total: records.length, records, findings }, null, 2))
  console.info(`\n▶ 覆盖三期完成:${passed}/${records.length} · 调用失败发现 ${findings.length} · ${RUN_DIR}/report.json`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
