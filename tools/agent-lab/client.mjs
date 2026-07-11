// VelarOS agent-lab: 本机 velar-hooks HTTP 客户端（复用 endpoint 文件发现 + Bearer 鉴权）。
// agent-lab 是「agent-in-the-loop」测试层：驱动真实运行的 app，捕获内部 agent 的完整执行与
// 上下文，做覆盖/边界/上下文/记忆的量化验证——区别于 scripts/tools 下的单元级工具测试。
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DefaultEndpointFile = join(tmpdir(), 'velaros-hooks-endpoint.json')

export async function resolveEndpoint() {
  if (process.env.VELAR_HOOKS_URL && process.env.VELAR_HOOKS_TOKEN)
    return { url: process.env.VELAR_HOOKS_URL, token: process.env.VELAR_HOOKS_TOKEN }

  const endpointFile = process.env.VELAR_HOOKS_ENDPOINT_FILE || DefaultEndpointFile
  const raw = await readFile(endpointFile, 'utf8').catch((error) => {
    throw new Error(`无法读取 velar-hooks endpoint 文件 ${endpointFile}：${error.message}（app 是否在跑？）`)
  })
  const endpoint = JSON.parse(raw)
  if (!endpoint?.url || !endpoint?.token) throw new Error(`endpoint 文件无效：${endpointFile}`)
  return endpoint
}

async function httpJson(path, options = {}) {
  const endpoint = await resolveEndpoint()
  const response = await fetch(`${endpoint.url}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${endpoint.token}`, ...(options.headers ?? {}) },
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(`velar-hooks 请求失败 (${response.status})：${JSON.stringify(body)}`)
  return body
}

/** 发一条 hook 命令，返回 { ok, status, data, error }。 */
export function command(payload) {
  return httpJson('/v1/hooks/commands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'agent-lab', ...payload }),
  })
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
 * 长轮询等目标会话空闲/待确认/待输入；auto-approve 时自动放行工具确认，直到真正空闲或超时。
 *
 * 竞态防护（关键）：send/start 之后内核短暂 running=false（agent 还没起跑），此时不能误判空闲。
 * 先在启动宽限期内等到「见过 running=true」或「已有确认/输入等待」或「transcript 出现 assistant
 * 消息」，才进入等空闲阶段——否则空转返回抓空 transcript。
 */
export async function waitIdle(
  sessionId,
  {
    timeoutMs = 240_000,
    autoApprove = true,
    rejectConfirmations = false,
    pollMs = 2_500,
    startupGraceMs = 20_000,
  } = {}
) {
  const deadline = Date.now() + timeoutMs
  const startupDeadline = Date.now() + startupGraceMs
  let last = null
  let sawRunning = false
  let rejectedConfirmation = false

  while (Date.now() < deadline) {
    const res = await command({ kind: 'get_runtime_status', sessionId })
    last = res?.data ?? null
    const running = !!last?.running
    const pendingConfirmation = !!last?.hasPendingConfirmation
    const pendingInput = !!last?.hasPendingInput
    if (running) sawRunning = true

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
      // 启动宽限内还没见过 running：可能 agent 尚未起跑，继续等，别过早收工。
      if (!sawRunning && Date.now() < startupDeadline) {
        await sleep(pollMs)
        continue
      }
      return { status: last, timedOut: false }
    }
    await sleep(pollMs)
  }
  return { status: last, timedOut: true }
}
