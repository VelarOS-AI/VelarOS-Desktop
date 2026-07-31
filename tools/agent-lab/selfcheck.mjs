#!/usr/bin/env bun
// agent-lab 探测器自检:**等价性回放**——零发热、不需要 app、不跑任何电池。
//
// 为什么要这个脚本:v2 把探测器从「跑完扫归档」抽成「两种喂法共用的纯函数」,而这次重构的
// 唯一正确性风险就是**两条喂法给出不同结论**。跑一次电池要 45 分钟、烧真实额度,所以正确性
// 证明不靠真机,靠回放本机磁盘上已有的历史归档:
//
//   ① 归档面回归(--baseline <旧 inspect.mjs>):对 `.data` 全部会话与全部内核归档,
//      逐字比对重构前后的 problems/metrics。「同一份磁盘产物→同一份结论」这条铁律的机械证明。
//   ② 增量回放(默认):把每份内核归档按轮切成前缀片,逐片喂增量路径,断言
//      (a) 最后一片的结论与一次性喂完整归档**逐字相同**;
//      (b) 任何一片都不产出完整扫描里没有的问题(增量不许无中生有);
//      (c) 探测器目录里声明「运行期可判」的那些,在 running 相位下不会凭空多报。
//   ③ 转录面回放:把真实会话归档转成 hook 转录形状(kind/tool/running 口径)再喂,
//      断言归一化两条路给出同一批问题——形状归一化写错的典型症状就是「离线扫得到、在线扫不到」。
//   ⑥ 报告渲染(report.mjs):对磁盘上**全部**历史归档逐份渲染,断言
//      (a) 不崩(新旧三种形状都要渲染得出来);
//      (b) 产物**自包含**——零外部请求,扫描器本身还要过一遍负向自检(抓不到外链的扫描器等于没有);
//      (c) **降级诚实**——缺数据的格子必须是 `—` 而不是 0,且页面里要有对应的「没有这项数据」块。
//
// 用法:
//   bun tools/agent-lab/selfcheck.mjs                     # ②③
//   bun tools/agent-lab/selfcheck.mjs --baseline <path>   # 追加 ①(与重构前的 inspect.mjs 逐字比)
//   附加:--json 机器可读 · --limit N 只跑前 N 份归档
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  abortCandidates,
  detectKernelProblems,
  DetectorCatalog,
  detectRuntimeProblems,
  detectTranscriptProblems,
  inspectLiveObservation,
  normalizeArchiveMessages,
  normalizeTranscriptMessages,
  readSessionMessages,
} from './detectors.mjs'
import { DefaultStorageRoot, inspectSessionDisk } from './inspect.mjs'
import { readRunReport } from './manifest.mjs'
import * as report from './report.mjs'
import { buildRunModel, judgeRun } from './reportModel.mjs'
import { loadHistory } from './scoreboard.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function walkJson(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    let stat
    try {
      stat = statSync(path)
    } catch {
      continue
    }
    if (stat.isDirectory()) walkJson(path, out)
    else if (name.endsWith('.json')) out.push(path)
  }
  return out
}

/** 收集磁盘上所有「像 get_debug(full) 轮次」的历史归档(debug-full.json / *-turns.json)。 */
function collectKernelArchives(limit) {
  const files = [...walkJson(join(HERE, 'runs')), ...walkJson(join(HERE, 'batteries', 'runs'))]
  const archives = []
  for (const file of files) {
    const json = readJson(file)
    if (!json) continue
    const turns = Array.isArray(json) ? json : (json.data?.turns ?? json.turns ?? null)
    if (!Array.isArray(turns) || turns.length === 0) continue
    if (!turns.some((turn) => Array.isArray(turn?.messages))) continue
    archives.push({ file: file.slice(HERE.length + 1), turns })
    if (limit && archives.length >= limit) break
  }
  return archives
}

