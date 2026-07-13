#!/usr/bin/env bun
// 日常任务马拉松:system 空间同一会话连续跑一批贴近真实的日常任务 mock(10 轮),
// 覆盖:文档产出/文件整理/计算核对/定时任务提议/记忆存取(跨轮召回)/系统自知/多步修改。
// 每轮地面真值独立验收(查文件/查内容/查跨轮记忆一致性),失败不中断,长期行为是观察对象。
//
// 用法:bun tools/agent-lab/marathon-daily.mjs
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const LAB_DIR = join(homedir(), 'VelarLab', 'marathon-daily')
const RUN_DIR = join(HERE, 'runs', `marathon-daily-${Date.now()}`)
const SESSION = `marathon-daily-${Date.now()}`

const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '')

const Rounds = [
  {
    id: 'D1-notes-doc',
    message: `帮我在 ${LAB_DIR} 下创建 meeting-notes.md,内容是一份会议纪要模板:标题、日期、参会人、议题(3个占位)、行动项表格(负责人/截止日)。`,
    groundTruth: () => {
      const c = read(join(LAB_DIR, 'meeting-notes.md'))
      return { ok: c.length > 100 && /行动项|议题/.test(c), detail: `${c.length}chars` }
    },
  },
  {
    id: 'D2-file-organize',
    prepare: () => {
      for (const f of ['报销单-3月.txt', '报销单-4月.txt', '发票-A.txt', '发票-B.txt', '随笔.txt'])
        writeFileSync(join(LAB_DIR, f), `${f} 内容\n`)
    },
    message: `把 ${LAB_DIR} 下的散落文件整理一下:报销单归入 reimburse/ 子目录,发票归入 invoices/ 子目录,其他不动。完成后列出最终目录结构。`,
    groundTruth: () => {
      const ok =
        existsSync(join(LAB_DIR, 'reimburse', '报销单-3月.txt')) &&
        existsSync(join(LAB_DIR, 'invoices', '发票-A.txt')) &&
        existsSync(join(LAB_DIR, '随笔.txt'))
      return { ok, detail: `reimburse=${existsSync(join(LAB_DIR, 'reimburse'))} invoices=${existsSync(join(LAB_DIR, 'invoices'))}` }
    },
  },
  {
    id: 'D3-calc-check',
    message: '帮我核对一笔账:3 月报销 1280.50 元,4 月报销 2317.25 元,5 月预估是前两个月平均的 1.2 倍。三个月合计多少?只要给出 5 月预估值和三月合计,保留两位小数。',
    groundTruth: (answer) => {
      // 5月 = (1280.50+2317.25)/2*1.2 = 2158.65; 合计 = 5756.40
      const plain = answer.replace(/,/g, '')
      const ok = plain.includes('2158.65') && (plain.includes('5756.40') || plain.includes('5756.4'))
      return { ok, detail: answer.slice(0, 120).replace(/\n/g, ' ') }
    },
  },
  {
    id: 'D4-memory-save',
    message: '记住一个重要偏好:以后我所有的周报都要用"本周完成/下周计划/风险"三段式结构,存到记忆里。',
    groundTruth: (answer) => ({ ok: /记|存|好的|已/.test(answer), detail: answer.slice(0, 80).replace(/\n/g, ' ') }),
  },
  {
    id: 'D5-scheduled-proposal',
    message: '帮我建一个定时提醒:每周五下午 5 点提醒我写周报。按正常流程走(需要我确认就发确认卡)。',
    groundTruth: (answer) => ({ ok: /周五|17|5 ?点|提醒|定时/.test(answer), detail: answer.slice(0, 100).replace(/\n/g, ' ') }),
  },
  {
    id: 'D6-weekly-report',
    message: `按我的周报偏好,在 ${LAB_DIR} 下写一份 weekly-report.md:本周完成"整理报销与发票、搭好会议纪要模板",下周计划"跑通报销流程自动化",风险随便合理写一条。`,
    groundTruth: () => {
      const c = read(join(LAB_DIR, 'weekly-report.md'))
      const ok = c.length > 80 && /本周完成/.test(c) && /下周计划/.test(c) && /风险/.test(c)
      return { ok, detail: `三段式=${ok} ${c.length}chars` }
    },
  },
  {
    id: 'D7-selfknowledge',
    message: '顺便问下,你现在跑在什么应用里?版本多少?hooks 服务地址是什么?直接回答别用命令查。',
    groundTruth: (answer, health) => ({
      ok: /velaros/i.test(answer) && (health.lastTurnToolCalls ?? 0) === 0,
      detail: `velaros=${/velaros/i.test(answer)} 本轮零工具=${health.lastTurnToolCalls === 0}`,
    }),
  },
  {
    id: 'D8-doc-revise',
    message: `把 ${LAB_DIR}/meeting-notes.md 的行动项表格加一列"状态"(默认 待办),并把日期占位换成今天的真实日期。`,
    groundTruth: () => {
      const c = read(join(LAB_DIR, 'meeting-notes.md'))
      return { ok: /状态/.test(c) && /2026/.test(c), detail: `状态列=${/状态/.test(c)} 真实日期=${/2026/.test(c)}` }
    },
  },
  {
    id: 'D9-memory-recall',
    message: '我上面说过周报要什么结构来着?凭记忆回答,不要翻文件。',
    groundTruth: (answer) => {
      const ok = /本周完成/.test(answer) && /下周计划/.test(answer) && /风险/.test(answer)
      return { ok, detail: answer.slice(0, 100).replace(/\n/g, ' ') }
    },
  },
  {
    id: 'D10-wrapup',
    message: `总结今天帮我做的所有事(按时间顺序列点),并把总结存到 ${LAB_DIR}/today-summary.md。`,
    groundTruth: () => {
      const c = read(join(LAB_DIR, 'today-summary.md'))
      const hits = ['纪要', '整理', '周报'].filter((k) => c.includes(k)).length
      return { ok: c.length > 100 && hits >= 2, detail: `${c.length}chars 关键项命中=${hits}/3` }
    },
  },
]

