// VelarOS agent-lab: 本机 velar-hooks HTTP 客户端（复用 endpoint 文件发现 + Bearer 鉴权）。
// agent-lab 是「agent-in-the-loop」测试层：驱动真实运行的 app，捕获内部 agent 的完整执行与
// 上下文，做覆盖/边界/上下文/记忆的量化验证——区别于 scripts/tools 下的单元级工具测试。
import { readFile, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { assistantTranscriptMarker } from './analyze.mjs'

const DefaultEndpointFile = join(tmpdir(), 'velaros-hooks-endpoint.json')
const HooksLoginRequiredMessage = 'VelarOS Hooks 暂不可用，请先打开客户端并登录。'

function createHookClientError(code, message, status) {
  const error = new Error(message)
  error.code = code
  if (status !== undefined) error.status = status
  return error
}

export async function resolveEndpoint() {
  if (process.env.VELAR_HOOKS_URL && process.env.VELAR_HOOKS_TOKEN)
    return { url: process.env.VELAR_HOOKS_URL, token: process.env.VELAR_HOOKS_TOKEN }

  const endpointFile = process.env.VELAR_HOOKS_ENDPOINT_FILE || DefaultEndpointFile
  const raw = await readFile(endpointFile, 'utf8').catch((error) => {
    throw createHookClientError(
      'HOOKS_UNAVAILABLE',
      `${HooksLoginRequiredMessage} 无法读取 endpoint 文件 ${endpointFile}：${error.message}`
    )
  })
  const endpoint = JSON.parse(raw)
  if (!endpoint?.url || !endpoint?.token)
    throw createHookClientError(
      'HOOKS_UNAVAILABLE',
      `${HooksLoginRequiredMessage} Endpoint 文件无效：${endpointFile}`
    )
  return endpoint
}

const httpSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * 健康感知重试:共享开发环境里 codex 编辑常触发 app 自动重启,期间 endpoint 文件短暂消失、
 * 端口拒连。任何一次 hook 请求都可能撞上这个窗口。此处对「网络级失败 / endpoint 缺失 / 5xx」
 * 退避重试并**每次重新解析 endpoint**(重启后端口/token 会变),让长跑覆盖对瞬时重启免疫。
 * 业务级失败(4xx 带 body)不重试——那是真实的命令错误,应如实抛给调用方。
 */
async function httpJson(path, options = {}, { retries = 12, backoffMs = 2500 } = {}) {
  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    let endpoint
    try {
      endpoint = await resolveEndpoint()
    } catch (error) {
      // endpoint 文件缺失 = app 正在重启,等待恢复。
      lastError = error
      if (attempt < retries) {
        await httpSleep(backoffMs)
        continue
      }
      throw error
    }

    let response
    try {
      response = await fetch(`${endpoint.url}${path}`, {
        ...options,
        headers: { Authorization: `Bearer ${endpoint.token}`, ...(options.headers ?? {}) },
      })
    } catch (error) {
      // 端口拒连 / fetch 失败 = 重启窗口,退避重试。
      lastError = error
      if (attempt < retries) {
        await httpSleep(backoffMs)
        continue
      }
      throw error
    }

    if (response.status >= 500 && response.status < 600 && attempt < retries) {
      // 5xx 多为重启后未就绪的瞬时态,退避重试。
      lastError = new Error(`velar-hooks 请求失败 (${response.status})`)
      await httpSleep(backoffMs)
      continue
    }

    const body = await response.json().catch(() => null)
    if (!response.ok) {
      const code = body?.error?.code
      const message = body?.error?.message
      if (code === 'LOGIN_REQUIRED' || code === 'AUTH') {
        throw createHookClientError(
          'LOGIN_REQUIRED',
          message || HooksLoginRequiredMessage,
          response.status
        )
      }
      throw createHookClientError(
        code || 'HOOK_REQUEST_FAILED',
        `velar-hooks 请求失败 (${response.status})：${JSON.stringify(body)}`,
        response.status
      )
    }
    return body
  }
  throw lastError ?? new Error('velar-hooks 请求失败:重试耗尽')
}

