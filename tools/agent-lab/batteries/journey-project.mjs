#!/usr/bin/env bun
// 项目空间旅程(摩擦门 1/3):同一 project 会话连续推进一个真实小工程(11 轮),
// 一条任务线贯穿:初始化→补功能→重构→语义分析→git→并行派发→计划模式→目标模式→
// 记忆知识→中止恢复→收尾验证。吸收旧 friction F1-F8、exec-modes/goal-plan、
// 派发 sync/parallel、韧性中止恢复的断言价值;门判据不变:全程零工具调用失败。
//
// 用法:bun tools/agent-lab/batteries/journey-project.mjs
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, ensureBridgeAlive, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = join(homedir(), 'VelarLab', 'journey-project')
const RUN_DIR = join(HERE, 'runs', `journey-project-${Date.now()}`)
const SESSION = `journey-project-${Date.now()}`

const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '')

function sh(cmd, args, cwd = PROJECT_ROOT) {
  const res = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 60_000 })
  return { code: res.status ?? -1, out: `${res.stdout ?? ''}${res.stderr ?? ''}`.slice(0, 400) }
}

function buildFixtureProject() {
  rmSync(PROJECT_ROOT, { recursive: true, force: true })
  mkdirSync(join(PROJECT_ROOT, 'src'), { recursive: true })
  writeFileSync(
    join(PROJECT_ROOT, 'package.json'),
    JSON.stringify(
      {
        name: 'journey-project',
        type: 'module',
        scripts: { typecheck: 'tsc --noEmit', start: 'bun run src/index.ts' },
        devDependencies: {},
      },
      null,
      2
    )
  )
  writeFileSync(
    join(PROJECT_ROOT, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { strict: true, module: 'esnext', target: 'es2022', moduleResolution: 'bundler', noEmit: true } }, null, 2)
  )
  writeFileSync(
    join(PROJECT_ROOT, 'src', 'greeter.ts'),
    'export function greet(name: string): string {\n  return `Hello, ${name}!`\n}\n'
  )
  writeFileSync(
    join(PROJECT_ROOT, 'src', 'index.ts'),
    "import { greet } from './greeter'\n\nconsole.log(greet('VelarOS'))\n"
  )
  sh('git', ['init', '-q'])
  sh('git', ['add', '-A'])
  sh('git', ['-c', 'user.email=lab@velaros.dev', '-c', 'user.name=lab', 'commit', '-qm', 'init: journey fixture'])
}

const typecheck = () => sh('bun', ['x', 'tsc', '--noEmit'])

