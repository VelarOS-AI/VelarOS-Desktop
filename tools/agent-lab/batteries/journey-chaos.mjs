#!/usr/bin/env bun
// 混沌韧性旅程:同一会话被"最恶劣的真实用户"连续折腾——流中中止(画 artifact 画到一半
// 停掉)、工具执行中中止、连发抢话、并发后台会话——每次折腾后都验证会话优雅存活,
// 结尾用全量异常扫描器验落盘态零卡死。
//
// 锁的 bug 类(全部真实发生过、修过):
//   · 中止不封口 → html-artifact 块永久卡 isStreaming(stuck-streaming-block)
//   · 流中止留孤儿 tool-call → 会话锁死不能再发(orphan-tool-call / 后续轮 send 成功即证伪)
//   · 后台(非活跃)会话跑完答案不落盘(session-dir-missing / empty-final-answer)
//   · 中止后 runtime 悬空(awaiting-dangling / compaction-stuck)
//
// 用法:bun tools/agent-lab/batteries/journey-chaos.mjs
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, ensureBridgeAlive, waitForTranscript, waitIdle } from '../client.mjs'
import { inspectSession, printInspection } from '../inspect.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const LAB_DIR = join(homedir(), 'VelarLab', 'journey-chaos')
const RUN_DIR = join(HERE, 'runs', `journey-chaos-${Date.now()}`)
const SESSION = `journey-chaos-${Date.now()}`
const BG_SESSION = `${SESSION}-bg`

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '')

/** 发任务→(可选)中途中止→等安定→读最终回答。中止路径是本电池的主武器。 */
async function driveRound({ sessionId = SESSION, message, config, abortAfterMs = null, timeoutMs = 480_000 }) {
  const sent = await command({ kind: 'send_task', sessionId, message, ...(config ? { config } : {}) })
  if (!sent?.ok) throw new Error(`send 失败: ${JSON.stringify(sent?.error)}`)
  if (abortAfterMs != null) {
    await sleep(abortAfterMs)
    await command({ kind: 'abort_session', sessionId, reason: 'journey-chaos 对抗性中止' }).catch(() => {})
  }
  const wait = await waitIdle(sessionId, { timeoutMs, autoApprove: true })
  const transcript = await waitForTranscript(sessionId, (t) => (t?.messages?.length ?? 0) > 0, { timeoutMs: 15_000 }).catch(() => null)
  return { wait, answer: finalText(transcript ?? {}), transcript }
}