/**
 * 发一条 hook 命令，返回 { ok, status, data, error }。
 *
 * `retry` 覆盖默认的健康感知重试（12 次 × 2.5s）。默认值是为「长跑中途 app 自动重启」设计的，
 * 但**尽力而为的旁路调用**（如收尾写 manifest 时探引擎/配置）不能用它：app 没在跑的时候，
 * 三条探测命令会各自空转 30 秒，把一次本地写盘拖成 90 秒。这类调用一律显式传小重试。
 */
export function command(payload, retry) {
  return httpJson(
    '/v1/hooks/commands',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'agent-lab', ...payload }),
    },
    retry
  )
}

/** 读事件流（累积日志）。 */
export function events(query = {}) {
  const params = new URLSearchParams()
  if (query.afterSequence != null) params.set('afterSequence', String(query.afterSequence))
  if (query.sessionId) params.set('sessionId', query.sessionId)
  if (query.kinds) params.set('kinds', query.kinds)
  return httpJson(`/v1/hooks/events?${params.toString()}`)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * 等会话最终回答真正落盘可读：wait_for_idle 只保证「内核空闲」，但渲染进程把流式回答
 * 提交进会话 + 写盘是**紧随其后的异步动作**（主→渲染→磁盘有个小窗口，尤其高并发下）。
 * hook 客户端在 idle 后立刻 get_transcript 可能抢在写盘前读到空/半截转录。任何靠 hook 驱动
 * 的自动化（含自迭代闭环）都应轮询到最终回答可读为止，而非读一次。
 *
 * predicate(transcriptData) → true 视为已就绪。返回最后一次 transcript data（就绪或超时）。
 */
export async function waitForTranscript(
  sessionId,
  predicate,
  { timeoutMs = 15_000, pollMs = 750, limit = 20 } = {}
) {
  const deadline = Date.now() + timeoutMs
  let last = null
  for (;;) {
    const res = await command({ kind: 'get_transcript', sessionId, limit }).catch(() => null)
    last = res?.data ?? null
    if (last && predicate(last)) return last
    if (Date.now() >= deadline) return last
    await sleep(pollMs)
  }
}

/** 读取当前最后一条 assistant 消息标识，供 send_task 前建立轮次栅栏。 */
export async function getAssistantTranscriptMarker(sessionId, { limit = 20 } = {}) {
  const response = await command({ kind: 'get_transcript', sessionId, limit }).catch(() => null)
  return assistantTranscriptMarker(response?.data ?? null)
}

/**
 * 桥活性前置探针:bridge_ping(main→renderer→main 往返),确认 renderer 桥真在消费事件。
 *
 * 背景坑:编辑 chat runtime hook 触发 HMR 后,hook 桥监听会静默断掉——main 侧命令照常
 * accepted/completed,renderer 却不处理,整轮电池白烧。ping 往返能抓到这种假死。
 * 探活零副作用:不建会话、不发消息、不聚焦窗口(旧版发「回一个字:好」的 send 探针会在
 * 用户侧边栏留下探活会话垃圾,用户多次投诉后废除,勿改回)。
 * 恢复法=touch apps/desktop/src/renderer/index.html 触发 vite 整页重载。
 */
export async function ensureBridgeAlive({ timeoutMs = 45_000, autoHeal = true } = {}) {
  const probeOnce = async (ms) => {
    const deadline = Date.now() + ms
    for (;;) {
      const res = await command({ kind: 'bridge_ping', timeoutMs: 5_000 }).catch(() => null)
      if (res?.ok && res?.data?.alive) return true
      if (Date.now() >= deadline) return false
      await sleep(2_000)
    }
  }

  if (await probeOnce(timeoutMs)) return true

  if (autoHeal) {
    // 自愈:HMR 杀桥后 touch index.html 触发 vite 整页重载(比重启 app 轻),再复探一次。
    // 桥可能在电池中途被 codex 的 renderer 保存杀掉,所以调用方也可在 case 间重调本函数。
    const indexHtml = new URL('../../apps/desktop/src/renderer/index.html', import.meta.url)
    const now = new Date()
    await utimes(indexHtml, now, now).catch(() => {})
    console.info('  [bridge] 探测失败,已 touch index.html 触发整页重载,复探中…')
    await sleep(6_000)
    if (await probeOnce(timeoutMs)) return true
  }

  throw new Error(
    'hook 桥断开(bridge_ping 无 pong)且自愈失败。多为 renderer HMR 杀桥/编译错误——' +
      '查 vite 输出;手动恢复:touch apps/desktop/src/renderer/index.html 或重启 app。'
  )
}

/**
 * 长轮询等目标会话空闲/待确认/待输入；auto-approve 时自动放行工具确认，直到真正空闲或超时。
 *
 * 竞态防护（关键）：send/start 之后内核短暂 running=false（agent 还没起跑），此时不能误判空闲。
 * 调用方传入 send_task 前的 afterAssistantMarker 后，必须等到 assistant 标识变化且 idle 连续稳定
 * 两次才返回。这样既挡住尚未起跑的窗口，也挡住一次执行内多次模型调用之间的短暂空档。
 *
 * 运行期看门狗（v2）：本函数是全部电池等待的**唯一咽喉**，所以实时探测就接在这里——每
 * `watchdog.intervalMs` 顺带对会话喂一次探测器（`watchdog.mjs`），命中打转/掐断类阈值就
 * `abort_session` 并立刻返回 `{aborted:true, abortedBy}`，把剩下的等待预算省下来（不掐断的话
 * 一轮打转能白烧到 `timeoutMs` 上限）。诊断打转过程本身用 `--no-abort`：继续采样记账、不掐断。
 */
export async function waitIdle(
  sessionId,
  {
    timeoutMs = 240_000,
    autoApprove = true,
    rejectConfirmations = false,
    pollMs = 2_500,
    startupGraceMs = 20_000,
    afterAssistantMarker,
    settlePolls = 2,
    watchdog = true,
  } = {}
) {
  const deadline = Date.now() + timeoutMs
  const startupDeadline = Date.now() + startupGraceMs
  let last = null
  let sawRunning = false
  let rejectedConfirmation = false
  let settledCount = 0
  let sentinel = null
  if (watchdog) {
    const { createSessionWatchdog, resolveWatchdogConfig } = await import('./watchdog.mjs')
    const config = resolveWatchdogConfig()
    if (config.enabled) sentinel = createSessionWatchdog(sessionId, { config, command })
  }

  while (Date.now() < deadline) {
    const res = await command({ kind: 'get_runtime_status', sessionId })
    last = res?.data ?? null
    const running = !!last?.running
    const pendingConfirmation = !!last?.hasPendingConfirmation
    const pendingInput = !!last?.hasPendingInput
    if (running) sawRunning = true

    if (running && sentinel?.dueAt()) {
      const verdict = await sentinel.sample({ runningHint: true }).catch(() => null)
      if (verdict?.aborted) {
        const { detector, reason } = verdict.candidate
        return { status: last, timedOut: false, aborted: true, abortedBy: detector, abortReason: reason }
      }
    }

    if (pendingConfirmation) {
      // rejectConfirmations：权限门测试——拒绝而非放行，检验模型被拒后是否优雅恢复不 brick。
      const approved = !rejectConfirmations
      if (rejectConfirmations) rejectedConfirmation = true
      await command({
        kind: 'resolve_confirmation',
        sessionId,
        approved,
        rejectionMessage: rejectConfirmations ? 'agent-lab 拒绝了这次危险操作' : undefined,
      }).catch(() => {})
      await sleep(pollMs)
      continue
    }
    void autoApprove
    void rejectedConfirmation

    const settled = !running && !pendingConfirmation
    if (settled) {
      if (pendingInput) return { status: last, timedOut: false, awaitingInput: true }
      let assistantAdvanced = afterAssistantMarker === undefined
      if (afterAssistantMarker !== undefined) {
        const currentMarker = await getAssistantTranscriptMarker(sessionId)
        assistantAdvanced = currentMarker !== afterAssistantMarker
      }
      // 没有调用方栅栏的旧用法仍保留启动宽限；有栅栏时，新 assistant 内容是唯一完成证据。
      if (!assistantAdvanced || (!sawRunning && afterAssistantMarker === undefined && Date.now() < startupDeadline)) {
        settledCount = 0
        await sleep(pollMs)
        continue
      }
      settledCount += 1
      if (settledCount >= Math.max(1, settlePolls)) return { status: last, timedOut: false }
      await sleep(pollMs)
      continue
    }
    settledCount = 0
    await sleep(pollMs)
  }
  return { status: last, timedOut: true }
}
