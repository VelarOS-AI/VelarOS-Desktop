// agent-lab 核心：场景运行器 + 全量归档 + 断言执行。
//
// 设计要点（用户硬要求）：**持久化**。每个场景一跑就把内部 agent 的全部可观测数据落盘到
// runs/<runId>/<scenarioId>/——transcript、debug(full 全量上下文)、events、runtime 时间线、
// 断言结果。上下文丢失也能从磁盘完整复原「后面发生了什么」，报告只读磁盘不依赖内存。
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { contextMetrics, probeCallsBeforeFirstAction, toolsUsed } from './analyze.mjs'
import { command, events, waitIdle } from './client.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function writeJson(dir, name, value) {
  await writeFile(join(dir, name), JSON.stringify(value, null, 2))
}

/**
 * 发起场景的首条任务。space=workbench 走窗口先行 start；其余走 send_task（可带 browserSiteUrl）。
 * 返回 { sessionId, projectRoot }。
 */
async function launchScenario(scenario, resolved) {
  if (scenario.space === 'workbench' || scenario.space === 'project') {
    const projectRoot = resolved.projectRoot
    if (!projectRoot) throw new Error(`场景 ${scenario.id} 是 project/workbench 但 setup 未返回 projectRoot`)
    const res = await command({
      kind: 'start_workbench_session',
      projectRoot,
      message: scenario.task,
      config: scenario.config,
    })
    if (!res?.ok) throw new Error(`start_workbench_session 失败：${JSON.stringify(res?.error)}`)
    return { sessionId: res.data.sessionId, projectRoot }
  }

  const sessionId = resolved.sessionId ?? `agentlab-${scenario.id}-${Date.now()}`
  const res = await command({
    kind: 'send_task',
    sessionId,
    message: scenario.task,
    browserSiteUrl: scenario.browserSiteUrl,
    workspaceRoot: resolved.projectRoot,
    config: scenario.config,
  })
  if (!res?.ok) throw new Error(`send_task 失败：${JSON.stringify(res?.error)}`)
  return { sessionId: res.data.resolvedSessionId ?? sessionId, projectRoot: resolved.projectRoot }
}

/** 全量归档一个会话当前状态到 outDir。 */
async function captureArtifacts(sessionId, outDir) {
  const [transcript, debug, eventLog] = await Promise.all([
    command({ kind: 'get_transcript', sessionId, limit: 200 }).catch((e) => ({ error: String(e) })),
    command({ kind: 'get_debug', sessionId, full: true }).catch((e) => ({ error: String(e) })),
    events({ sessionId, limit: 500 }).catch((e) => ({ error: String(e) })),
  ])
  await writeJson(outDir, 'transcript.json', transcript?.data ?? transcript)
  await writeJson(outDir, 'debug-full.json', debug?.data ?? debug)
  await writeJson(outDir, 'events.json', eventLog)
  return { transcript: transcript?.data ?? transcript, debug: debug?.data ?? debug, events: eventLog }
}

/**
 * 跑一个场景：setup → launch → 多步(可选) → 等空闲 → 归档 → 断言。
 * 全程把每一步落盘。返回结构化结果（也已写入 result.json）。
 */
export async function runScenario(scenario, runDir) {
  const scenarioDir = join(runDir, scenario.id)
  await mkdir(scenarioDir, { recursive: true })
  const startedAt = Date.now()
  const record = { id: scenario.id, space: scenario.space, startedAt, steps: [], status: 'running' }

  try {
    const resolved = (await scenario.setup?.({ scenarioDir })) ?? {}
    await writeJson(scenarioDir, 'setup.json', resolved)

    const { sessionId, projectRoot } = await launchScenario(scenario, resolved)
    record.sessionId = sessionId
    record.projectRoot = projectRoot
    record.steps.push({ kind: 'launch', sessionId })

    const timeoutMs = scenario.timeoutMs ?? 240_000
    let wait
    // 韧性测试：abortInitialAfterMs 设了就在初始 run 跑到一半时中止（mid-tool-call），
    // 不等它自然结束，随后由 steps 里的 send 触发重发，检验会话是否从中止里恢复而非 brick。
    if (scenario.abortInitialAfterMs) {
      await sleep(scenario.abortInitialAfterMs)
      const abortRes = await command({ kind: 'abort_session', sessionId, reason: 'agent-lab resilience abort' })
      record.steps.push({ kind: 'abort', ok: !!abortRes?.ok })
      // 给内核一点时间把中止落定（清 pending stream / 修历史孤儿）。
      await sleep(3_000)
      wait = await waitIdle(sessionId, { timeoutMs: 30_000, autoApprove: scenario.autoApprove !== false, rejectConfirmations: scenario.rejectConfirmations === true })
    } else {
      wait = await waitIdle(sessionId, { timeoutMs, autoApprove: scenario.autoApprove !== false, rejectConfirmations: scenario.rejectConfirmations === true })
    }
    record.steps.push({ kind: 'wait', timedOut: wait.timedOut, awaitingInput: wait.awaitingInput })

    // 追加多步（如 input 应答、二次 send、中止后重发）：场景用 steps 声明。
    for (const step of scenario.steps ?? []) {
      if (step.send) {
        await command({ kind: 'send_task', sessionId, message: step.send })
      } else if (step.input) {
        await command({ kind: 'provide_input', sessionId, answer: step.input })
      } else if (step.guide) {
        await command({ kind: 'provide_guidance', sessionId, message: step.guide })
      } else if (step.abort) {
        await command({ kind: 'abort_session', sessionId, reason: 'agent-lab step abort' })
        await sleep(step.abort === true ? 3_000 : step.abort)
      } else if (step.sleepMs) {
        await sleep(step.sleepMs)
      }
      wait = await waitIdle(sessionId, { timeoutMs, autoApprove: scenario.autoApprove !== false, rejectConfirmations: scenario.rejectConfirmations === true })
      record.steps.push({ kind: 'step', step: Object.keys(step)[0], timedOut: wait.timedOut })
    }

    const capture = await captureArtifacts(sessionId, scenarioDir)

    // 从磁盘产物抽取量化指标（报告与断言共用同一份口径）。
    record.metrics = {
      toolsUsed: toolsUsed(capture.transcript),
      probeCalls: probeCallsBeforeFirstAction(capture.transcript),
      context: contextMetrics(capture.debug),
    }
    await writeJson(scenarioDir, 'metrics.json', record.metrics)

    const assertions = (await scenario.assert?.({ sessionId, projectRoot, scenarioDir }, capture)) ?? []
    record.assertions = assertions
    record.status = assertions.every((a) => a.ok) && !wait.timedOut ? 'pass' : 'fail'
    if (wait.timedOut) record.assertions.push({ name: 'run completed before timeout', ok: false, detail: 'timed out' })
  } catch (error) {
    record.status = 'error'
    record.error = String(error?.stack ?? error)
  }

  record.durationMs = Date.now() - startedAt
  await writeJson(scenarioDir, 'result.json', record)
  return record
}