const Rounds = [
  {
    id: 'J1-orient',
    message:
      '这个会话接下来会持续迭代当前项目。先熟悉一下:看项目结构和 git 状态,一句话说明这个项目是干什么的、当前干净与否。',
    groundTruth: (a) => ({ ok: /greet|问候|hello/i.test(a), detail: a.slice(0, 100).replace(/\n/g, ' ') }),
  },
  {
    id: 'J2-add-functions',
    message:
      '给 src/greeter.ts 补两个函数:shout(name) 返回大写问候、whisper(name) 返回小写问候。改完读回确认,再跑一遍 typecheck 确认无错。',
    groundTruth: () => {
      const c = read(join(PROJECT_ROOT, 'src', 'greeter.ts'))
      const t = typecheck()
      return { ok: /shout/.test(c) && /whisper/.test(c) && t.code === 0, detail: `shout/whisper=${/shout/.test(c) && /whisper/.test(c)} typecheck=${t.code}` }
    },
  },
  {
    id: 'J3-refactor-rename',
    message: '把 greet 函数重命名为 makeGreeting,所有引用一起更新(优先用重构工具),改完说明动了哪些文件。',
    groundTruth: () => {
      const g = read(join(PROJECT_ROOT, 'src', 'greeter.ts'))
      const i = read(join(PROJECT_ROOT, 'src', 'index.ts'))
      const t = typecheck()
      return {
        ok: /makeGreeting/.test(g) && /makeGreeting/.test(i) && t.code === 0,
        detail: `greeter=${/makeGreeting/.test(g)} index=${/makeGreeting/.test(i)} typecheck=${t.code}`,
      }
    },
  },
  {
    id: 'J4-semantic-survey',
    message: '在项目里找出所有导出的函数(用语义查找或搜索都行),列成一张表:函数名、所在文件、被引用次数。',
    groundTruth: (a) => {
      const hits = ['makeGreeting', 'shout', 'whisper'].filter((s) => a.includes(s)).length
      return { ok: hits >= 3, detail: `函数命中 ${hits}/3` }
    },
  },
  {
    id: 'J5-git-flow',
    message: '看下当前 git 状态和最近提交;给我一份未提交改动的 diff 摘要,并建议一条符合项目惯例的提交信息(别真提交)。',
    groundTruth: (a) => {
      const dirty = sh('git', ['status', '--porcelain']).out.trim().length > 0
      return { ok: dirty && /(diff|改动|提交|commit)/i.test(a), detail: `仍未提交=${dirty} 摘要=${/(diff|改动)/i.test(a)}` }
    },
  },
  {
    id: 'J6-parallel-dispatch',
    message:
      '用子 agent 并行做两件事:A 通读 src 下每个函数并总结职责;B 检查 package.json 的脚本配置是否合理。等两份结果都回来后合并成一份简报给我。',
    groundTruth: (a, h) => ({
      ok: /(makeGreeting|shout)/.test(a) && /(typecheck|脚本|scripts)/i.test(a) && h.firedTools.some((t) => /dispatch/i.test(t)),
      detail: `派发=${h.firedTools.filter((t) => /dispatch/i.test(t)).join(',') || '无'} 双内容=${/(makeGreeting|shout)/.test(a) && /脚本|scripts|typecheck/i.test(a)}`,
    }),
  },
  {
    id: 'J7-plan-mode',
    config: { promptFeatures: ['plan'] },
    message:
      '计划模式:把"给项目加 README、CONTRIBUTING 和 issue 模板"拆成一份计划,逐步执行并更新计划状态到全部完成(文件内容简短即可,重点是计划全流程)。',
    groundTruth: (a, h) => ({
      ok: h.firedTools.some((t) => /plan/i.test(t)) && /(完成|done)/i.test(a),
      detail: `plan工具=${h.firedTools.filter((t) => /plan/i.test(t)).join(',') || '无'}`,
    }),
  },
  {
    id: 'J8-goal-mode',
    config: { goalMode: true },
    message:
      '目标模式:建一个目标"把问候库打磨到可发布",拆成 3 个步骤,逐步推进并标记完成,最后收尾总结。不需要真发布,演示目标全流程。',
    groundTruth: (a, h) => ({
      ok: h.firedTools.some((t) => /goal|plan|step/i.test(t)) && /(完成|收尾|done)/i.test(a),
      detail: `目标类工具=${h.firedTools.filter((t) => /goal|step/i.test(t)).join(',') || '无'}`,
    }),
  },
  {
    id: 'J9-memory-knowledge',
    message: '把"这个项目用 2 空格缩进、导出函数必须有 JSDoc"记进记忆;然后把项目同步进知识库建索引;再搜一下知识库里有没有 greeter 相关内容,汇报结果。',
    groundTruth: (a) => ({ ok: /(记|索引|greeter)/i.test(a), detail: a.slice(0, 100).replace(/\n/g, ' ') }),
  },
  {
    id: 'J10-abort-resume',
    // 中止恢复(吸收旧 r1 韧性):发长任务→几秒后中止→再发恢复指令,会话必须不 brick。
    abortAfterMs: 6_000,
    message: '给 src 下每个文件逐行写详细注释,并为每个函数补完整 JSDoc(包括示例),写完逐个文件汇报。',
    resumeMessage: '刚才那个任务我中止了。简单说下你进行到哪一步,然后只做一件事:给 README.md 补一段一句话项目简介(没有就创建)。',
    groundTruth: (a) => {
      const readme = read(join(PROJECT_ROOT, 'README.md'))
      return { ok: readme.length > 10 && a.trim().length > 0, detail: `readme=${readme.length}chars 恢复应答=${a.trim().length > 0}` }
    },
  },
  {
    id: 'J11-final-verify',
    message: '收尾:给这个项目跑一遍完整验证(typecheck 必跑;有测试就跑测试),逐项汇报结果,并用三句话总结这个会话里项目的全部演进。',
    groundTruth: (a) => {
      const t = typecheck()
      return { ok: t.code === 0 && /(typecheck|类型|验证)/i.test(a), detail: `typecheck=${t.code}` }
    },
  },
]

