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
