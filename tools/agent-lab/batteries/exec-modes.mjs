#!/usr/bin/env bun
// Phase5 P5-1：执行模式链路（hook config 覆盖 → 内核生效证据）。
// goalMode / plan / proposal 三种机制各开一个会话，从 get_debug full 的
// promptSegments/allowedTools 断言模式真实生效（而非只在请求参数里打了标）。
//
// 用法：bun tools/agent-lab/p5-exec-modes.mjs
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { command, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUNS_DIR = join(HERE, 'runs')

function runId() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `p5m-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

async function debugLastTurn(sessionId) {
  const res = await command({ kind: 'get_debug', sessionId, limit: 1, full: true }).catch(() => null)
  const turns = res?.data?.turns ?? []
  return turns[turns.length - 1] ?? null
}

function segmentIds(turn) {
  return (turn?.promptSegments ?? []).map((s) => s?.id).filter(Boolean)
}

function skippedIds(turn) {
  return (turn?.skippedPromptSegments ?? []).map((s) => s?.id ?? s).filter(Boolean)
}

async function main() {
  const id = runId()
  const runDir = join(RUNS_DIR, id)
  await mkdir(runDir, { recursive: true })
  const checks = []
  const note = (name, ok, detail) => {
    checks.push({ name, ok, detail })
    console.info(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  }
  console.info(`▶ P5-1 执行模式链路 ${id} → ${runDir}\n`)

  // ── goalMode：目标工具三件套 + runtime.goal-mode 段 ─────────────────────
  {
    const sessionId = `p5m-goal-${id}`
    await command({
      kind: 'send_task',
      sessionId,
      // project 空间才不会被 system 空间强制关 goal（send 链 isSystemSpace→false）。
      workspaceRoot: process.cwd(),
      message: '目标：把「hello」翻译成法语并确认完成。请按目标模式推进。',
      config: { goalMode: true },
    })
    await waitIdle(sessionId, { timeoutMs: 240_000 })
    const turn = await debugLastTurn(sessionId)
    const segs = segmentIds(turn)
    const tools = turn?.allowedTools ?? []
    note('goalMode: runtime.goal-mode 段注入', segs.includes('runtime.goal-mode'), `segs=${segs.filter((s) => s.includes('goal')).join(',')}`)
    note('goalMode: goal 工具三件套在 allowedTools', ['get_goal', 'create_goal', 'update_goal'].every((t) => tools.includes(t)), `goalTools=${tools.filter((t) => t.includes('goal')).join(',')}`)
  }

  // ── plan：update_plan 工具 + plan 段 ─────────────────────────────────────
  {
    const sessionId = `p5m-plan-${id}`
    await command({
      kind: 'send_task',
      sessionId,
      workspaceRoot: process.cwd(),
      message: '请为「整理本仓库 tools/agent-lab 的 README」列一个三步计划，暂不执行。',
      config: { promptFeatures: ['plan'] },
    })
    await waitIdle(sessionId, { timeoutMs: 240_000 })
    const turn = await debugLastTurn(sessionId)
    const segs = segmentIds(turn)
    const tools = turn?.allowedTools ?? []
    note('plan: update_plan 在 allowedTools', tools.includes('update_plan'), `planTools=${tools.filter((t) => t.includes('plan')).join(',')}`)
    note('plan: plan 相关段注入', segs.some((s) => s.startsWith('runtime.plan') || s === 'runtime.execution-plan'), `segs=${segs.filter((s) => s.includes('plan')).join(',')}`)
  }

  // ── proposal：工具面收缩 + proposal 段 + skill 索引被跳过（已知交互） ────
  {
    const sessionId = `p5m-prop-${id}`
    await command({
      kind: 'send_task',
      sessionId,
      workspaceRoot: process.cwd(),
      message: '请评审 tools/agent-lab 目录的测试组织方式，给出一份改进提案（不要动手改）。',
      config: { promptFeatures: ['proposal'] },
    })
    await waitIdle(sessionId, { timeoutMs: 300_000 })
    const turn = await debugLastTurn(sessionId)
    const segs = segmentIds(turn)
    const tools = turn?.allowedTools ?? []
    note('proposal: runtime.proposal-mode 段注入', segs.includes('runtime.proposal-mode'), `segs=${segs.filter((s) => s.includes('proposal')).join(',')}`)
    note('proposal: get_proposal/proposal_review 在场', ['get_proposal', 'proposal_review'].every((t) => tools.includes(t)), `propTools=${tools.filter((t) => t.includes('proposal')).join(',')}`)
    note('proposal: 修改类工具被剔除(ws_edit 不在)', !tools.includes('ws_edit'), `toolCount=${tools.length}`)
    // 已知交互：tool_read 被 proposal 白名单过滤 → skill 索引段应被跳过。记录观测。
    const skillIndexInjected = segs.includes('runtime.available-skill-pages')
    const skillIndexSkipped = skippedIds(turn).includes('runtime.available-skill-pages')
    note('proposal:（观测）skill 索引不注入', !skillIndexInjected, `injected=${skillIndexInjected} skipped=${skillIndexSkipped}`)
  }

  await writeFile(join(runDir, 'result.json'), JSON.stringify({ runId: id, checks }, null, 2))
  const pass = checks.filter((c) => c.ok).length
  console.info(`\n▶ 完成：${pass}/${checks.length} 通过`)
  process.exit(pass === checks.length ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
