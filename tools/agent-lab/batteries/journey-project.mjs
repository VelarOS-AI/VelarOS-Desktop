#!/usr/bin/env bun
// 项目空间旅程(摩擦门 1/3):同一 project 会话连续推进一个真实小工程(13 轮),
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

import { assistantTranscriptMarker, diffDebugToolSnapshots, finalText, latestDebugToolSnapshot } from '../analyze.mjs'
import { command, ensureBridgeAlive, getAssistantTranscriptMarker, waitForTranscript, waitIdle } from '../client.mjs'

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
    id: 'J6b-workflow-vote',
    segment: 'workflow-stability',
    message:
      '必须调用一次 run_agent_workflow 做独立对抗验证，不要手工模拟投票：并行派 3 个 readonly review 子 Agent，分别检查当前项目的 TypeScript 问候库是否满足“所有导出函数都显式返回 string，且 typecheck 能通过”。每个 reviewer 用同一个 JSON Schema 返回 {verdict:"approve"|"reject", evidence:string}；随后由 Workflow 的 majority_vote 按 structured_output.verdict 计票，quorum=3。把代码侧最终 decision、票数和各 reviewer 证据简要汇报给我。',
    groundTruth: (answer, health) => {
      const audit = health.workflowAudit
      const modelIssues = workflowModelIssues(answer, health)
      const ok =
        health.firedTools.includes('run_agent_workflow') &&
        audit?.runStatus === 'completed' &&
        audit?.agentCount === 3 &&
        audit?.parallelStatus === 'completed' &&
        audit?.parallelOutputCount === 3 &&
        audit?.completedAgents === 3 &&
        audit?.structuredOutputs === 3 &&
        audit?.decisionStatus === 'decided' &&
        audit?.winner === 'approve' &&
        audit?.totalVotes === 3 &&
        audit?.quorum === 3 &&
        audit?.groupCount === 1
      return {
        ok,
        detail: workflowAuditDetail(audit),
        ...(modelIssues.length ? { modelIssues } : {}),
      }
    },
  },
  {
    id: 'J6c-workflow-resilience',
    segment: 'workflow-stability',
    message:
      '在当前项目执行一次新的降级稳定性验证。无论前文是否已有结果，都必须新调用一次 run_agent_workflow 并生成新的 workflow_run_id，不要复用旧结论、手工派发或模拟：Workflow name 使用 agent-lab-resilience-v1，并行派 3 个 readonly review 子 Agent，各自检查“所有导出函数都显式返回 string，且 typecheck 能通过”，强制同一个 JSON Schema {verdict:"approve"|"reject", evidence:string}。设置 failure_policy="collect"，随后 majority_vote 按 structured_output.verdict 计票，但 quorum=2，用来验证单个 reviewer 遇到 provider 瞬态失败时其余两票仍能由代码侧确定性收敛。汇报新的 workflow_run_id、原始状态、有效票数、失败 reviewer（若有）和最终 decision。',
    groundTruth: (answer, health) => {
      const audit = health.workflowAudit
      const modelIssues = workflowModelIssues(answer, health)
      const failedAgentsAreAccountedFor =
        audit?.failedAgents === 0 || (audit?.failedAgents === 1 && audit?.modelIssueOnly === true)
      const runStatusesAreConsistent =
        audit?.failedAgents === 0
          ? audit?.runStatus === 'completed' && audit?.parallelStatus === 'completed'
          : audit?.runStatus === 'partial' && audit?.parallelStatus === 'partial'
      const ok =
        health.firedTools.includes('run_agent_workflow') &&
        audit?.agentCount === 3 &&
        audit?.parallelOutputCount === 3 &&
        (audit?.completedAgents ?? 0) >= 2 &&
        audit?.structuredOutputs === audit?.completedAgents &&
        failedAgentsAreAccountedFor &&
        runStatusesAreConsistent &&
        audit?.decisionStatus === 'decided' &&
        audit?.winner === 'approve' &&
        (audit?.totalVotes ?? 0) >= 2 &&
        audit?.quorum === 2 &&
        audit?.groupCount === 1
      return {
        ok,
        detail: workflowAuditDetail(audit),
        ...(modelIssues.length ? { modelIssues } : {}),
      }
    },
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

async function healthSnapshot(sessionId) {
  const r = await command({ kind: 'get_debug', sessionId, limit: 1, full: true }).catch(() => null)
  const data = r?.data ?? {}
  const context = data.context ?? {}
  return {
    ...latestDebugToolSnapshot(data),
    workflowAudits: extractWorkflowAudits(data),
    percent: context.lastContextUsageEstimate?.percent,
    compactionGen: context.handoffSuggestion?.compactionGenerations,
  }
}

async function health(sessionId, before) {
  const snapshot = await healthSnapshot(sessionId)
  const delta = diffDebugToolSnapshots(before, snapshot)
  const previousRunIds = new Set((before?.workflowAudits ?? []).map((audit) => audit.workflowRunId))
  const workflowAudit = snapshot.workflowAudits.filter((audit) => !previousRunIds.has(audit.workflowRunId)).at(-1) ?? null
  return {
    percent: snapshot.percent,
    compactionGen: snapshot.compactionGen,
    toolCalls: delta.firedTools.length,
    toolErrors: delta.failures.length,
    errorSamples: delta.failures.map((failure) => `${failure.tool}: ${failure.sample.slice(0, 160)}`),
    failures: delta.failures,
    firedTools: delta.firedTools,
    workflowAudit,
  }
}

const ExternalModelIssuePattern =
  /\bForbidden\b|UND_ERR_SOCKET|other side closed|provider (?:connection|request)|Bad Gateway|ECONNRESET|fetch failed|连接中断/i

function extractWorkflowAudits(debugData) {
  const latest = (debugData?.turns ?? []).at(-1)
  const results = []
  for (const message of latest?.messages ?? []) {
    for (const part of Array.isArray(message?.content) ? message.content : []) {
      if (part?.type === 'tool-result' && part.toolName === 'run_agent_workflow') results.push(part.output)
    }
  }
  return results.map(parseWorkflowAudit).filter(Boolean)
}

function parseWorkflowAudit(output) {
  const serialized = typeof output?.value === 'string' ? output.value : typeof output === 'string' ? output : null
  if (!serialized) return null
  try {
    const parsed = JSON.parse(serialized)
    const parallel = parsed?.steps?.find((step) => step.operation === 'parallel')
    const agents = Array.isArray(parallel?.output) ? parallel.output : []
    const completedAgents = agents.filter((agent) => agent?.status === 'completed')
    const failedAgents = agents.filter((agent) => agent?.status !== 'completed')
    const failedSummaries = failedAgents.map((agent) => `${agent?.id ?? agent?.call_id ?? 'unknown'}: ${agent?.summary ?? agent?.error ?? agent?.status ?? 'unknown failure'}`)
    const decision = parsed?.steps?.find((step) => step.operation === 'majority_vote')?.output
    const groups = Array.isArray(decision?.groups) ? decision.groups : []
    const group = groups[0]
    const modelIssues = failedSummaries.filter((summary) => ExternalModelIssuePattern.test(summary))
    return {
      workflowRunId: parsed?.workflow_run_id ?? `unidentified:${serialized.length}:${serialized.slice(0, 80)}`,
      runStatus: parsed?.status,
      agentCount: parsed?.agent_count,
      parallelStatus: parallel?.status,
      parallelOutputCount: agents.length,
      completedAgents: completedAgents.length,
      failedAgents: failedAgents.length,
      structuredOutputs: completedAgents.filter((agent) => agent?.structured_output && typeof agent.structured_output === 'object').length,
      verdicts: completedAgents.map((agent) => agent?.structured_output?.verdict).filter(Boolean),
      failedSummaries,
      modelIssues,
      modelIssueOnly: failedAgents.length > 0 && modelIssues.length === failedAgents.length,
      decisionStatus: decision?.status,
      winner: group?.winner,
      totalVotes: group?.total_votes ?? 0,
      quorum: group?.quorum,
      groupCount: groups.length,
    }
  } catch {
    return null
  }
}

function workflowModelIssues(answer, health) {
  const issues = [...(health.workflowAudit?.modelIssues ?? [])]
  if (!health.firedTools.includes('run_agent_workflow') && ExternalModelIssuePattern.test(answer)) {
    issues.push(`main-agent: ${answer.trim().slice(0, 240)}`)
  }
  return [...new Set(issues)]
}

function workflowAuditDetail(audit) {
  if (!audit) return 'workflow 原始结果缺失或无法解析'
  const failures = audit.failedSummaries.length ? ` failures=${audit.failedSummaries.join(' | ')}` : ''
  return `run=${audit.runStatus ?? 'missing'} agents=${audit.completedAgents}/${audit.agentCount ?? 0} schema=${audit.structuredOutputs} decision=${audit.decisionStatus ?? 'missing'} winner=${audit.winner ?? 'missing'} votes=${audit.totalVotes}/${audit.quorum ?? '?'} groups=${audit.groupCount}${failures}`
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  buildFixtureProject()
  await ensureBridgeAlive()
  console.info(`▶ 项目旅程 会话=${SESSION} 工程=${PROJECT_ROOT}\n  归档 → ${RUN_DIR}`)

  const onlyIndex = process.argv.indexOf('--only')
  const onlyRoundId = onlyIndex >= 0 ? process.argv[onlyIndex + 1] : null
  const segmentIndex = process.argv.indexOf('--segment')
  const segmentId = segmentIndex >= 0 ? process.argv[segmentIndex + 1] : null
  if (onlyRoundId && segmentId) throw new Error('--only 与 --segment 不能同时使用')
  const selectedRounds = onlyRoundId
    ? Rounds.filter((round) => round.id === onlyRoundId)
    : segmentId
      ? Rounds.filter((round) => round.segment === segmentId)
      : Rounds
  if (selectedRounds.length === 0) {
    if (segmentId) throw new Error(`未知 segment：${segmentId}。可用：${[...new Set(Rounds.map((round) => round.segment).filter(Boolean))].join(', ')}`)
    throw new Error(`未知 round id：${onlyRoundId}。可用：${Rounds.map((round) => round.id).join(', ')}`)
  }

  const records = []
  for (const round of selectedRounds) {
    const startedAt = Date.now()
    console.info(`\n── ${round.id} ──`)
    let transcriptMarker = await getAssistantTranscriptMarker(SESSION)
    const beforeHealth = await healthSnapshot(SESSION)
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
      transcriptMarker = await getAssistantTranscriptMarker(SESSION)
      const resumed = await command({ kind: 'send_task', sessionId: SESSION, workspaceRoot: PROJECT_ROOT, message: round.resumeMessage })
      if (!resumed?.ok) throw new Error(`${round.id} 中止后恢复 send 失败(会话疑似 brick): ${JSON.stringify(resumed?.error)}`)
    }

    const wait = await waitIdle(SESSION, { timeoutMs: 900_000, autoApprove: true, afterAssistantMarker: transcriptMarker })
    const data = await waitForTranscript(
      SESSION,
      (t) => assistantTranscriptMarker(t) !== transcriptMarker && finalText(t ?? {}).trim().length > 0,
      { timeoutMs: 20_000 }
    ).catch(() => null)
    const answer = finalText(data ?? {})
    const h = await health(SESSION, beforeHealth)
    const gt = round.groundTruth(answer, h)
    const durationMs = Date.now() - startedAt
    records.push({ round: round.id, durationMs, timedOut: !!wait.timedOut, groundTruth: gt, health: h, answerHead: answer.slice(0, 150) })
    console.info(`  ${gt.ok ? '✅' : '❌'} 地面真值 — ${gt.detail}`)
    console.info(`  ⏱ ${(durationMs / 1000).toFixed(0)}s · tools=${h.toolCalls}(err=${h.toolErrors}) · ctx=${h.percent}%`)
    if (h.errorSamples.length) for (const s of h.errorSamples) console.info(`    ⚠ ${s}`)
    await writeFile(join(RUN_DIR, 'progress.json'), JSON.stringify({ sessionId: SESSION, records }, null, 2))
  }

  // 每轮都从前后两张累积快照取增量，既不重复计数，也不会因 debug limit / compaction 漏掉早期失败。
  const failures = records.flatMap((record) => record.health.failures ?? [])
  const modelIssues = records.flatMap((record) =>
    (record.groundTruth.modelIssues ?? []).map((issue) => ({ round: record.round, issue, ignoredBecause: '外部模型/provider 瞬态；不计作产品通过，保留记录后只重跑该定向轮次' }))
  )

  const passed = records.filter((r) => r.groundTruth.ok).length
  await writeFile(
    join(RUN_DIR, 'report.json'),
    JSON.stringify({ sessionId: SESSION, projectRoot: PROJECT_ROOT, passed, total: records.length, failures, modelIssues, records }, null, 2)
  )
  console.info(`\n▶ 项目旅程完成:${passed}/${records.length} 轮通过 · 工具调用失败 ${failures.length}(门=0) · 模型/provider 记录 ${modelIssues.length} · ${RUN_DIR}/report.json`)
  for (const f of failures.slice(0, 8)) console.info(`  ⚠ ${f.tool}: ${f.sample}`)
  for (const issue of modelIssues.slice(0, 8)) console.info(`  ⚠ [${issue.round}] ${issue.issue} — ${issue.ignoredBecause}`)
  if (failures.length > 0 || passed !== records.length) process.exitCode = 1
}

main().catch((e) => { console.error(e); process.exit(1) })