function collectSessionDirs(limit) {
  const sessionsDir = join(DefaultStorageRoot, 'sessions')
  if (!existsSync(sessionsDir)) return []
  const dirs = readdirSync(sessionsDir)
    .filter((name) => !name.startsWith('.'))
    .map((name) => join(sessionsDir, name))
  return limit ? dirs.slice(0, limit) : dirs
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const problemKey = (p) => `${p.detector}|${p.severity}|${p.summary}|${JSON.stringify(p.evidence ?? {})}`

// ─── ② 增量回放 ──────────────────────────────────────────────────────────────

/**
 * 内核归档按轮切前缀:`get_debug` 的轮投影是累积的,运行期每采一次样拿到的就是「到目前为止」
 * 的前缀。逐片喂完之后的结论必须与一次性喂完整归档字节相同。
 */
function replayKernelArchive(archive) {
  const full = detectKernelProblems({ turns: archive.turns })
  const fullKeys = new Set(full.problems.map(problemKey))
  const failures = []
  let lastSlice = null
  for (let cut = 1; cut <= archive.turns.length; cut += 1) {
    const slice = detectKernelProblems({ turns: archive.turns.slice(0, cut) })
    lastSlice = slice
    for (const p of slice.problems) {
      if (!fullKeys.has(problemKey(p))) {
        failures.push(`片 ${cut}/${archive.turns.length} 报出完整扫描没有的问题: ${problemKey(p)}`)
      }
    }
    // 运行期相位:声明为 running 不可判的探测器一条都不许出现。
    const live = inspectLiveObservation({ phase: 'running', debug: { turns: archive.turns.slice(0, cut) } })
    for (const p of live.problems) {
      if (!DetectorCatalog[p.detector]?.phases.includes('running')) {
        failures.push(`片 ${cut}: running 相位漏出了只应在归档面判的 ${p.detector}`)
      }
    }
  }
  if (!same(lastSlice?.problems, full.problems)) failures.push('最后一片的 problems 与一次性喂完整归档不一致')
  if (!same(lastSlice?.metrics, full.metrics)) failures.push('最后一片的 metrics 与一次性喂完整归档不一致')
  return { file: archive.file, turns: archive.turns.length, problems: full.problems.length, failures }
}

// ─── ③ 转录面归一化回放 ───────────────────────────────────────────────────────

/** 把落盘归档消息投影成 hook `get_transcript` 的块形状(与 hookProjections 的口径一致)。 */
function toHookTranscript(messages) {
  return {
    messages: messages.map((message) => ({
      role: message.role,
      timestamp: message.timestamp,
      blocks: (message.blocks ?? [])
        .map((block) => {
          const type = block.type ?? block.kind
          if (type === 'text') return { kind: 'text', text: block.text }
          if (type === 'tool-call') {
            const resultText = block.serializedResult ?? (block.result === undefined ? null : JSON.stringify(block.result))
            return {
              kind: 'tool',
              tool: block.toolName ?? 'unknown',
              args: block.args ?? {},
              ...(block.isRunning ? { running: true } : {}),
              ...(resultText ? { result: resultText } : {}),
            }
          }
          return { kind: type, ...block }
        })
        .filter(Boolean),
    })),
  }
}

/**
 * 同一份会话,归档形状与 hook 转录形状喂出来的问题必须是同一批。
 * 只比 `detector + severity`:证据里的 messageId 在 hook 投影里天然没有(那层不发 id),
 * 比它等于要求投影层多带字段,不是归一化的职责。
 */
function replayTranscriptShape(sessionDir) {
  const messages = readSessionMessages(sessionDir)
  if (!messages.length) return null
  const archiveView = detectTranscriptProblems(normalizeArchiveMessages(messages), { phase: 'archive' })
  const hookView = detectTranscriptProblems(normalizeTranscriptMessages(toHookTranscript(messages)), { phase: 'archive' })
  const shape = (view) => view.problems.map((p) => `${p.detector}|${p.severity}`).sort()
  const failures = same(shape(archiveView), shape(hookView))
    ? []
    : [`归档面 [${shape(archiveView).join(',')}] ≠ 转录面 [${shape(hookView).join(',')}]`]
  if (archiveView.metrics.toolBlocks !== hookView.metrics.toolBlocks) {
    failures.push(`工具块计数不一致: 归档 ${archiveView.metrics.toolBlocks} vs 转录 ${hookView.metrics.toolBlocks}`)
  }
  return { sessionDir, problems: archiveView.problems.length, failures }
}

// ─── ④ 合成 fixture:给每个探测器一份必然命中的输入 ────────────────────────────

/**
 * 磁盘上的历史归档绝大多数是**干净**的(53 份内核归档只有 2 个问题、43 个会话只有 6 个),
 * 所以只比"一致"会退化成"一致地什么都没报"。这里手写一份必然命中的语料,把
 * 「归档面 / 转录面 / 相位门 / 掐断阈值」四件事都钉住——阈值常数被人顺手改小时,这里先红。
 */
function syntheticFixtures() {
  const call = (id, toolName, input) => ({ type: 'tool-call', toolCallId: id, toolName, input })
  const result = (id, toolName, output) => ({ type: 'tool-result', toolCallId: id, toolName, output })
  const turn = (content) => ({ messages: [{ role: 'assistant', content }] })

  const repeatArgs = { path: 'src', limit: 10 }
  const retryTurns = []
  for (let i = 0; i < 6; i += 1) retryTurns.push(turn([call(`retry-${i}`, 'ws_list_files', repeatArgs)]))
  const toolmapTurns = []
  for (let i = 0; i < 4; i += 1) toolmapTurns.push(turn([call(`map-${i}`, 'tool_map', { op: 'read', ids: ['browser'] })]))
  const denseTurn = turn(Array.from({ length: 81 }, (_, i) => call(`dense-${i}`, 'ws_read', { path: `f${i}.ts` })))
  const failureTurn = turn([
    call('fail-1', 'ws_run_command', { command: 'bun test' }),
    result('fail-1', 'ws_run_command', { isError: true, message: 'tool_execution_failed' }),
  ])

  const messages = [
    {
      id: 'm1',
      role: 'assistant',
      timestamp: 1,
      blocks: [
        { type: 'html-artifact', artifactId: 'a1', isStreaming: true },
        { type: 'tool-call', toolName: 'ws_read', args: { path: 'a.ts' }, isRunning: true },
        { type: 'tool-call', toolName: 'ws_edit', args: { path: 'b.ts' } },
        { type: 'tool-call', toolName: 'ask_user', args: { question: 'ok?' } },
        { type: 'text', text: '连接中断。请检查网络' },
      ],
    },
    // 协议泄漏判据刻意收紧过:同一条消息里有 artifact 块就不报(教学场景会引用标签),
    // 所以这条必须单独成一条消息,否则 fixture 测不到它。
    { id: 'm1b', role: 'assistant', timestamp: 2, blocks: [{ type: 'text', text: `${'词'.repeat(900)}</artifact>` }] },
    { id: 'm2', role: 'assistant', timestamp: 3, blocks: [{ type: 'text', text: '   ' }] },
  ]

  const runtime = {
    status: 'awaiting-confirmation',
    lastContextUsageEstimate: { usableContextWindow: 0, percent: 220, estimatedTokens: 999, modelContextWindow: 100 },
    usageTelemetry: [{ turn: 1, finishReasons: ['length', 'content_filter', 'weird-reason'] }],
  }

  return { kernelTurns: [...retryTurns, ...toolmapTurns, denseTurn, failureTurn], messages, runtime }
}

function checkSyntheticFixtures() {
  const failures = []
  const { kernelTurns, messages, runtime } = syntheticFixtures()

  // 归档面必须报齐这些 bug 类。
  const kernel = detectKernelProblems({ turns: kernelTurns })
  const kernelDetectors = new Set(kernel.problems.map((p) => p.detector))
  for (const expected of ['tool-retry-loop', 'toolmap-read-loop', 'turn-tool-density', 'tool-failure']) {
    if (!kernelDetectors.has(expected)) failures.push(`合成语料没报出 ${expected}`)
  }
  const archiveView = detectTranscriptProblems(normalizeArchiveMessages(messages), { phase: 'archive' })
  const archiveDetectors = new Set(archiveView.problems.map((p) => p.detector))
  for (const expected of ['stuck-streaming-block', 'stuck-running-tool', 'orphan-tool-call', 'placeholder-leak', 'protocol-leak', 'empty-final-answer']) {
    if (!archiveDetectors.has(expected)) failures.push(`合成语料没报出 ${expected}`)
  }
  const runtimeView = detectRuntimeProblems(runtime, { phase: 'archive' })
  const runtimeDetectors = new Set(runtimeView.problems.map((p) => p.detector))
  for (const expected of ['awaiting-dangling', 'context-estimate-sanity', 'finish-truncation', 'finish-unknown']) {
    if (!runtimeDetectors.has(expected)) failures.push(`合成语料没报出 ${expected}`)
  }

  // 转录面(hook 形状)必须报出同一批转录类问题——归一化写错就在这里红。
  const hookView = detectTranscriptProblems(normalizeTranscriptMessages(toHookTranscript(messages)), { phase: 'archive' })
  const hookDetectors = new Set(hookView.problems.map((p) => p.detector))
  for (const detector of archiveDetectors) {
    if (!hookDetectors.has(detector)) failures.push(`转录面漏报 ${detector}(块形状归一化没对齐)`)
  }

  // 相位门:running 相位下只应剩「无论何时都不该出现」的两条。
  const running = detectTranscriptProblems(normalizeArchiveMessages(messages), { phase: 'running' })
  for (const p of running.problems) {
    if (!DetectorCatalog[p.detector]?.phases.includes('running')) failures.push(`running 相位漏出 ${p.detector}`)
  }
  if (!running.problems.some((p) => p.detector === 'placeholder-leak')) {
    failures.push('running 相位应当仍能判占位文案泄漏')
  }

  // 掐断阈值:5 次不掐、6 次掐(常数被改小会在这里红)。
  const repeatSignals = (count) => ({ problems: [], signals: { repeats: [{ key: 'ws_list_files:{"path":"src"}', count }] } })
  if (abortCandidates(repeatSignals(5)).length !== 0) failures.push('同参重复 5 次不应触发掐断')
  if (abortCandidates(repeatSignals(6)).length !== 1) failures.push('同参重复 6 次应当触发掐断')
  // tool-failure 默认只记账(韧性电池故意造失败),显式 --abort-on 才升级成掐断。
  const failureProblem = { problems: kernel.problems.filter((p) => p.detector === 'tool-failure'), signals: null }
  if (abortCandidates(failureProblem).length !== 0) failures.push('tool-failure 默认不该夺取掐断权')
  if (abortCandidates(failureProblem, { extraAbortDetectors: ['tool-failure'] }).length === 0) {
    failures.push('--abort-on=tool-failure 应当能把它升成掐断触发器')
  }
  return failures
}

// ─── ⑤ 看门狗掐断链路(注入假 command,不碰 app) ──────────────────────────────

/**
 * 用注入的假 `command` 把看门狗完整跑一遍。要证的是三件真正会写错的事:
 *   · **跨轮累积不误掐**:`get_debug` 是整会话累积投影,旅程里每轮各合法调一次同一个工具,
 *     累积计数照样会堆到阈值——所以必须按「本次等待窗口内的增量」判。这条不测,第一次真机
 *     长跑就会在第 6 轮被自己掐死。
 *   · 真打转要掐,且掐断走的是 `abort_session`。
 *   · `--no-abort` 只记账不掐断。
 */
async function checkWatchdogLoop() {
  const { createSessionWatchdog, resetWatchdogLedger, resolveWatchdogConfig, watchdogLedger } = await import('./watchdog.mjs')
  const failures = []
  const call = (id, toolName, input) => ({ type: 'tool-call', toolCallId: id, toolName, input })
  const turnsOf = (count, prefix) =>
    Array.from({ length: count }, (_, i) => ({
      messages: [{ role: 'assistant', content: [call(`${prefix}-${i}`, 'ws_list_files', { path: 'src' })] }],
    }))

  const fakeCommand = (turnsProvider) => {
    const spy = { aborted: false }
    spy.send = async (payload) => {
      if (payload.kind === 'get_runtime_status') return { ok: true, data: { running: true } }
      if (payload.kind === 'get_debug') return { ok: true, data: { turns: turnsProvider() } }
      if (payload.kind === 'get_transcript') return { ok: true, data: { messages: [] } }
      if (payload.kind === 'abort_session') {
        spy.aborted = true
        return { ok: true, data: {} }
      }
      return { ok: true, data: {} }
    }
    return spy
  }

  // ① 前一轮已经积了 9 次同参调用,本轮只新增 1 次 → 不许掐。
  resetWatchdogLedger()
  let turns = turnsOf(9, 'prev')
  const carryOver = fakeCommand(() => turns)
  const quiet = createSessionWatchdog('fake-session', { config: resolveWatchdogConfig([], {}), command: carryOver.send })
  await quiet.sample({ runningHint: true })
  turns = [...turns, ...turnsOf(1, 'now')]
  const quietVerdict = await quiet.sample({ runningHint: true })
  if (quietVerdict?.aborted) failures.push('跨轮累积被误判成本轮打转(增量基线没生效)')

  // ② 本轮真的连打 7 次同参 → 必须掐,且走 abort_session。
  resetWatchdogLedger()
  let loopTurns = turnsOf(1, 'base')
  const looping = fakeCommand(() => loopTurns)
  const sentinel = createSessionWatchdog('fake-session', { config: resolveWatchdogConfig([], {}), command: looping.send })
  await sentinel.sample({ runningHint: true })
  loopTurns = [...loopTurns, ...turnsOf(7, 'loop')]
  const verdict = await sentinel.sample({ runningHint: true })
  if (!verdict?.aborted) failures.push('本轮同参重复 7 次没有被掐断')
  if (verdict?.candidate?.detector !== 'tool-retry-loop') failures.push(`掐断归因错了: ${verdict?.candidate?.detector}`)
  if (!looping.aborted) failures.push('掐断没有真的发出 abort_session')
  if ((watchdogLedger()?.aborts ?? []).length !== 1) failures.push('掐断没有落进账本')

  // ③ --no-abort:照样记账,但不掐。
  resetWatchdogLedger()
  let observeTurns = turnsOf(1, 'base')
  const observing = fakeCommand(() => observeTurns)
  const observer = createSessionWatchdog('fake-session', {
    config: resolveWatchdogConfig(['--no-abort'], {}),
    command: observing.send,
  })
  await observer.sample({ runningHint: true })
  observeTurns = [...observeTurns, ...turnsOf(7, 'loop')]
  const observed = await observer.sample({ runningHint: true })
  if (observed?.aborted) failures.push('--no-abort 下仍然掐断了')
  if (observing.aborted) failures.push('--no-abort 下仍然发了 abort_session')
  if ((watchdogLedger()?.aborts ?? []).length !== 1) failures.push('--no-abort 下命中没有记账')
  resetWatchdogLedger()
  return failures
}

// ─── ⑥ 报告渲染:自包含 + 降级诚实 ─────────────────────────────────────────────

const VoidElements = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'wbr', 'source', 'area', 'base', 'col', 'embed', 'param', 'track'])

