#!/usr/bin/env bun
// 工具摩擦扫描马拉松:跑多个真实多步任务,聚合「所有工具」的调用失败(不只目标命中)。
// 目的=系统性揪出「模型用不对、循环报错」的工具 UX bug(如 update_plan 曾单会话失败 97 次)。
// 输出:按工具聚合的失败次数排行 + 各错误样本,供修复队列排序。
import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, ensureBridgeAlive, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUN_DIR = join(HERE, 'runs', `marathon-friction-${Date.now()}`)
const PROJ = join(homedir(), 'VelarLab', 'coverage2-proj')

// 每个任务独立会话(避免跨任务状态污染 fired 统计),覆盖多种真实工具编排。
const Tasks = [
  {
    id: 'F1-multistep-edit',
    workspaceRoot: PROJ,
    message:
      '给 src/greeter.ts 补两个函数:shout(name) 返回大写问候、whisper(name) 返回小写问候。改完读回确认,再跑一下 typecheck 脚本看有没有错。',
  },
  {
    id: 'F2-refactor',
    workspaceRoot: PROJ,
    message:
      '把 src/greeter.ts 里的 greet 函数重命名为 makeGreeting,所有引用一起更新(用重构工具),改完确认动了哪些地方。',
  },
  {
    id: 'F3-search-analyze',
    workspaceRoot: PROJ,
    message:
      '在项目里找出所有导出的函数(用语义查找或搜索),列成一张表:函数名、所在文件、被引用次数。',
  },
  {
    id: 'F4-git-flow',
    workspaceRoot: PROJ,
    message:
      '看下当前 git 状态和最近提交;如果有未提交改动,给我一份 diff 摘要,并建议一条符合项目惯例的提交信息(别真提交)。',
  },
  {
    id: 'F5-goal-mode',
    workspaceRoot: PROJ,
    config: { goalMode: true },
    message:
      '目标模式:给这个项目建目标"补齐单元测试到 3 个用例",拆成步骤,逐步推进并标记完成,最后收尾。不用真写测试,演示目标全流程。',
  },
  {
    id: 'F6-plan-mode',
    workspaceRoot: PROJ,
    config: { promptFeatures: ['plan'] },
    message:
      '计划模式:把"给项目加 README badges + CONTRIBUTING + issue 模板"拆成计划,逐步执行并更新计划状态到全部完成。不用真做,演示计划全流程。',
  },
  {
    id: 'F7-memory-knowledge',
    workspaceRoot: PROJ,
    message:
      '把"这个项目用 2 空格缩进"记进记忆;然后把项目同步进知识库建索引;再搜一下知识库里有没有关于 greeter 的内容。',
  },
  {
    id: 'F8-verify-plan',
    workspaceRoot: PROJ,
    message: '给这个项目跑一遍完整的收尾验证(测试/类型检查),把每一项的结果告诉我。',
  },
  {
    id: 'F9-web',
    message:
      '查一下 TypeScript 5.x 的最新小版本号是多少(web 搜索),再把 https://example.com 的正文抓下来读一遍告诉我大意。',
  },
  {
    id: 'F10-daily-schedule',
    message:
      '帮我建一个每天上午 10 点的"喝水提醒"定时任务;建好后列出所有定时任务确认;再把它改成上午 11 点;最后删掉它。',
  },
]

async function collectFailures(sessionId) {
  const r = await command({ kind: 'get_debug', sessionId, limit: 12, full: true }).catch(() => null)
  const perTool = {}
  const fired = new Set()
  for (const t of r?.data?.turns ?? []) {
    for (const m of t.messages ?? []) {
      if (!Array.isArray(m?.content)) continue
      for (const p of m.content) {
        if (p?.type === 'tool-call') fired.add(p.toolName)
        if (p?.type === 'tool-result') {
          const s = JSON.stringify(p.output ?? '')
          if (/isError|tool_execution_failed|VALIDATION|schema_validation_failed|"error"/.test(s)) {
            const name = p.toolName ?? 'unknown'
            perTool[name] ??= { count: 0, samples: [] }
            perTool[name].count += 1
            if (perTool[name].samples.length < 3) perTool[name].samples.push(s.slice(0, 260))
          }
        }
      }
    }
  }
  return { perTool, fired: [...fired] }
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  const records = []
  const aggregate = {}
  const firedAll = new Set()
  for (const task of Tasks) {
    // 逐 case 桥活性复探(HMR 杀桥自愈),避免中途死桥导致整轮假失败。
    await ensureBridgeAlive()
    const sid = `friction-${task.id}-${Date.now()}`
    const startedAt = Date.now()
    console.info(`\n── ${task.id} ──`)
    const sent = await command({
      kind: 'send_task',
      sessionId: sid,
      message: task.message,
      ...(task.workspaceRoot ? { workspaceRoot: task.workspaceRoot } : {}),
      ...(task.config ? { config: task.config } : {}),
    })
    if (!sent?.ok) {
      console.info(`  ⚠ send 失败: ${JSON.stringify(sent?.error)}`)
      continue
    }
    const wait = await waitIdle(sid, { timeoutMs: 360_000, autoApprove: true })
    const data = await waitForTranscript(sid, (t) => finalText(t ?? {}).trim().length > 0, {
      timeoutMs: 20_000,
    })
    const answer = finalText(data ?? {})
    const { perTool, fired } = await collectFailures(sid)
    fired.forEach((f) => firedAll.add(f))
    let taskFailCount = 0
    for (const [tool, info] of Object.entries(perTool)) {
      taskFailCount += info.count
      aggregate[tool] ??= { count: 0, samples: [] }
      aggregate[tool].count += info.count
      for (const s of info.samples) if (aggregate[tool].samples.length < 4) aggregate[tool].samples.push(s)
    }
    records.push({
      task: task.id,
      sessionId: sid,
      durationMs: Date.now() - startedAt,
      timedOut: !!wait.timedOut,
      firedCount: fired.length,
      failCount: taskFailCount,
      failedTools: Object.keys(perTool),
      answerHead: answer.slice(0, 120),
    })
    console.info(
      `  用时 ${Math.round((Date.now() - startedAt) / 1000)}s · fired ${fired.length} 工具 · 失败 ${taskFailCount}${taskFailCount ? ` (${Object.keys(perTool).join(',')})` : ''}`
    )
    await writeFile(join(RUN_DIR, 'progress.json'), JSON.stringify({ records, aggregate }, null, 2))
  }

  const ranking = Object.entries(aggregate)
    .map(([tool, info]) => ({ tool, count: info.count, samples: info.samples }))
    .sort((a, b) => b.count - a.count)
  await writeFile(
    join(RUN_DIR, 'report.json'),
    JSON.stringify({ ranking, records, firedCount: firedAll.size, fired: [...firedAll] }, null, 2)
  )
  console.info(`\n▶ 摩擦扫描完成 · 覆盖 ${firedAll.size} 工具 · ${RUN_DIR}/report.json`)
  console.info('  失败工具排行:')
  for (const r of ranking) console.info(`    ${r.tool}: ${r.count} 次`)
  if (ranking.length === 0) console.info('    (零调用失败)')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