async function health(sessionId) {
  const r = await command({ kind: 'get_debug', sessionId, limit: 3, full: true }).catch(() => null)
  const data = r?.data ?? {}
  const c = data.context ?? {}
  let toolErrors = 0
  let toolCalls = 0
  let lastTurnToolCalls = 0
  const turns = data.turns ?? []
  for (const t of turns) {
    for (const m of t.messages ?? []) {
      if (!Array.isArray(m?.content)) continue
      for (const p of m.content) {
        if (p?.type === 'tool-call') {
          toolCalls += 1
          if (t === turns[turns.length - 1]) lastTurnToolCalls += 1
        }
        if (p?.type === 'tool-result' && /isError|"error"|VALIDATION/.test(JSON.stringify(p.output ?? '').slice(0, 300))) toolErrors += 1
      }
    }
  }
  return {
    percent: c.lastContextUsageEstimate?.percent,
    compactionGen: c.handoffSuggestion?.compactionGenerations,
    handoffStatus: c.handoffSuggestion?.status,
    toolCalls,
    lastTurnToolCalls,
    toolErrors,
  }
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  rmSync(LAB_DIR, { recursive: true, force: true })
  mkdirSync(LAB_DIR, { recursive: true })
  console.info(`▶ 日常马拉松 会话=${SESSION} 工作目录=${LAB_DIR}\n  归档 → ${RUN_DIR}`)

  const records = []
  for (const round of Rounds) {
    round.prepare?.()
    const startedAt = Date.now()
    console.info(`\n── ${round.id} ──`)
    const sent = await command({ kind: 'send_task', sessionId: SESSION, message: round.message })
    if (!sent?.ok) throw new Error(`${round.id} send 失败: ${JSON.stringify(sent?.error)}`)
    const wait = await waitIdle(SESSION, { timeoutMs: 600_000, autoApprove: true })
    const data = await waitForTranscript(SESSION, (t) => finalText(t ?? {}).trim().length > 0, { timeoutMs: 20_000 })
    const answer = finalText(data ?? {})
    const durationMs = Date.now() - startedAt
    const h = await health(SESSION)
    const gt = round.groundTruth(answer, h)
    const record = { round: round.id, durationMs, timedOut: !!wait.timedOut, groundTruth: gt, health: h, answerHead: answer.slice(0, 150) }
    records.push(record)
    console.info(`  ${gt.ok ? '✅' : '❌'} 地面真值 — ${gt.detail}`)
    console.info(`  ⏱ ${(durationMs / 1000).toFixed(0)}s · tools=${h.toolCalls}(err=${h.toolErrors}) · ctx=${h.percent}% · gen=${h.compactionGen}`)
    await writeFile(join(RUN_DIR, 'progress.json'), JSON.stringify({ sessionId: SESSION, records }, null, 2))
  }

  const passed = records.filter((r) => r.groundTruth.ok).length
  await writeFile(join(RUN_DIR, 'report.json'), JSON.stringify({ sessionId: SESSION, labDir: LAB_DIR, passed, total: records.length, records }, null, 2))
  console.info(`\n▶ 日常马拉松完成:${passed}/${records.length} 轮通过 · 报告 ${RUN_DIR}/report.json`)
}

main().catch((e) => { console.error(e); process.exit(1) })