/**
 * 轻量标签闭合检查。不引 DOM 解析器:这层要证的只是「渲染器有没有拼出破碎标记」,
 * 而破碎标记里最贵的一种是**没闭合的 script/style**——那会把后面整页吞掉。
 */
function unbalancedTags(html) {
  const stack = []
  const errors = []
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*?(\/?)>/g
  let match = tagRe.exec(html)
  while (match) {
    const [, closing, tag, selfClosing] = match
    const name = tag.toLowerCase()
    if (!VoidElements.has(name) && !selfClosing && name !== '!doctype') {
      if (closing) {
        if (stack.at(-1) === name) stack.pop()
        else errors.push(`</${name}> 与栈顶 ${stack.at(-1) ?? '(空)'} 不匹配`)
      } else {
        stack.push(name)
      }
    }
    match = tagRe.exec(html)
  }
  if (stack.length > 0) errors.push(`未闭合: ${stack.join(' > ')}`)
  return errors
}

/** 顶部结论条的诚实钉:`data-value="null"` ⇔ 显示 `—`。反过来也查,防「有值却画成缺席」。 */
function honestyViolations(html) {
  const errors = []
  const cellRe = /<b data-metric="([^"]+)" data-value="([^"]*)">(.*?)<\/b>/g
  let match = cellRe.exec(html)
  let cells = 0
  while (match) {
    cells += 1
    const [, metric, value, display] = match
    if (value === 'null' && display !== '—') errors.push(`${metric}: 无数据却显示「${display}」(必须是 —)`)
    if (value !== 'null' && display === '—') errors.push(`${metric}: 有值 ${value} 却显示 —`)
    match = cellRe.exec(html)
  }
  if (cells === 0) errors.push('页面里一个 data-metric 格子都没有(结论条没渲染出来?)')
  return errors
}

/** 负向自检:抓不到外链的扫描器等于没有扫描器。 */
function checkScannerCatchesExternals(findExternalResourceViolations) {
  const failures = []
  const traps = [
    ['<img src="/pix.png">', 'src 属性'],
    ['<p>see https://example.com/x</p>', '文本里的绝对 URL'],
    ['<link rel="stylesheet" href="/a.css">', '<link> 外链样式'],
    ['<style>@import "/a.css";</style>', 'CSS @import'],
    ['<style>body{background:url(/bg.png)}</style>', 'CSS url()'],
    ['<script>fetch("/api")</script>', '运行期 fetch'],
    ['<style>@font-face{font-family:x}</style>', '@font-face'],
    ['<a href="/elsewhere">x</a>', '非锚点 href'],
  ]
  for (const [snippet, label] of traps) {
    if (findExternalResourceViolations(snippet).length === 0) failures.push(`扫描器漏掉了「${label}」: ${snippet}`)
  }
  // 正向:允许的形态不许误报(否则每份报告都写不出去)。
  const allowed = `<a href="#r0">x</a><svg><rect fill="url(#g)" /></svg><p>https:<wbr>//example.com</p>`
  const falsePositives = findExternalResourceViolations(allowed)
  if (falsePositives.length > 0) failures.push(`扫描器误报合法形态: ${JSON.stringify(falsePositives[0])}`)
  return failures
}

/**
 * 工具计数口径:**累积不许相加**。
 *
 * 这条单独钉,因为它是本仓真实数据里最贵的一个坑:`analyze.mjs::latestDebugToolSnapshot` 没按
 * toolCallId 去重,逐轮 `health.firedTools` 于是变成含重复的全会话序列(实测 [14,26,…,205],
 * 相加 1106 而体检去重只有 69)。谁把聚合改回 `roundSum`,这里必须当场红。
 * 反向也钉:**逐轮各开一个会话**的旧探针形态(marathon-friction / skills-battery)碰巧单调时
 * 不许被误判成累积——那会把 36 次调用缩成 6 次。
 */
function checkToolSeriesCaliber(report) {
  const failures = []
  const cumulative = buildRunModel({
    dir: '/tmp/fixture-cumulative',
    report: {
      sessionId: 'one-session',
      records: [14, 26, 36, 54, 107, 205].map((count, index) => ({
        round: `R${index + 1}`,
        durationMs: 10_000,
        groundTruth: { ok: true, detail: 'ok' },
        health: { toolCalls: count, toolErrors: 0, firedTools: Array.from({ length: count }, (_, i) => `t${i % 4}`) },
      })),
    },
  })
  if (cumulative.toolSeries.shape !== 'cumulative') failures.push(`单调上涨的单会话序列应判累积,实得 ${cumulative.toolSeries.shape}`)
  if (cumulative.summary.toolCalls !== 205) failures.push(`累积口径必须取峰值 205,实得 ${cumulative.summary.toolCalls}(相加是 442,那是假数字)`)
  if (cumulative.summary.toolCountSource !== '累积口径峰值') failures.push(`口径落款错了: ${cumulative.summary.toolCountSource}`)
  if (!judgeRun(cumulative).some((verdict) => verdict.id === 'tool-count-inflated')) failures.push('累积口径没有出 tool-count-inflated 判词')
  if (cumulative.repeats.length > 0) failures.push('累积口径不该产出「轮内重复」结论(那是跨轮重复冒充的)')
  const timelineHtml = report.renderReportHtml([cumulative], { generatedAt: 1 })
  if (!timelineHtml.includes('轮内工具块已隐去')) failures.push('累积口径的时间轴仍在画轮内工具块(每轮都会是同一条彩带)')

  // 逐轮独立会话 + 碰巧八成不降的序列:必须判 per-round 并相加。
  const perRound = buildRunModel({
    dir: '/tmp/fixture-per-round',
    report: {
      records: [2, 3, 3, 3, 5, 6, 3, 3, 3, 5].map((count, index) => ({
        task: `T${index + 1}`,
        sessionId: `probe-${index}`,
        durationMs: 10_000,
        firedCount: count,
      })),
    },
  })
  if (perRound.toolSeries.shape !== 'per-round') failures.push('逐轮独立会话被误判成累积(会把总数缩水)')
  if (perRound.summary.toolCalls !== 36) failures.push(`逐轮口径必须相加得 36,实得 ${perRound.summary.toolCalls}`)

  // 评分卡账本里有 inspect 的去重计数时,它优先于任何逐轮推算。
  const authoritative = buildRunModel({
    dir: '/tmp/fixture-authoritative',
    report: { sessionId: 'sess-x', records: cumulative.rounds.map((round) => ({ round: round.id, durationMs: 10_000, health: { toolCalls: round.toolCalls, firedTools: round.toolNames } })) },
    historyRows: [{ sessionId: 'sess-x', toolCalls: 69, toolFailures: 0, problemsByDetector: {} }],
  })
  if (authoritative.summary.toolCalls !== 69) failures.push(`有 inspect 去重计数时必须用它(69),实得 ${authoritative.summary.toolCalls}`)
  return failures
}

/** 合成 fixture:v2 满配 / v0 纯数组 / 带 URL 的答复,三种极端都要渲染得诚实。 */
function checkReportFixtures(report) {
  const { renderReportHtml, findExternalResourceViolations } = report
  const failures = []

  const full = buildRunModel({
    dir: '/tmp/fixture-v2',
    report: {
      manifest: {
        battery: 'journey-fixture',
        sessionId: 'fixture-1',
        space: 'project',
        startedAt: 1_700_000_000_000,
        finishedAt: 1_700_000_600_000,
        exitReason: 'watchdog-abort',
        engine: { kind: 'velar', provider: 'p', model: 'm', contextWindow: 200_000 },
        harness: { desktopGitSha: 'abc123def456', desktopDirty: true, platformGitSha: 'fff000111222' },
        watchdog: {
          samples: 9,
          hits: { 'toolmap-read-loop': 2 },
          observedProblems: { 'toolmap-read-loop': 2 },
          aborts: [{ at: 1_700_000_500_000, detector: 'toolmap-read-loop', reason: 'tool_map 同页深读 4 次', enforced: true }],
        },
        inspection: { problems: [{ detector: 'tool-failure', severity: 'fail', summary: '工具调用失败: ws_edit' }] },
      },
      rounds: [
        { round: 'F1', durationMs: 60_000, groundTruth: { ok: true, detail: 'ok' }, health: { percent: 20, toolCalls: 3, toolErrors: 0, firedTools: ['ws_read', 'ws_edit', 'ws_read'] } },
        { round: 'F2', durationMs: 90_000, groundTruth: { ok: false, detail: '断言未过' }, health: { percent: 82, compactionGen: 1, toolCalls: 2, toolErrors: 1, firedTools: ['tool_map', 'tool_map'], failures: [{ tool: 'ws_edit', sample: 'tool_execution_failed' }] } },
        { round: 'F3', durationMs: 30_000, timedOut: true, groundTruth: { ok: true, detail: 'ok' }, health: { percent: 88, compactionGen: 2, toolCalls: 1, toolErrors: 0, firedTools: ['ws_read'] }, answerHead: '参考 https://example.com/doc 与 http://localhost:3000' },
      ],
    },
  })
  const ids = new Set(judgeRun(full).map((verdict) => verdict.id))
  for (const expected of ['watchdog-abort', 'rounds-failed', 'round-timeout', 'tool-failure', 'detector-fail', 'ctx-peak-high', 'dirty-harness']) {
    if (!ids.has(expected)) failures.push(`满配 fixture 没命中判词 ${expected}`)
  }
  if (ids.has('legacy-shape')) failures.push('v2 形状不该报 legacy-shape')
  if (full.summary.abortedBy !== 'toolmap-read-loop') failures.push('掐断归因没进结论条')
  const fullHtml = renderReportHtml([full], { generatedAt: 1 })
  if (!fullHtml.includes('<wbr>')) failures.push('答复里的 URL 没有被断开 scheme(自包含扫描迟早会红)')

  // 纯数组(v0)与「连时长都没有」的极端:必须降级成「没有这项数据」,不能画成 0。
  const bare = buildRunModel({ dir: '/tmp/fixture-v0', report: [{ case: 'A', pass: true, detail: 'x' }, { case: 'B', pass: false, detail: 'y' }] })
  if (bare.shape !== 'v0-array') failures.push(`纯数组归档形状判错: ${bare.shape}`)
  if (bare.summary.wallClockMs !== null) failures.push('无时长的归档必须报 null 墙钟,不能是 0')
  if (bare.summary.peakCtxPercent !== null) failures.push('无占用读数的归档必须报 null,不能是 0')
  if (bare.summary.toolCalls !== null) failures.push('无工具数据的归档必须报 null,不能是 0')
  if (bare.summary.watchdogObserved) failures.push('没有 watchdog 记录的归档不许声称「未掐断」')
  const bareHtml = renderReportHtml([bare], { generatedAt: 1 })
  if (!bareHtml.includes('lab-missing')) failures.push('缺数据的归档页面里没有任何「没有这项数据」块')
  for (const html of [fullHtml, bareHtml]) {
    failures.push(...honestyViolations(html), ...unbalancedTags(html))
    if (findExternalResourceViolations(html).length > 0) failures.push('fixture 渲染出的页面不是自包含的')
  }
  return failures
}

/** 对磁盘上**全部**历史归档逐份渲染:新旧形状都要渲染得出来、自包含、降级诚实。 */
function checkReportOverArchives(report, limit) {
  const { renderReportHtml, findExternalResourceViolations, discoverRunDirs } = report
  const historyRows = loadHistory()
  const found = discoverRunDirs().dirs
  const dirs = limit ? found.slice(0, limit) : found
  const results = []
  for (const dir of dirs) {
    const raw = readRunReport(dir)
    const failures = []
    let shape = 'unknown'
    try {
      const model = buildRunModel({ dir, report: raw, historyRows })
      shape = model.shape
      const html = renderReportHtml([model], { generatedAt: 1 })
      for (const violation of findExternalResourceViolations(html)) {
        failures.push(`外链形态 [${violation.face}/${violation.rule}] ${violation.hint}`)
      }
      failures.push(...honestyViolations(html), ...unbalancedTags(html))
      const degraded = Object.values(model.facets).some((facet) => !facet.available)
      if (degraded && !html.includes('lab-missing')) failures.push('有不可用的数据面,页面里却没有「没有这项数据」块')
    } catch (error) {
      failures.push(`渲染抛异常: ${error.message}`)
    }
    results.push({ dir, shape, failures })
  }
  return results
}

// ─── ① 与重构前实现逐字比对 ───────────────────────────────────────────────────

async function replayAgainstBaseline(baselinePath, sessionDirs, archives) {
  const baseline = await import(resolve(baselinePath))
  const failures = []
  for (const dir of sessionDirs) {
    const before = baseline.inspectSessionDisk(dir)
    const after = inspectSessionDisk(dir)
    if (!same(before.problems, after.problems)) failures.push(`磁盘面 problems 不一致: ${dir}`)
    if (!same(before.metrics, after.metrics)) failures.push(`磁盘面 metrics 不一致: ${dir}`)
  }
  for (const archive of archives) {
    const before = baseline.inspectDebugTurns({ turns: archive.turns })
    const after = detectKernelProblems({ turns: archive.turns })
    if (!same(before.problems, after.problems)) failures.push(`内核面 problems 不一致: ${archive.file}`)
    if (!same(before.metrics, after.metrics)) failures.push(`内核面 metrics 不一致: ${archive.file}`)
  }
  return failures
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2)
  const flagIndex = (name) => args.indexOf(name)
  const limitIndex = flagIndex('--limit')
  const limit = limitIndex >= 0 ? Number(args[limitIndex + 1]) : 0
  const baselineIndex = flagIndex('--baseline')
  const baselinePath = baselineIndex >= 0 ? args[baselineIndex + 1] : null
  const asJson = args.includes('--json')

  const archives = collectKernelArchives(limit)
  const sessionDirs = collectSessionDirs(limit)
  const result = {
    kernelReplay: [],
    transcriptReplay: [],
    fixtures: null,
    watchdog: null,
    reportRender: null,
    baseline: null,
    failures: [],
  }

  const fixtureFailures = checkSyntheticFixtures()
  result.fixtures = { failures: fixtureFailures.length }
  result.failures.push(...fixtureFailures.map((text) => `[合成 fixture] ${text}`))

  const watchdogFailures = await checkWatchdogLoop()
  result.watchdog = { failures: watchdogFailures.length }
  result.failures.push(...watchdogFailures.map((text) => `[看门狗链路] ${text}`))

  const scannerFailures = checkScannerCatchesExternals(report.findExternalResourceViolations)
  const caliberFailures = checkToolSeriesCaliber(report)
  const reportFixtureFailures = checkReportFixtures(report)
  const renders = checkReportOverArchives(report, limit)
  result.reportRender = {
    archives: renders.length,
    shapes: renders.reduce((acc, entry) => ({ ...acc, [entry.shape]: (acc[entry.shape] ?? 0) + 1 }), {}),
    failures:
      scannerFailures.length +
      caliberFailures.length +
      reportFixtureFailures.length +
      renders.reduce((sum, entry) => sum + entry.failures.length, 0),
  }
  result.failures.push(...scannerFailures.map((text) => `[自包含扫描器负向自检] ${text}`))
  result.failures.push(...caliberFailures.map((text) => `[工具计数口径] ${text}`))
  result.failures.push(...reportFixtureFailures.map((text) => `[报告 fixture] ${text}`))
  for (const entry of renders) {
    result.failures.push(...entry.failures.map((text) => `[报告渲染] ${entry.dir}: ${text}`))
  }

  for (const archive of archives) {
    const replay = replayKernelArchive(archive)
    result.kernelReplay.push(replay)
    result.failures.push(...replay.failures.map((text) => `[增量回放] ${replay.file}: ${text}`))
  }
  for (const dir of sessionDirs) {
    const replay = replayTranscriptShape(dir)
    if (!replay) continue
    result.transcriptReplay.push(replay)
    result.failures.push(...replay.failures.map((text) => `[转录归一化] ${dir}: ${text}`))
  }
  if (baselinePath) {
    const failures = await replayAgainstBaseline(baselinePath, sessionDirs, archives)
    result.baseline = { path: baselinePath, sessions: sessionDirs.length, archives: archives.length, failures: failures.length }
    result.failures.push(...failures.map((text) => `[归档面回归] ${text}`))
  }

  if (asJson) {
    console.info(JSON.stringify(result, null, 2))
  } else {
    const slices = result.kernelReplay.reduce((sum, r) => sum + r.turns, 0)
    console.info(`▶ 增量回放:${result.kernelReplay.length} 份内核归档 / ${slices} 个时间切片`)
    console.info(`▶ 转录归一化回放:${result.transcriptReplay.length} 个真实会话`)
    console.info(`▶ 合成 fixture:14 个探测器逐条命中 + 相位门 + 掐断阈值(${result.fixtures.failures} 处不符)`)
    console.info(`▶ 看门狗链路:跨轮累积不误掐 / 真打转必掐 / --no-abort 只记账(${result.watchdog.failures} 处不符)`)
    console.info(
      `▶ 报告渲染:${result.reportRender.archives} 份历史归档逐份渲染(${JSON.stringify(result.reportRender.shapes)})· 自包含扫描器负向自检 · 工具计数口径 · 降级诚实钉(${result.reportRender.failures} 处不符)`
    )
    if (result.baseline) {
      console.info(`▶ 归档面回归:对 ${result.baseline.sessions} 会话 + ${result.baseline.archives} 归档逐字比对旧实现`)
    }
    if (result.failures.length === 0) console.info('✅ 全部等价:两种喂法结论逐字一致,报告全部自包含且降级诚实')
    else for (const failure of result.failures.slice(0, 40)) console.info(`❌ ${failure}`)
  }
  if (result.failures.length > 0) process.exit(1)
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
