#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DefaultEndpointFile = join(tmpdir(), 'velaros-hooks-endpoint.json')

function printUsage() {
  console.log(`Velar Hooks CLI

Usage:
  node scripts/velar-hooks.mjs events [--after N] [--session ID] [--workspace-context ID] [--kind KIND]
  node scripts/velar-hooks.mjs send --session ID [--workspace-context ID] [--workspace-root PATH] <message>
  node scripts/velar-hooks.mjs guide --session ID [--workspace-context ID] <message>
  node scripts/velar-hooks.mjs abort --session ID [--workspace-context ID] [reason]
  node scripts/velar-hooks.mjs approve --session ID [--workspace-context ID]          # 批准待确认的工具调用
  node scripts/velar-hooks.mjs reject --session ID [--workspace-context ID] [reason]  # 拒绝待确认的工具调用
  node scripts/velar-hooks.mjs runtime --session ID [--workspace-context ID]          # 实时运行态（running/待确认/待输入/排队/后台job）
  node scripts/velar-hooks.mjs follow --session ID [--timeout S] [--interval S] [--auto-approve]  # 实时监督循环
  node scripts/velar-hooks.mjs status --session ID [--workspace-context ID]
  node scripts/velar-hooks.mjs transcript --session ID [--limit N]
  node scripts/velar-hooks.mjs debug --session ID [--limit N]   # providerTurns（调试面板下载等价）

Environment:
  VELAR_HOOKS_ENDPOINT_FILE  Endpoint JSON file path. Defaults to ${DefaultEndpointFile}
  VELAR_HOOKS_URL            Override hook server URL.
  VELAR_HOOKS_TOKEN          Override hook token.
`)
}

function parseFlags(args) {
  const flags = {}
  const rest = []
  for (let index = 0; index < args.length; index += 1) {
    const item = args[index]
    if (!item.startsWith('--')) {
      rest.push(item)
      continue
    }
    const key = item.slice(2)
    const next = args[index + 1]
    if (!next || next.startsWith('--')) {
      flags[key] = true
      continue
    }
    flags[key] = next
    index += 1
  }
  return { flags, rest }
}

async function resolveEndpoint() {
  if (process.env.VELAR_HOOKS_URL && process.env.VELAR_HOOKS_TOKEN) {
    return {
      url: process.env.VELAR_HOOKS_URL,
      token: process.env.VELAR_HOOKS_TOKEN,
    }
  }

  const endpointFile = process.env.VELAR_HOOKS_ENDPOINT_FILE || DefaultEndpointFile
  const raw = await readFile(endpointFile, 'utf8').catch((error) => {
    throw new Error(`Unable to read Velar hooks endpoint file at ${endpointFile}: ${error.message}`)
  })
  const endpoint = JSON.parse(raw)
  if (!endpoint?.url || !endpoint?.token) {
    throw new Error(`Invalid Velar hooks endpoint file at ${endpointFile}.`)
  }
  return endpoint
}

async function request(path, options = {}) {
  const endpoint = await resolveEndpoint()
  const response = await fetch(`${endpoint.url}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${endpoint.token}`,
      ...(options.headers ?? {}),
    },
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(`Velar hooks request failed (${response.status}): ${JSON.stringify(body)}`)
  }
  return body
}

function requireFlag(flags, name) {
  const value = flags[name]
  if (typeof value === 'string' && value.trim()) return value.trim()
  throw new Error(`--${name} is required.`)
}

