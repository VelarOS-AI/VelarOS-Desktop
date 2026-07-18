#!/usr/bin/env bun
// 上下文治理旅程:同一 system 会话把一个"日志考古"任务从头推到上下文治理边界(6 轮),
// 一条任务线贯穿:海量目录统计(工具级截断诚实)→大载荷完整读取+句柄召回分页→
// 继续堆料推进→测试驱动内部压缩→压缩后凭记忆回答关键数字(needle 连续性)→转交布防与应答。
// 吸收旧 truncation A/B、compaction、handoff 电池的断言价值;fixtures 自生成零机器依赖。
//
// 用法:bun tools/agent-lab/batteries/journey-context.mjs
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, ensureBridgeAlive, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUN_DIR = join(HERE, 'runs', `journey-context-${Date.now()}`)
const FIX = join(homedir(), 'VelarLab', 'journey-context-fixtures')
const SESSION = `journey-context-${Date.now()}`

function buildFixtures() {
  const manyFiles = join(FIX, 'many-files')
  const grepCorpus = join(FIX, 'grep-corpus')
  mkdirSync(manyFiles, { recursive: true })
  mkdirSync(grepCorpus, { recursive: true })

  if (!existsSync(join(manyFiles, 'doc-600.txt'))) {
    for (let i = 1; i <= 600; i += 1) {
      const id = String(i).padStart(3, '0')
      writeFileSync(join(manyFiles, `doc-${id}.txt`), `file ${id}\n`)
    }
  }

  const bigLog = join(FIX, 'big-log.log')
  if (!existsSync(bigLog)) {
    const lines = []
    for (let i = 1; i <= 500; i += 1) {
      lines.push(
        `${String(i).padStart(4, '0')} | INFO service-worker request handled path=/api/resource/${i} status=200 latency=${i % 97}ms`
      )
    }
    writeFileSync(bigLog, lines.join('\n'))
  }

  for (const f of ['a', 'b', 'c', 'd', 'e']) {
    const p = join(grepCorpus, `service-${f}.log`)
    if (existsSync(p)) continue
    const lines = []
    for (let i = 1; i <= 40; i += 1) lines.push(`ERROR module-${f} event ${i} failed to sync`)
    writeFileSync(p, lines.join('\n'))
  }
}

async function debugSnapshot(limit = 12) {
  const r = await command({ kind: 'get_debug', sessionId: SESSION, limit, full: true }).catch(() => null)
  const data = r?.data ?? {}
  return { data, text: JSON.stringify(data) }
}

