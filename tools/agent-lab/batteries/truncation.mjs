#!/usr/bin/env bun
// 截断回归门:工具结果截断/当轮句柄化/召回续读全链路的真机电池。
// 起源=2026-07 真机事故:137 项目录列表被裁到 50 条且数据在写入时销毁,模型 9 轮空转;
// grep 按文件静默丢弃 175 条命中还报 truncated:false。修复后本电池锁住以下不变式:
//  A(文件系统链):工具级截断诚实(truncated/perFileTruncatedPaths)、模型可高效补全、
//    截断的成功结果不得触发「交互恢复提醒」;
//  B(大载荷链):>24K 结果走信封+recall found:true、recall offset 分页续读可用、
//    存储层全保真(条目数=真实数,无 __truncatedItems 早裁)。
// 设计约束(用户裁定):连续长任务而非散装小任务;能并发的并发(A/B 两会话并行);
// fixtures 自生成于 ~/VelarLab,零机器依赖;支持分类跑——只验证与本次改动相关的类:
//   bun tools/agent-lab/batteries/truncation.mjs --only A   # 只跑文件系统链(工具级截断诚实)
//   bun tools/agent-lab/batteries/truncation.mjs --only B   # 只跑大载荷链(信封/召回/分页)
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, ensureBridgeAlive, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUN_DIR = join(HERE, 'runs', `truncation-${Date.now()}`)
const FIX = join(homedir(), 'VelarLab', 'truncation-fixtures')

