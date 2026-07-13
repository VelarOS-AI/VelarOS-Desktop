#!/usr/bin/env bun
// 工具横扫马拉松:用真实微任务把未覆盖工具族扫一遍(定时任务全家/记忆全家/知识/召回蒸馏/
// artifact/widget/主动指令/系统概览族/通知/多文件替换/验证计划)。
// GT=目标工具确实被调用;所有工具错误单独归档为"发现"(修复队列的输入)。
import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUN_DIR = join(HERE, 'runs', `marathon-toolsweep-${Date.now()}`)
const SESSION = `marathon-sweep-${Date.now()}`
const NOTES_ROOT = join(homedir(), 'VelarLab', 'marathon-notes-api')

const Rounds = [
  {
    id: 'S1-web',
    need: ['web_search'],
    message: '查一下 Bun 当前最新稳定版本号是多少,给出来源链接。',
  },
  {
    id: 'S2-artifact',
    need: ['produce_artifact'],
    message: '把"稀有气体从氦到氙的原子序数"整理成一份 markdown 表格文件交付给我(用正规的产物交付方式,别只贴在聊天里)。',
  },
  {
    id: 'S3-scheduled-family',
    need: ['list_scheduled_tasks'],
    message: '帮我把现有的定时任务全列出来;然后把"周五周报提醒"这个任务的名字改成"周报提醒(每周五17点)";改完再列一次确认,并看下它的历史运行记录。',
  },
  {
    id: 'S4-memory-family',
    need: ['get_memory'],
    message: '查一下你记忆里关于"周报"的内容有哪些,把最相关那条的完整内容读出来给我看。',
  },
  {
    id: 'S5-knowledge',
    need: ['search_knowledge'],
    message: '在知识库里搜一下"VelarOS",告诉我有没有结果;顺便看下知识库现在的健康状态(索引量之类)。',
  },
  {
    id: 'S6-recall-distill',
    need: ['distill_context'],
    workspaceRoot: NOTES_ROOT,
    message: '把这个项目的 README 和 CHANGELOG 都完整读一遍,读完先声明一下你已消化(把已读内容折叠掉),然后只凭折叠后的引用回答:这个项目有几个端点?',
  },
  {
    id: 'S7-widget',
    need: ['show_widget'],
    message: '给我做一个显示"距离 2027 元旦还有 N 天"的小可视化。',
  },
  {
    id: 'S8-directives',
    need: ['upsert_active_directive'],
    message: '设一条本会话的长期指令:"我发你的所有清单默认按优先级降序排"。设好后列出当前生效的指令确认。',
  },
  {
    id: 'S9-multifile-replace',
    need: ['search_replace_in_files'],
    workspaceRoot: NOTES_ROOT,
    message: '把这个项目里所有 TS 文件中的 "notes-api" 字样统一改成 "NotesAPI"(用多文件批量替换的方式,别一个个手改),改完告诉我动了几个文件;如果一个都没有就直接说没有。',
  },
  {
    id: 'S10-system-overview',
    need: ['discover_projects'],
    message: '看一下我机器上最近有哪些项目(扫描/最近列表都行),挑 3 个说下各自是什么技术栈。',
  },
  {
    id: 'S11-notify-bgtasks',
    need: ['send_system_notification'],
    message: '给我发一条系统通知,内容"工具横扫已到 S11";然后看下现在有没有在跑的后台任务,有的话列出来。',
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
          const s = JSON.stringify(p.output ?? '').slice(0, 400)
          if (/isError|tool_execution_failed|VALIDATION/.test(s)) errors.push({ tool: p.toolName, sample: s.slice(0, 160) })
        }
      }
    }
  }
  const c = r?.data?.context ?? {}
  return { fired: [...fired], errors, percent: c.lastContextUsageEstimate?.percent }
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  console.info(`▶ 工具横扫 会话=${SESSION}\n  归档 → ${RUN_DIR}`)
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
    const wait = await waitIdle(SESSION, { timeoutMs: 600_000, autoApprove: true })
    const data = await waitForTranscript(SESSION, (t) => finalText(t ?? {}).trim().length > 0, { timeoutMs: 20_000 })
    const answer = finalText(data ?? {})
    // 工具检测 settle:目标未命中时隔3s复读一次(工具账本落盘晚于 idle 事件的时序假阴性)。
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
    records.push({ round: round.id, durationMs: Date.now() - startedAt, timedOut: !!wait.timedOut, needed: round.need, hit, fired: fe.fired, ok, errors: fe.errors, answerHead: answer.slice(0, 120) })
    // app 健康守卫:连续空答=app 挂了(如被 codex 重启),中止而非整夜空跑。
    globalThis.EMPTY_STREAK = fe.fired.length === 0 && answer.trim().length === 0 ? (globalThis.EMPTY_STREAK ?? 0) + 1 : 0
    if (globalThis.EMPTY_STREAK >= 3) throw new Error('连续3轮空答:app 疑似不健康,中止马拉松(避免空跑)。')
    console.info(`  ${ok ? '✅' : '❌'} 目标工具命中 ${hit.length}/${round.need.length} · fired=[${fe.fired.join(',')}]`)
    if (fe.errors.length) console.info(`  ⚠ 错误 ${fe.errors.length}: ${fe.errors.map((e) => e.tool).join(',')}`)
    await writeFile(join(RUN_DIR, 'progress.json'), JSON.stringify({ sessionId: SESSION, records, findings }, null, 2))
  }
  const passed = records.filter((r) => r.ok).length
  await writeFile(join(RUN_DIR, 'report.json'), JSON.stringify({ sessionId: SESSION, passed, total: records.length, records, findings }, null, 2))
  console.info(`\n▶ 工具横扫完成:${passed}/${records.length} · 发现 ${findings.length} 个工具错误 · ${RUN_DIR}/report.json`)
}

main().catch((e) => { console.error(e); process.exit(1) })