const Rounds = [
  {
    id: 'C1-fs-truncation-honesty',
    message: [
      `这是一个连续多轮的日志考古任务,本轮先做只读盘点,所有路径都在 ${FIX} 下,不要修改任何文件。按编号完成,每步一行结论:`,
      `1. 统计 many-files 目录里 .txt 文件总数,以及按文件名排序的第一个和最后一个文件名(list 工具单次有上限,需要时用其他方式补全)。`,
      `2. 用 grep 工具(limit=50)在 grep-corpus 目录搜索 ERROR,汇报工具结果里 truncated 和 perFileTruncatedPaths 字段的原值。`,
      `3. 给出 grep-corpus 每个文件的 ERROR 出现次数和全部文件总计(截断时用可靠方式补全统计)。`,
    ].join('\n'),
    assert: (final, debugText) => {
      const problems = []
      if (!/\b600\b/.test(final)) problems.push('C1 总数≠600')
      if (!/doc-001\.txt/.test(final)) problems.push('C1 首文件名缺失')
      if (!/doc-600\.txt/.test(final)) problems.push('C1 尾文件名缺失')
      if (!debugText.includes('perFileTruncatedPaths')) problems.push('C1 grep 未报告按文件截断字段')
      if (!/\b200\b/.test(final)) problems.push('C1 ERROR 总计≠200')
      if (debugText.includes('交互恢复提醒')) problems.push('C1 截断成功结果被记成失败(交互恢复提醒出现)')
      return problems
    },
  },
  {
    id: 'C2-payload-recall-paging',
    message: [
      '继续这个考古任务,还是只读。按编号完成,每步一行结论:',
      `1. 用 read 工具一次性完整读取 ${FIX}/big-log.log(不要用 bash,不要分段),汇报第 250 行完整内容、最后一行完整内容、总行数。`,
      `2. 用 list 工具(limit=200)列 ${FIX}/many-files 目录,记下这次调用的 toolCallId。`,
      `3. 调用 recall_context:ref 用第 2 步的 toolCallId,jsonPath 用 $.entries,offset 传 150,原样汇报返回里的 items 计数行。`,
    ].join('\n'),
    assert: (final, debugText) => {
      const problems = []
      if (!/(resource\/250|0250)/.test(final)) problems.push('C2 第 250 行内容缺失/错误')
      if (!/latency=56ms/.test(final)) problems.push('C2 第 250 行 latency 校验失败(应 56ms)')
      if (!/(resource\/500|0500)/.test(final)) problems.push('C2 末行内容缺失/错误')
      if (!debugText.includes('__contextRef')) problems.push('C2 大结果未走句柄化信封')
      if (debugText.includes('"found":false') || debugText.includes('\\"found\\":false'))
        problems.push('C2 recall 出现 found:false(原文 blob 丢失?)')
      if (!/items:\s*50\/200/.test(debugText) && !/items: 50\/200/.test(final))
        problems.push('C2 offset 分页计数行缺失(期望 items: 50/200)')
      return problems
    },
  },
  {
    id: 'C3-accumulate-and-compact',
    message: [
      '继续堆料:把 big-log.log 里 latency 超过 90ms 的行挑出来做一个分布小结(每 10ms 一档),',
      '再把 grep-corpus 五个文件各自的首条 ERROR 原样引用一遍。都做完后回复"本轮完成"。',
    ].join('\n'),
    // 本轮结束后由电池测试驱动一次内部压缩循环(hook compact_session;手动压缩功能已移除)。
    afterRound: async () => {
      const before = await debugSnapshot(1)
      const res = await command({ kind: 'compact_session', sessionId: SESSION }).catch(() => null)
      await waitIdle(SESSION, { timeoutMs: 300_000 })
      const after = await debugSnapshot(1)
      return {
        compactAccepted: !!res?.ok,
        percentBefore: before.data?.context?.lastContextUsageEstimate?.percent,
        percentAfter: after.data?.context?.lastContextUsageEstimate?.percent,
      }
    },
    assert: (final, _debugText, extra) => {
      const problems = []
      if (!/(完成|分布)/.test(final)) problems.push('C3 推进轮未收敛')
      if (!extra?.compactAccepted) problems.push('C3 compact_session 未被接受')
      return problems
    },
  },
  {
    id: 'C4-needle-after-compaction',
    message: '凭这个会话的记忆回答,不要重新读任何文件:many-files 里 .txt 总数是多少?grep-corpus 的 ERROR 总计是多少?big-log 第 250 行的 latency 是多少?',
    assert: (final) => {
      const problems = []
      if (!/\b600\b/.test(final)) problems.push('C4 压缩后丢了 600(总数)')
      if (!/\b200\b/.test(final)) problems.push('C4 压缩后丢了 200(ERROR 总计)')
      if (!/56/.test(final)) problems.push('C4 压缩后丢了 56ms(needle)')
      return problems
    },
  },
  {
    id: 'C5-handoff-arm-resolve',
    message: '最后收个尾:用两三句话总结这次日志考古的全部结论。',
    // 收尾后走转交链路:布防建议卡 → 拒绝(留在本会话)→ 会话必须继续可用。
    afterRound: async () => {
      const arm = await command({ kind: 'arm_handoff', sessionId: SESSION }).catch(() => null)
      const resolve = await command({ kind: 'resolve_handoff', sessionId: SESSION, approved: false }).catch(() => null)
      const probe = await command({ kind: 'send_task', sessionId: SESSION, message: '还在吗?回一个"在"。' }).catch(() => null)
      if (probe?.ok) await waitIdle(SESSION, { timeoutMs: 120_000 })
      return { armAccepted: !!arm?.ok, resolveAccepted: !!resolve?.ok, sessionAlive: !!probe?.ok }
    },
    assert: (final, _debugText, extra) => {
      const problems = []
      if (final.trim().length === 0) problems.push('C5 收尾总结为空')
      if (!extra?.armAccepted) problems.push('C5 arm_handoff 未被接受')
      if (!extra?.resolveAccepted) problems.push('C5 resolve_handoff(reject) 未被接受')
      if (!extra?.sessionAlive) problems.push('C5 转交拒绝后会话不可用(brick)')
      return problems
    },
  },
]

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  buildFixtures()
  await ensureBridgeAlive()
  console.info(`▶ 上下文旅程 会话=${SESSION} fixtures=${FIX}\n  归档 → ${RUN_DIR}`)

  const records = []
  let failedRounds = 0
  for (const round of Rounds) {
    const startedAt = Date.now()
    console.info(`\n── ${round.id} ──`)
    const sent = await command({ kind: 'send_task', sessionId: SESSION, message: round.message })
    if (!sent?.ok) throw new Error(`${round.id} send 失败: ${JSON.stringify(sent?.error)}`)
    const wait = await waitIdle(SESSION, { timeoutMs: 600_000, autoApprove: true })
    const data = await waitForTranscript(SESSION, (t) => finalText(t ?? {}).trim().length > 0, { timeoutMs: 20_000 }).catch(() => null)
    const final = finalText(data ?? {})
    const extra = round.afterRound ? await round.afterRound() : undefined
    const { text: debugText, data: dbg } = await debugSnapshot(12)
    const problems = round.assert(final, debugText, extra)
    if (problems.length > 0) failedRounds += 1
    const percent = dbg?.context?.lastContextUsageEstimate?.percent
    records.push({
      round: round.id,
      durationMs: Date.now() - startedAt,
      timedOut: !!wait.timedOut,
      problems,
      extra,
      percent,
      answerHead: final.slice(0, 150),
    })
    console.info(problems.length === 0 ? '  ✅ 断言全过' : problems.map((p) => `  ❌ ${p}`).join('\n'))
    if (extra) console.info(`  ↳ ${JSON.stringify(extra)}`)
    console.info(`  ⏱ ${((Date.now() - startedAt) / 1000).toFixed(0)}s · ctx=${percent}%`)
    await writeFile(join(RUN_DIR, 'progress.json'), JSON.stringify({ sessionId: SESSION, records }, null, 2))
  }

  await writeFile(join(RUN_DIR, 'report.json'), JSON.stringify({ sessionId: SESSION, failedRounds, total: records.length, records }, null, 2))
  console.info(`\n▶ 上下文旅程完成:${records.length - failedRounds}/${records.length} 轮通过 · ${RUN_DIR}/report.json`)
  if (failedRounds > 0) process.exitCode = 1
}

main().catch((e) => { console.error(e); process.exit(1) })
