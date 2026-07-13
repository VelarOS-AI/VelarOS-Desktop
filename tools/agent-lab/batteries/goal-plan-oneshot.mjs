#!/usr/bin/env bun
// Phase5 P5-4：goal/plan 工具一次成功率（证据门删除后）。
// goal 会话：创建目标→完成步骤→标记 complete；plan 会话：建计划→完成步骤。
// 断言：update_goal/update_plan 全部调用零错误（尤其没有 evidence 类校验错误），目标/计划真实推进。
//
// 用法：bun tools/agent-lab/p5-goal-plan-oneshot.mjs
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { command, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUNS_DIR = join(HERE, 'runs')

function runId() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `p5g-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

async function allTurns(sessionId) {
  const res = await command({ kind: 'get_debug', sessionId, limit: 24, full: true }).catch(() => null)
  return res?.data?.turns ?? []
}

/** 汇总某工具的调用与错误：从 assistant tool-call + tool 角色 result 里配对。 */
function toolStats(turns, names) {
  const calls = []
  const errors = []
  for (const turn of turns) {
    for (const message of turn?.messages ?? []) {
      if (!Array.isArray(message?.content)) continue
      for (const part of message.content) {
        if (part?.type === 'tool-call' && names.includes(part.toolName)) calls.push(part)
        if (part?.type === 'tool-result' && names.includes(part.toolName)) {
          const text = JSON.stringify(part.output ?? part.result ?? '')
          if (/VALIDATION|error|Error|失败|requires evidence|证据/.test(text) && !/"status"/.test(text.slice(0, 40)))
            errors.push(text.slice(0, 200))
        }
      }
    }
  }
  return { calls, errors }
}

async function main() {
  const id = runId()
  const runDir = join(RUNS_DIR, id)
  await mkdir(runDir, { recursive: true })
  const checks = []
  const note = (name, ok, detail) => {
    checks.push({ name, ok, detail })
    console.info(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${String(detail).slice(0, 120)}` : ''}`)
  }
  console.info(`▶ P5-4 goal/plan 一次成功率 ${id} → ${runDir}\n`)

  // ── goal 链：创建→逐步完成→complete ────────────────────────────────
  {
    const sessionId = `p5g-goal-${id}`
    await command({
      kind: 'send_task',
      sessionId,
      workspaceRoot: process.cwd(),
      message:
        '按目标模式做一个小任务：目标是「给出 3 的前 4 个倍数」。请创建目标（两步：计算、汇报），逐步完成并最终把目标标记为 complete，然后回复结果。',
      config: { goalMode: true },
    })
    await waitIdle(sessionId, { timeoutMs: 300_000 })
    const turns = await allTurns(sessionId)
    await writeFile(join(runDir, 'goal-turns.json'), JSON.stringify(turns, null, 2))
    const goal = toolStats(turns, ['create_goal', 'update_goal', 'get_goal'])
    const updates = goal.calls.filter((c) => c.toolName === 'update_goal')
    note('goal: 模型使用了 goal 工具', goal.calls.length >= 2, `calls=${goal.calls.map((c) => c.toolName).join(',')}`)
    note('goal: update_goal 零错误(无证据类拒绝)', goal.errors.length === 0, goal.errors[0] ?? `updates=${updates.length}`)
    const completed = updates.some((c) => JSON.stringify(c.input ?? c.args ?? {}).includes('"complete"'))
    note('goal: 目标被标记 complete', completed, '')
  }

  // ── plan 链：建计划→完成步骤 ───────────────────────────────────────
  {
    const sessionId = `p5g-plan-${id}`
    await command({
      kind: 'send_task',
      sessionId,
      workspaceRoot: process.cwd(),
      message:
        '用计划模式做：为「说出两种排序算法并各用一句话解释」建一个两步计划（列举、解释），按步骤执行并逐步用 complete_step 标记完成，最后给出答案。',
      config: { promptFeatures: ['plan'] },
    })
    await waitIdle(sessionId, { timeoutMs: 300_000 })
    const turns = await allTurns(sessionId)
    await writeFile(join(runDir, 'plan-turns.json'), JSON.stringify(turns, null, 2))
    const plan = toolStats(turns, ['update_plan'])
    note('plan: 模型使用了 update_plan', plan.calls.length >= 1, `calls=${plan.calls.length}`)
    note('plan: update_plan 零错误(无证据类拒绝)', plan.errors.length === 0, plan.errors[0] ?? '')
    const completedStep = plan.calls.some((c) => JSON.stringify(c.input ?? c.args ?? {}).includes('complete_step'))
    // 观测项：琐碎任务模型可能建计划后直接作答（收尾门宽松放行），不算工具可用性失败。
    note('plan:（观测）complete_step 被使用', completedStep, completedStep ? '' : '模型建计划后直接作答')
  }

  await writeFile(join(runDir, 'result.json'), JSON.stringify({ runId: id, checks }, null, 2))
  const pass = checks.filter((c) => c.ok).length
  console.info(`\n▶ 完成：${pass}/${checks.length} 通过`)
  process.exit(pass === checks.length ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