function optionalFlag(flags, name) {
  const value = flags[name]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function buildScopedCommand(kind, flags, message) {
  return {
    kind,
    source: 'codex',
    sessionId: requireFlag(flags, 'session'),
    workspaceContextId: optionalFlag(flags, 'workspace-context'),
    ...(message ? { message } : {}),
  }
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (!command || command === '--help' || command === '-h') {
    printUsage()
    return
  }

  const { flags, rest } = parseFlags(args)
  if (command === 'events') {
    const query = new URLSearchParams()
    if (optionalFlag(flags, 'after')) query.set('afterSequence', optionalFlag(flags, 'after'))
    if (optionalFlag(flags, 'session')) query.set('sessionId', optionalFlag(flags, 'session'))
    if (optionalFlag(flags, 'workspace-context')) {
      query.set('workspaceContextId', optionalFlag(flags, 'workspace-context'))
    }
    if (optionalFlag(flags, 'kind')) query.set('kinds', optionalFlag(flags, 'kind'))
    console.log(JSON.stringify(await request(`/v1/hooks/events?${query.toString()}`), null, 2))
    return
  }

  if (command === 'send') {
    const message = rest.join(' ').trim()
    if (!message) throw new Error('message is required.')
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...buildScopedCommand('send_task', flags, message),
            workspaceRoot: optionalFlag(flags, 'workspace-root'),
          }),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'guide') {
    const message = rest.join(' ').trim()
    if (!message) throw new Error('message is required.')
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildScopedCommand('provide_guidance', flags, message)),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'abort') {
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...buildScopedCommand('abort_session', flags),
            reason: rest.join(' ').trim() || undefined,
          }),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'approve' || command === 'reject') {
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...buildScopedCommand('resolve_confirmation', flags),
            approved: command === 'approve',
            rejectionMessage:
              command === 'reject' ? rest.join(' ').trim() || undefined : undefined,
          }),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'runtime') {
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildScopedCommand('get_runtime_status', flags)),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'follow') {
    const sessionId = requireFlag(flags, 'session')
    const workspaceContextId = optionalFlag(flags, 'workspace-context')
    const timeoutMs = (Number(optionalFlag(flags, 'timeout')) || 180) * 1000
    const pollMs = (Number(optionalFlag(flags, 'interval')) || 2) * 1000
    const autoApprove = flags['auto-approve'] === true
    const scoped = { source: 'codex', sessionId, workspaceContextId }
    const post = (kind, extra = {}) =>
      request('/v1/hooks/commands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...scoped, kind, ...extra }),
      }).catch(() => null)
    const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`)

    const started = Date.now()
    let lastSeq = Number(optionalFlag(flags, 'after')) || 0
    let lastStatus = ''
    let idle = 0
    let sawActivity = false
    log(`follow session=${sessionId}${autoApprove ? ' auto-approve' : ''} timeout=${timeoutMs / 1000}s`)
    while (Date.now() - started < timeoutMs) {
      const q = new URLSearchParams({ afterSequence: String(lastSeq), sessionId })
      if (workspaceContextId) q.set('workspaceContextId', workspaceContextId)
      const ev = await request(`/v1/hooks/events?${q.toString()}`).catch(() => null)
      let think = 0
      let out = 0
      let agentEvents = 0
      for (const e of ev?.events ?? []) {
        lastSeq = Math.max(lastSeq, e.sequence)
        const p = e.payload ?? {}
        // command.* 是 follow 自身 poll 产生的噪音，跳过、不计入活动。
        if (e.kind.startsWith('command.')) continue
        agentEvents += 1
        if (e.kind === 'execution.agent' && p.type === 'reasoning-delta') think += p.textLength || 0
        else if (e.kind === 'execution.agent' && p.type === 'text-delta') out += p.textLength || 0
        else if (e.kind === 'execution.agent' && p.type) log(`· agent/${p.type}`)
        else if (e.kind !== 'session.saved' && e.kind !== 'execution.debug') log(`· ${e.kind}`)
      }
      if (agentEvents > 0) sawActivity = true
      if (think) log(`· thinking +${think}c`)
      if (out) log(`· output +${out}c`)

      const st = await post('get_runtime_status')
      const s = st?.data ?? {}
      const sj = JSON.stringify(s)
      if (sj !== lastStatus) {
        log(
          `status running=${s.running} confirm=${s.hasPendingConfirmation} input=${s.hasPendingInput} queued=${s.queuedInputs} jobs=${s.backgroundJobs}`
        )
        lastStatus = sj
      }
      if (s.hasPendingConfirmation) {
        if (autoApprove) {
          await post('resolve_confirmation', { approved: true })
          log('⏵ auto-approved pending confirmation')
        } else {
          log(`⏸ PENDING CONFIRMATION — approve: node scripts/velar-hooks.mjs approve --session ${sessionId}`)
        }
      }
      if (s.running) sawActivity = true
      // 只有「已见过真实活动」后，running 转 false 且无待处理交互、且本轮无新活动事件，才算结束。
      // 否则任务刚启动（execution 尚未标记 running）会被误判 idle 提前退出。
      if (sawActivity && !s.running && !s.hasPendingConfirmation && !s.hasPendingInput && agentEvents === 0) {
        idle += 1
        if (idle >= 3) {
          log('session idle — follow done')
          break
        }
      } else {
        idle = 0
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs))
    }
    return
  }

  if (command === 'status') {
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildScopedCommand('get_status', flags)),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'transcript' || command === 'debug') {
    const kind = command === 'debug' ? 'get_debug' : 'get_transcript'
    const limitFlag = optionalFlag(flags, 'limit')
    const limit = limitFlag ? Number(limitFlag) : undefined
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...buildScopedCommand(kind, flags),
            ...(Number.isFinite(limit) ? { limit } : {}),
          }),
        }),
        null,
        2
      )
    )
    return
  }

  throw new Error(`Unknown command: ${command}`)
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