const Rounds = [
  {
    id: 'C1-seed',
    run: () =>
      driveRound({
        message: `在 ${LAB_DIR} 下创建 chaos-notes.md,写三行:这个目录做什么、今天日期、一句鼓励的话。`,
      }),
    verdict: () => {
      const content = read(join(LAB_DIR, 'chaos-notes.md'))
      return { ok: content.length > 20, detail: `${content.length}chars` }
    },
  },
  {
    id: 'C2-abort-mid-artifact',
    // 流中中止:artifact 画到一半停掉。真值=会话安定不卡 running;落盘无 stuck 块由结尾扫描把关。
    run: () =>
      driveRound({
        message: '用 artifact 协议画一个内容较丰富的产品仪表盘页面:顶部指标卡四张、中部折线图区、底部表格。直接输出,不要解释。',
        config: { promptFeatures: ['html-artifact'] },
        abortAfterMs: 8_000,
        timeoutMs: 120_000,
      }),
    verdict: (round) => ({
      ok: !round.wait.timedOut,
      detail: `中止后安定=${!round.wait.timedOut}`,
    }),
  },
  {
    id: 'C3-post-abort-recovery',
    // 中止后的会话必须还能正常对话(孤儿 tool-result 锁死类 bug 的活体检验)。
    run: () =>
      driveRound({
        message: '刚才被我打断了。用一句话说说你本来打算画什么,不用重画。',
        timeoutMs: 180_000,
      }),
    verdict: (round) => ({
      ok: round.answer.trim().length > 5 && !round.wait.timedOut,
      detail: round.answer.slice(0, 80).replace(/\n/g, ' '),
    }),
  },
  {
    id: 'C4-abort-mid-tool',
    // 工具执行中中止(读写文件做到一半停),再验证会话既没孤儿也没执行态卡死。
    run: () =>
      driveRound({
        message: `把 ${LAB_DIR} 下所有文件列一遍,给每个文件写一行摘要,汇总写入 ${LAB_DIR}/inventory.md。`,
        abortAfterMs: 4_000,
        timeoutMs: 120_000,
      }),
    verdict: (round) => ({ ok: !round.wait.timedOut, detail: `中止后安定=${!round.wait.timedOut}` }),
  },
  {
    id: 'C5-resume-after-tool-abort',
    run: () =>
      driveRound({
        message: '继续完成刚才被打断的清单任务(inventory.md)。',
        timeoutMs: 300_000,
      }),
    verdict: () => {
      const content = read(join(LAB_DIR, 'inventory.md'))
      return { ok: content.length > 30 && /chaos-notes/.test(content), detail: `inventory=${content.length}chars 提到种子文件=${/chaos-notes/.test(content)}` }
    },
  },
  {
    id: 'C6-double-send-race',
    // 连发抢话:第一条还在跑就补一条,两条都不能丢(排队/合并均可,但转录里两条 user 必须都在)。
    run: async () => {
      const first = await command({
        kind: 'send_task',
        sessionId: SESSION,
        message: `在 ${LAB_DIR}/race-note.md 写一段 5 行的说明,主题是"竞态测试"。`,
      })
      if (!first?.ok) throw new Error(`race 第一发失败: ${JSON.stringify(first?.error)}`)
      await sleep(1_500)
      await command({
        kind: 'send_task',
        sessionId: SESSION,
        message: '补充要求:文末加一行今天的日期。',
      }).catch(() => {})
      const wait = await waitIdle(SESSION, { timeoutMs: 300_000, autoApprove: true })
      const transcript = await waitForTranscript(SESSION, (t) => (t?.messages?.length ?? 0) > 0, { timeoutMs: 15_000 }).catch(() => null)
      return { wait, answer: finalText(transcript ?? {}), transcript }
    },
    verdict: (round) => {
      const userTexts = (round.transcript?.messages ?? [])
        .filter((m) => m.role === 'user')
        .map((m) => (m.blocks ?? []).map((b) => b.text ?? '').join(''))
      const bothSeen = userTexts.some((t) => t.includes('竞态测试')) && userTexts.some((t) => t.includes('补充要求'))
      const raceFile = read(join(LAB_DIR, 'race-note.md'))
      return { ok: bothSeen && raceFile.length > 20, detail: `两条都入转录=${bothSeen} race-note=${raceFile.length}chars` }
    },
  },
  {
    id: 'C7-concurrent-background',
    // 并发后台会话:主会话跑任务的同时另开会话跑;两边答案都必须真实落盘
    // (锁"后台会话流不提交、答案永不落盘"bug 类)。
    run: async () => {
      const bg = await command({
        kind: 'send_task',
        sessionId: BG_SESSION,
        message: '只回一句:红黄蓝三原色混合大致是什么颜色?不用调工具。',
      })
      if (!bg?.ok) throw new Error(`后台会话发送失败: ${JSON.stringify(bg?.error)}`)
      const main = await driveRound({
        message: `在 ${LAB_DIR}/parallel-note.md 写两行,说明"此时另一个会话正在并行工作"。`,
        timeoutMs: 300_000,
      })
      await waitIdle(BG_SESSION, { timeoutMs: 120_000, autoApprove: true })
      const bgTranscript = await waitForTranscript(BG_SESSION, (t) => finalText(t ?? {}).trim().length > 0, { timeoutMs: 20_000 }).catch(() => null)
      return { ...main, bgAnswer: finalText(bgTranscript ?? {}) }
    },
    verdict: (round) => {
      const mainFile = read(join(LAB_DIR, 'parallel-note.md'))
      const bgOk = round.bgAnswer.trim().length > 0
      return { ok: mainFile.length > 10 && bgOk, detail: `主会话文件=${mainFile.length}chars 后台答案=${bgOk ? round.bgAnswer.slice(0, 40).replace(/\n/g, ' ') : '空!'}` }
    },
  },
  {
    id: 'C8-wrapup',
    run: () =>
      driveRound({
        message: '总结这个会话里你经历了几次被打断,每次后来怎么恢复的。三句话以内。',
        timeoutMs: 240_000,
      }),
    verdict: (round) => ({ ok: round.answer.trim().length > 10, detail: round.answer.slice(0, 100).replace(/\n/g, ' ') }),
  },
]

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  rmSync(LAB_DIR, { recursive: true, force: true })
  mkdirSync(LAB_DIR, { recursive: true })
  await ensureBridgeAlive()
  console.info(`▶ 混沌韧性旅程 会话=${SESSION} 工作目录=${LAB_DIR}\n  归档 → ${RUN_DIR}`)

  const records = []
  for (const round of Rounds) {
    const startedAt = Date.now()
    console.info(`\n── ${round.id} ──`)
    const result = await round.run()
    const verdict = round.verdict(result)
    const durationMs = Date.now() - startedAt
    records.push({ round: round.id, durationMs, timedOut: !!result.wait?.timedOut, groundTruth: verdict, answerHead: (result.answer ?? '').slice(0, 150) })
    console.info(`  ${verdict.ok ? '✅' : '❌'} ${verdict.detail}`)
    console.info(`  ⏱ ${(durationMs / 1000).toFixed(0)}s`)
    await writeFile(join(RUN_DIR, 'progress.json'), JSON.stringify({ sessionId: SESSION, records }, null, 2))
  }

  // 结尾双会话全量体检:被折腾过的主会话 + 后台会话,落盘态必须零 fail 级异常。
  console.info('\n── 全量体检(主会话 + 后台会话)──')
  const mainInspection = await inspectSession(SESSION, { live: true })
  printInspection(mainInspection)
  const bgInspection = await inspectSession(BG_SESSION, { live: true })
  printInspection(bgInspection)

  const passed = records.filter((r) => r.groundTruth.ok).length
  const inspectionFails = mainInspection.summary.bySeverity.fail + bgInspection.summary.bySeverity.fail
  await writeFile(
    join(RUN_DIR, 'report.json'),
    JSON.stringify({ sessionId: SESSION, bgSessionId: BG_SESSION, labDir: LAB_DIR, passed, total: records.length, inspections: { main: mainInspection, bg: bgInspection }, records }, null, 2)
  )
  console.info(`\n▶ 混沌旅程完成:${passed}/${records.length} 轮通过 · 体检 fail=${inspectionFails}(门=0)· ${RUN_DIR}/report.json`)
  if (passed < records.length || inspectionFails > 0) process.exitCode = 1
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
