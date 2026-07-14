#!/usr/bin/env bun
// 覆盖马拉松二期:精准打过夜横扫「未触达」的四个工具族——
//   memory 生命周期(save/search/archive)、knowledge 同步(sync/diagnostics)、
//   scheduled 生命周期(propose/run_now/runs/update/delete)、proposal 审批环(get/review)。
// 每族按真实生命周期串成连续任务(建→查→改→删),GT=目标工具确实 fired;
// 所有 tool-result 里的 isError/VALIDATION/tool_execution_failed 单独归档为「调用失败发现」。
import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUN_DIR = join(HERE, 'runs', `marathon-coverage2-${Date.now()}`)
const SESSION = `marathon-cov2-${Date.now()}`
const PROJ = join(homedir(), 'VelarLab', 'coverage2-proj')

// 每个 need 是「本轮至少要看到 fired 一个」的目标集(any-of),对 lifecycle 更贴合:
// 模型可能一轮里既 update 又 list,只要目标族的核心工具触达即算命中。
const Rounds = [
  {
    id: 'M1-save',
    need: ['save_memory'],
    message:
      '记一件事到你的长期记忆里:我这个人偏好所有代码用 2 空格缩进、不用 tab。用你的记忆功能正式存下来,别只是嘴上答应。',
  },
  {
    id: 'M2-search',
    need: ['search_memories'],
    message: '搜一下你记忆里关于「缩进偏好」的内容,把最匹配的那条完整读出来给我确认。',
  },
  {
    id: 'M3-archive',
    need: ['archive_memory'],
    message: '刚才那条缩进偏好的记忆我不需要了,把它归档删除掉,删完确认一下还在不在。',
  },
  {
    id: 'K1-sync',
    need: ['sync_knowledge_workspace'],
    workspaceRoot: PROJ,
    message:
      '把当前这个项目同步进知识库、建立索引(用知识库同步工具),完成后告诉我索引了几个文件。',
  },
  {
    id: 'K2-diag',
    need: ['get_knowledge_diagnostics'],
    workspaceRoot: PROJ,
    message: '看一下知识库现在的诊断/健康状态:索引了多少条目、有没有异常。',
  },
  {
    id: 'S1-propose',
    need: ['propose_scheduled_task'],
    message:
      '帮我建一个定时任务:每天上午 9 点提醒我「站起来活动一下」。建好后确认任务已创建。',
  },
  {
    id: 'S2-run-now',
    need: ['run_scheduled_task_now'],
    message: '把刚建的那个「活动一下」提醒任务现在立刻手动执行一次,让我看看效果。',
  },
  {
    id: 'S3-runs-update',
    need: ['get_scheduled_task_runs', 'update_scheduled_task'],
    message:
      '看下那个「活动一下」任务到目前为止的运行历史记录;然后把提醒时间从上午 9 点改成上午 10 点。',
  },
  {
    id: 'S4-delete',
    need: ['delete_scheduled_task'],
    message: '那个「活动一下」提醒任务我不要了,把它彻底删除掉,删完列一下确认没了。',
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
  const c = r?.data?.context ?? {}
  return { fired: [...fired], errors, percent: c.lastContextUsageEstimate?.percent }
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
      ...(round.workspaceRoot ? { workspaceRoot: round.workspaceRoot } : {}),
    })
    if (!sent?.ok) throw new Error(`${round.id} send 失败: ${JSON.stringify(sent?.error)}`)
    const wait = await waitIdle(SESSION, { timeoutMs: 300_000, autoApprove: true })
    const data = await waitForTranscript(SESSION, (t) => finalText(t ?? {}).trim().length > 0, {
      timeoutMs: 20_000,
    })
    const answer = finalText(data ?? {})
    // 工具检测 settle:目标未命中时隔 3s 复读一次(工具账本落盘晚于 idle 的时序假阴性)。
    let fe = await firedAndErrors(SESSION)
    // any-of 命中:目标族里任一核心工具 fired 即算命中(lifecycle 轮更贴合)。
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
    // app 健康守卫:连续空答=app 挂了,中止而非空跑。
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
  console.info(`\n▶ 覆盖二期完成:${passed}/${records.length} · 调用失败发现 ${findings.length} · ${RUN_DIR}/report.json`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