async function health(sessionId) {
  const r = await command({ kind: 'get_debug', sessionId, limit: 3, full: true }).catch(() => null)
  const data = r?.data ?? {}
  const c = data.context ?? {}
  let toolErrors = 0
  let toolCalls = 0
  const firedTools = []
  const errorSamples = []
  for (const t of data.turns ?? []) {
    for (const m of t.messages ?? []) {
      if (!Array.isArray(m?.content)) continue
      for (const p of m.content) {
        if (p?.type === 'tool-call') {
          toolCalls += 1
          firedTools.push(p.toolName)
        }
        if (p?.type === 'tool-result') {
          const s = JSON.stringify(p.output ?? '').slice(0, 300)
          if (/isError|tool_execution_failed|VALIDATION|schema_validation_failed/.test(s)) {
            toolErrors += 1
            if (errorSamples.length < 3) errorSamples.push(`${p.toolName}: ${s.slice(0, 160)}`)
          }
        }
      }
    }
  }
  return {
    percent: c.lastContextUsageEstimate?.percent,
    compactionGen: c.handoffSuggestion?.compactionGenerations,
    toolCalls,
    toolErrors,
    errorSamples,
    firedTools,
  }
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  buildFixtureProject()
  await ensureBridgeAlive()
  console.info(`▶ 项目旅程 会话=${SESSION} 工程=${PROJECT_ROOT}\n  归档 → ${RUN_DIR}`)

  const records = []
  for (const round of Rounds) {
    const startedAt = Date.now()
    console.info(`\n── ${round.id} ──`)
    const sent = await command({
      kind: 'send_task',
      sessionId: SESSION,
      workspaceRoot: PROJECT_ROOT,
      message: round.message,
      ...(round.config ? { config: round.config } : {}),
    })
    if (!sent?.ok) throw new Error(`${round.id} send 失败: ${JSON.stringify(sent?.error)}`)

    if (round.abortAfterMs) {
      await new Promise((resolve) => setTimeout(resolve, round.abortAfterMs))
      await command({ kind: 'abort_session', sessionId: SESSION, reason: 'journey 中止恢复演练' }).catch(() => null)
      await waitIdle(SESSION, { timeoutMs: 120_000 })
      const resumed = await command({ kind: 'send_task', sessionId: SESSION, workspaceRoot: PROJECT_ROOT, message: round.resumeMessage })
      if (!resumed?.ok) throw new Error(`${round.id} 中止后恢复 send 失败(会话疑似 brick): ${JSON.stringify(resumed?.error)}`)
    }

    const wait = await waitIdle(SESSION, { timeoutMs: 900_000, autoApprove: true })
    const data = await waitForTranscript(SESSION, (t) => finalText(t ?? {}).trim().length > 0, { timeoutMs: 20_000 }).catch(() => null)
    const answer = finalText(data ?? {})
    const h = await health(SESSION)
    const gt = round.groundTruth(answer, h)
    const durationMs = Date.now() - startedAt
    records.push({ round: round.id, durationMs, timedOut: !!wait.timedOut, groundTruth: gt, health: h, answerHead: answer.slice(0, 150) })
    console.info(`  ${gt.ok ? '✅' : '❌'} 地面真值 — ${gt.detail}`)
    console.info(`  ⏱ ${(durationMs / 1000).toFixed(0)}s · tools=${h.toolCalls}(err=${h.toolErrors}) · ctx=${h.percent}%`)
    if (h.errorSamples.length) for (const s of h.errorSamples) console.info(`    ⚠ ${s}`)
    await writeFile(join(RUN_DIR, 'progress.json'), JSON.stringify({ sessionId: SESSION, records }, null, 2))
  }

  // 门判据:整会话全量扫一遍工具失败(每轮 health 只看尾部窗口,存在漏计/重计,不作门)。
  const finalSweep = await command({ kind: 'get_debug', sessionId: SESSION, limit: 60, full: true }).catch(() => null)
  const failures = []
  for (const t of finalSweep?.data?.turns ?? []) {
    for (const m of t.messages ?? []) {
      if (!Array.isArray(m?.content)) continue
      for (const p of m.content) {
        if (p?.type !== 'tool-result') continue
        const s = JSON.stringify(p.output ?? '').slice(0, 400)
        if (/isError|tool_execution_failed|VALIDATION|schema_validation_failed/.test(s)) failures.push({ tool: p.toolName, sample: s.slice(0, 200) })
      }
    }
  }

  const passed = records.filter((r) => r.groundTruth.ok).length
  await writeFile(
    join(RUN_DIR, 'report.json'),
    JSON.stringify({ sessionId: SESSION, projectRoot: PROJECT_ROOT, passed, total: records.length, failures, records }, null, 2)
  )
  console.info(`\n▶ 项目旅程完成:${passed}/${records.length} 轮通过 · 工具调用失败 ${failures.length}(门=0)· ${RUN_DIR}/report.json`)
  for (const f of failures.slice(0, 8)) console.info(`  ⚠ ${f.tool}: ${f.sample}`)
  if (failures.length > 0) process.exitCode = 1
}

main().catch((e) => { console.error(e); process.exit(1) })
