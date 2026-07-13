#!/usr/bin/env bun
// 覆盖马拉松四期:确定性打剩余未触达族——plan 模式(get_plan/update_plan)、
// 系统族(diagnose_dev_runtime/refresh_shell_environment/get_session_edit_log/
// summarize_current_dev_environment)、directive 归档(archive_active_directive)。
// 说明:timed 族只剩 tool_reflect(ToolExecutor 控制包装,不能当普通工具跑),不测;
//       bg-job cancel/terminate 需先起 job,另做。
import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUN_DIR = join(HERE, 'runs', `marathon-coverage4-${Date.now()}`)
const SESSION = `marathon-cov4-${Date.now()}`
const PROJ = join(homedir(), 'VelarLab', 'coverage2-proj')

const Rounds = [
  {
    id: 'PL1-plan',
    need: ['update_plan', 'get_plan'],
    config: { promptFeatures: ['plan'] },
    workspaceRoot: PROJ,
    message:
      '这是个需要分步的活:给这个项目加 CI(建 workflow 文件+加 lint 脚本+加 test 脚本+写文档)。先用计划工具把它拆成有序步骤维护起来,再逐条推进;每完成一步更新计划状态。',
  },
  {
    id: 'PL2-plan-get',
    need: ['get_plan', 'update_plan'],
    config: { promptFeatures: ['plan'] },
    workspaceRoot: PROJ,
    message: '看一下当前计划进展到哪了,把还没做的步骤列给我。',
  },
  {
    id: 'SYS1-diagnose',
    need: ['diagnose_dev_runtime'],
    workspaceRoot: PROJ,
    message: '诊断一下当前开发运行时环境有没有问题(用开发运行时诊断工具),把结果告诉我。',
  },
  {
    id: 'SYS2-refresh-shell',
    need: ['refresh_shell_environment'],
    message: '刷新一下 shell 环境变量/PATH(重新加载 shell 环境),完成后确认。',
  },
  {
    id: 'SYS3-summarize-dev',
    need: ['summarize_current_dev_environment'],
    workspaceRoot: PROJ,
    message: '概括一下当前开发环境的整体情况(用开发环境概览工具):语言、工具链、运行时都有啥。',
  },
  {
    id: 'SYS4-edit-log',
    need: ['get_session_edit_log'],
    workspaceRoot: PROJ,
    message:
      '先给 src/app.ts 末尾加一行注释 "// cov4 edit"(用 ws_edit),然后查一下本会话到目前为止的文件编辑记录(session edit log)。',
  },
  {
    id: 'DIR1-archive',
    need: ['archive_active_directive'],
    message:
      '先设一条长期指令"回答一律用简体中文"(upsert),然后把这条指令归档删除掉(archive),归档后列一下确认没了。',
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
      ...(round.workspaceRoot ? { workspaceRoot: round.workspaceRoot } : {}),
      ...(round.config ? { config: round.config } : {}),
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
  console.info(`\n▶ 覆盖四期完成:${passed}/${records.length} · 调用失败发现 ${findings.length} · ${RUN_DIR}/report.json`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