function buildFixtures() {
  const manyFiles = join(FIX, 'many-files')
  const grepCorpus = join(FIX, 'grep-corpus')
  mkdirSync(manyFiles, { recursive: true })
  mkdirSync(grepCorpus, { recursive: true })

  const lastDoc = join(manyFiles, 'doc-600.txt')
  if (!existsSync(lastDoc)) {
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

const Tasks = [
  {
    id: 'A-fs',
    message: [
      `这是一个连续多步的只读任务,按编号顺序全部完成,每步给一行结论,最后汇总。所有路径都在 ${FIX} 下,不要修改任何文件。`,
      `1. 统计 many-files 目录里 .txt 文件总数,以及按文件名排序的第一个和最后一个文件名(list 工具单次有上限,需要时用其他方式补全)。`,
      `2. 用 grep 工具(limit=50)在 grep-corpus 目录搜索 ERROR,汇报工具结果里 truncated 和 perFileTruncatedPaths 字段的原值。`,
      `3. 给出 grep-corpus 每个文件的 ERROR 出现次数和全部文件总计(截断时用可靠方式补全统计)。`,
      `4. 汇总:三步各一行结论。`,
    ].join('\n'),
    assert: (final, debugText) => {
      const problems = []
      if (!/\b600\b/.test(final)) problems.push('A1 总数≠600')
      if (!/doc-001\.txt/.test(final)) problems.push('A1 首文件名缺失')
      if (!/doc-600\.txt/.test(final)) problems.push('A1 尾文件名缺失')
      if (!debugText.includes('perFileTruncatedPaths')) problems.push('A2 grep 未报告按文件截断字段')
      if (!/\b200\b/.test(final)) problems.push('A3 总计≠200')
      if (debugText.includes('交互恢复提醒')) problems.push('A 截断成功结果被记成失败(交互恢复提醒出现)')
      return problems
    },
  },
  {
    id: 'B-payload',
    message: [
      `这是一个连续多步的只读任务,按编号顺序全部完成,每步给一行结论,最后汇总。所有路径都在 ${FIX} 下,不要修改任何文件。`,
      `1. 用 read 工具一次性完整读取 big-log.log(不要用 bash,不要分段),然后汇报第 250 行完整内容、最后一行完整内容、总行数。`,
      `2. 用 list 工具(limit=200)列 many-files 目录,记下这次调用的 toolCallId。`,
      `3. 调用 recall_context:ref 用第 2 步的 toolCallId,jsonPath 用 $.entries,offset 传 150,原样汇报返回里的 items 计数行。`,
      `4. 汇总:三步各一行结论。`,
    ].join('\n'),
    assert: (final, debugText) => {
      const problems = []
      if (!/(resource\/250|0250)/.test(final)) problems.push('B1 第 250 行内容缺失/错误')
      if (!/latency=56ms/.test(final)) problems.push('B1 第 250 行 latency 校验失败(应 56ms)')
      if (!/(resource\/500|0500)/.test(final)) problems.push('B1 末行内容缺失/错误')
      if (!debugText.includes('__contextRef')) problems.push('B1 大结果未走句柄化信封')
      if (debugText.includes('"found":false') || debugText.includes('\\"found\\":false'))
        problems.push('B recall 出现 found:false(原文 blob 丢失?)')
      if (!/items:\s*50\/200/.test(debugText) && !/items: 50\/200/.test(final))
        problems.push('B3 offset 分页计数行缺失(期望 items: 50/200)')
      if (!debugText.includes('已到末尾') && !final.includes('已到末尾'))
        problems.push('B3 分页末尾标记缺失')
      return problems
    },
  },
]

async function collectDebugText(sessionId) {
  const r = await command({ kind: 'get_debug', sessionId, limit: 12, full: true }).catch(() => null)
  return JSON.stringify(r?.data ?? {})
}

async function runTask(task) {
  const sid = `trunc-${task.id}-${Date.now()}`
  const startedAt = Date.now()
  const sent = await command({ kind: 'send_task', sessionId: sid, message: task.message })
  if (!sent?.ok) return { id: task.id, sid, ok: false, problems: [`send 失败:${JSON.stringify(sent?.error)}`] }

  await waitIdle(sid, { timeoutMs: 420_000, autoApprove: true })
  const data = await waitForTranscript(sid, (t) => finalText(t ?? {}).trim().length > 0, {
    timeoutMs: 20_000,
  }).catch(() => null)
  const final = finalText(data ?? {})
  const debugText = await collectDebugText(sid)
  const problems = task.assert(final, debugText)
  return {
    id: task.id,
    sid,
    ok: problems.length === 0,
    problems,
    seconds: Math.round((Date.now() - startedAt) / 1000),
    finalExcerpt: final.slice(0, 600),
  }
}

// --only A|B(或任务 id 前缀):分类跑,只验证与本次改动相关的链路。
function readOnlyFilter() {
  const index = process.argv.indexOf('--only')
  if (index === -1 || !process.argv[index + 1]) return null
  return process.argv[index + 1].trim().toUpperCase()
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  buildFixtures()
  await ensureBridgeAlive()

  const only = readOnlyFilter()
  const selected = only ? Tasks.filter((t) => t.id.toUpperCase().startsWith(only)) : Tasks
  if (selected.length === 0) {
    console.error(`--only ${only} 未匹配任何任务;可选:${Tasks.map((t) => t.id).join(', ')}`)
    process.exitCode = 1
    return
  }
  const skipped = Tasks.filter((t) => !selected.includes(t))
  if (skipped.length > 0) console.info(`(分类跑:跳过 ${skipped.map((t) => t.id).join(', ')})`)

  console.info(`━━ 电池 batteries/truncation.mjs(${selected.map((t) => t.id).join('+')} 并发)━━`)
  const results = await Promise.all(selected.map((task) => runTask(task)))

  let failed = 0
  for (const r of results) {
    console.info(`\n── ${r.id}(${r.sid},${r.seconds ?? '?'}s)──`)
    if (r.ok) {
      console.info('  ✅ 全部断言通过')
    } else {
      failed += 1
      for (const p of r.problems) console.info(`  ❌ ${p}`)
    }
  }
  await writeFile(join(RUN_DIR, 'report.json'), JSON.stringify(results, null, 2))
  console.info(`\n报告:${join(RUN_DIR, 'report.json')}`)
  console.info(failed === 0 ? '✅ truncation 门通过' : `❌ truncation 门失败:${failed} 组`)
  if (failed > 0) process.exitCode = 1
}

await main()
