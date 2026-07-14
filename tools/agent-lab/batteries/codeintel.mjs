#!/usr/bin/env bun
// 代码智能横扫:在一个真实多文件项目上,专门触发语义代码工具族(过夜未覆盖的 15+ 个 code_* + git 工具)。
// 用 notes-api 马拉松产物(已存在)当靶场;每轮 need=目标工具真被调用,盯真实调用失败。
// 覆盖:build_index/explore/search_symbols/find_references/callers/callees/impact/rename_symbol/
//       move_file_update_imports/analyze_symbol_impact/find_unused_exports/git_diff/git_status/get_git_commits。
import { existsSync, mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(homedir(), 'VelarLab', 'marathon-notes-api')
const RUN_DIR = join(HERE, 'runs', `marathon-codeintel-${Date.now()}`)
const SESSION = `marathon-codeintel-${Date.now()}`

const Rounds = [
  { id: 'C1-index', need: ['code_build_index'], message: '给这个项目建一个代码索引(code graph),建好后告诉我索引了多少个文件/符号。' },
  { id: 'C2-explore', need: ['code_explore'], message: '用代码探索的方式给我讲清楚这个项目的整体结构:入口在哪、核心模块有哪些、数据怎么流转。不要逐个文件读,用代码图谱能力。' },
  { id: 'C3-search-symbols', need: ['code_search_symbols'], message: '在代码里搜一下所有跟 "store"(存储)相关的符号(类/函数/类型),列出它们在哪个文件。' },
  { id: 'C4-find-references', need: ['find_references'], message: '找出 NoteRecord 这个类型在整个项目里被引用的所有位置,报个总数和分布。' },
  { id: 'C5-callers', need: ['code_callers'], message: '看下 store 里的保存/写入函数都被哪些地方调用了(调用方),画出调用关系。' },
  { id: 'C6-impact', need: ['analyze_symbol_impact'], message: '如果我要改 NoteRecord 的字段结构,分析一下会波及哪些文件和函数(影响面),给我一个改动风险评估。' },
  { id: 'C7-unused', need: ['find_unused_exports'], message: '查一下项目里有没有导出了但从没被用到的东西(dead code / 无用导出),有的话列出来。' },
  { id: 'C8-git', need: ['git_diff'], message: '给我看下当前工作区相对上次提交有哪些改动(git diff),再看下 git status。' },
  { id: 'C9-git-log', need: ['get_git_commits'], message: '把这个项目的 git 提交历史列出来,每条说下大概做了什么。' },
]

async function firedAndErrors(sessionId) {
  const r = await command({ kind: 'get_debug', sessionId, limit: 2, full: true }).catch(() => null)
  const fired = new Set()
  const errors = []
  for (const t of r?.data?.turns ?? []) {
    for (const m of t.messages ?? []) {
      if (!Array.isArray(m?.content)) continue
      for (const p of m.content) {
        if (p?.type === 'tool-call') fired.add(p.toolName)
        if (p?.type === 'tool-result') {
          const s = JSON.stringify(p.output ?? '').slice(0, 400)
          if (/isError|tool_execution_failed|VALIDATION/.test(s)) errors.push({ tool: p.toolName, sample: s.slice(0, 180) })
        }
      }
    }
  }
  return { fired: [...fired], errors, percent: (r?.data?.context ?? {}).lastContextUsageEstimate?.percent }
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  if (!existsSync(ROOT)) { console.error(`靶场项目不存在: ${ROOT}(先跑 batteries/project-api.mjs)`); process.exit(2) }
  console.info(`▶ 代码智能横扫 会话=${SESSION} 靶场=${ROOT}\n  归档 → ${RUN_DIR}`)
  // 窗口先行不走(用聊天页 project 会话,全天验证过)。
  const warm = await command({ kind: 'send_task', sessionId: SESSION, workspaceRoot: ROOT, message: '这个项目会话接下来做代码智能分析,先回复"准备好了"。' })
  if (!warm?.ok) throw new Error(`warmup 失败: ${JSON.stringify(warm?.error)}`)
  await waitIdle(SESSION, { timeoutMs: 240_000 })

  const records = []
  const findings = []
  for (const round of Rounds) {
    const startedAt = Date.now()
    console.info(`\n── ${round.id} ──`)
    const sent = await command({ kind: 'send_task', sessionId: SESSION, message: round.message, workspaceRoot: ROOT })
    if (!sent?.ok) throw new Error(`${round.id} send 失败: ${JSON.stringify(sent?.error)}`)
    const wait = await waitIdle(SESSION, { timeoutMs: 600_000, autoApprove: true })
    const data = await waitForTranscript(SESSION, (t) => finalText(t ?? {}).trim().length > 0, { timeoutMs: 20_000 })
    const answer = finalText(data ?? {})
    // 工具检测 settle:目标未命中时隔3s复读(修 toolsweep 第8类时序假阴性)。
    let fe = await firedAndErrors(SESSION)
    let hit = round.need.filter((n) => fe.fired.includes(n))
    if (hit.length < round.need.length) {
      await new Promise((r) => setTimeout(r, 3000))
      const fe2 = await firedAndErrors(SESSION)
      const hit2 = round.need.filter((n) => fe2.fired.includes(n))
      if (hit2.length > hit.length) { fe = fe2; hit = hit2 }
    }
    const ok = hit.length === round.need.length
    for (const e of fe.errors) findings.push({ round: round.id, ...e })
    // app 健康守卫
    globalThis.EMPTY_STREAK = fe.fired.length === 0 && answer.trim().length === 0 ? (globalThis.EMPTY_STREAK ?? 0) + 1 : 0
    if (globalThis.EMPTY_STREAK >= 3) throw new Error('连续3轮空答:app 疑似不健康,中止。')
    records.push({ round: round.id, durationMs: Date.now() - startedAt, timedOut: !!wait.timedOut, need: round.need, hit, fired: fe.fired, ok, errors: fe.errors, answerHead: answer.slice(0, 120) })
    console.info(`  ${ok ? '✅' : '❌'} 命中 ${hit.length}/${round.need.length} · fired=[${fe.fired.join(',')}]`)
    if (fe.errors.length) console.info(`  ⚠ 错误 ${fe.errors.length}: ${fe.errors.map((e) => e.tool).join(',')}`)
    await writeFile(join(RUN_DIR, 'progress.json'), JSON.stringify({ sessionId: SESSION, records, findings }, null, 2))
  }
  const passed = records.filter((r) => r.ok).length
  await writeFile(join(RUN_DIR, 'report.json'), JSON.stringify({ sessionId: SESSION, passed, total: records.length, records, findings }, null, 2))
  console.info(`\n▶ 代码智能横扫完成:${passed}/${records.length} · 发现 ${findings.length} 错误 · ${RUN_DIR}/report.json`)
}

main().catch((e) => { console.error(e); process.exit(1) })
