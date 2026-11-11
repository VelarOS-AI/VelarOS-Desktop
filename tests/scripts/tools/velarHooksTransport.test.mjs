import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

function runCli(mock, args = ['ping']) {
  const preload = `data:text/javascript;base64,${Buffer.from(mock).toString('base64')}`
  return spawnSync(
    process.execPath,
    ['--import', preload, 'scripts/tools/velar-hooks.mjs', ...args],
    {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
      env: {
        ...process.env,
        VELAR_HOOKS_URL: 'http://127.0.0.1:48741',
        VELAR_HOOKS_TOKEN: 'transport-test',
      },
    }
  )
}

for (const code of ['EADDRINUSE', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']) {
  test(`connection failure preserves ${code} without claiming login is required`, () => {
    const result = runCli(
      `globalThis.fetch = async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('private request content'), { code: '${code}' }) }) }`
    )
    assert.equal(result.status, 1)
    assert.match(result.stderr, new RegExp(code))
    assert.doesNotMatch(result.stderr, /登录|private request content|transport-test/)
  })
}

test('stream connection failure uses the same transport diagnosis', () => {
  const result = runCli(
    "globalThis.fetch = async () => { throw new TypeError('fetch failed', { cause: { code: 'EADDRINUSE' } }) }",
    ['stream', '--session', 'transport-test', '--timeout-ms', '60000']
  )
  assert.equal(result.status, 1)
  assert.match(result.stderr, /EADDRINUSE/)
  assert.doesNotMatch(result.stderr, /登录/)
})

test('server authentication rejection still requests login', () => {
  const result = runCli(
    "globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 'LOGIN_REQUIRED' } }), { status: 423 })"
  )
  assert.equal(result.status, 1)
  assert.match(result.stderr, /请先登录 VelarOS/)
  assert.doesNotMatch(result.stderr, /连接失败/)
})

test('server token rejection remains distinct from account login', () => {
  const result = runCli(
    "globalThis.fetch = async () => new Response(JSON.stringify({ ok: false, error: 'unauthorized' }), { status: 401 })"
  )
  assert.equal(result.status, 1)
  assert.match(result.stderr, /request failed \(401\)/)
  assert.doesNotMatch(result.stderr, /请先登录|transport-test/)
})

test('send uses base sessions and rejects unknown resource flags before transport', () => {
  for (const flag of ['space', 'workspace-root', 'browser-site']) {
    const result = runCli("globalThis.fetch=async()=>{throw new Error('transport must not run')}", [
      'send',
      '--session',
      'session',
      `--${flag}`,
      'value',
      'work',
    ])
    assert.equal(result.status, 1)
    assert.match(result.stderr, new RegExp(`--${flag}`))
    assert.doesNotMatch(result.stderr, /transport must not run/)
  }
  const result = runCli(
    'globalThis.fetch=async(_url,options)=>new Response(JSON.stringify({ok:true,data:JSON.parse(options.body)}))',
    ['send', '--session', 'session', '--folder', 'folder', 'work']
  )
  assert.equal(result.status, 0, result.stderr)
  const command = JSON.parse(result.stdout).data
  assert.equal(command.sessionId, 'session')
  assert.equal(command.folderId, 'folder')
  assert.equal(Object.hasOwn(command, 'space'), false)
  assert.equal(Object.hasOwn(command, 'workspaceRoot'), false)
  assert.equal(Object.hasOwn(command, 'browserSiteUrl'), false)
})

test('bare and explicit true flags preserve background dispatch and auto approval', () => {
  for (const spelling of ['bare', 'explicit']) {
    const background = spelling === 'bare' ? '--background' : '--background=true'
    const sent = runCli(
      `globalThis.fetch = async (_url, options) => new Response(JSON.stringify({ ok: true, data: JSON.parse(options.body) }))`,
      ['send', '--session', 'fixture-session', background, 'inspect this fixture']
    )
    assert.equal(sent.status, 0, sent.stderr)
    const command = JSON.parse(sent.stdout).data
    assert.equal(command.activate, false)
    assert.equal(command.message, 'inspect this fixture')

    const autoApprove = spelling === 'bare' ? '--auto-approve' : '--auto-approve=true'
    const followed = runCli(
      `
        let pending = true
        let firstEvents = true
        const json = body => new Response(JSON.stringify(body))
        globalThis.fetch = async (url, options) => {
          if (url.includes('/v1/hooks/events?')) {
            const events = firstEvents ? [{ sequence: 1, kind: 'execution.state', payload: { kind: 'running' } }] : []
            firstEvents = false
            return json({ events })
          }
          const command = JSON.parse(options.body)
          if (command.kind === 'resolve_confirmation') {
            if (command.confirmationId !== 'current-card' || command.approved !== true)
              throw new Error('Wrong approval identity')
            pending = false
            return json({ ok: true, data: { resolved: true } })
          }
          if (command.kind !== 'get_runtime_status') throw new Error('Unexpected command')
          return json({ ok: true, data: {
            running: false, hasPendingConfirmation: pending, hasPendingInput: false, queuedInputs: 0,
            pendingConfirmation: { confirmationId: 'current-card', cardKind: 'confirmation' },
          } })
        }
      `,
      [
        'follow',
        '--session',
        'fixture-session',
        autoApprove,
        '--timeout',
        '1',
        '--interval',
        '0.001',
      ]
    )
    assert.equal(followed.status, 0, followed.stderr)
    assert.equal((followed.stdout.match(/auto-approved pending/g) ?? []).length, 1)
    assert.match(followed.stdout, /session idle — follow done/)
    assert.doesNotMatch(followed.stdout + followed.stderr, /transport-test/)
  }
})

test('stream terminal return cancels its reader and releases the timeout', () => {
  const result = runCli(
    `
      let cancelled = 0
      let released = 0
      let reads = 0
      globalThis.fetch = async () => ({ ok: true, status: 200, body: { getReader: () => ({
        async read() {
          if (reads++) throw new Error('Read continued after terminal event')
          return { done: false, value: new TextEncoder().encode('data: ' + JSON.stringify({
            type: 'event', hookKind: 'execution.state', payload: { kind: 'done' },
          }) + '\\n\\n') }
        },
        async cancel() { cancelled++ },
        releaseLock() { released++ },
      }) } })
      process.on('exit', () => console.log(JSON.stringify({ cancelled, released })))
    `,
    ['stream', '--session', 'fixture-session', '--timeout-ms', '60000']
  )
  assert.equal(result.status, 0, result.stderr || result.error?.message)
  const lines = result.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(lines[0].payload.kind, 'done')
  assert.deepEqual(lines[1], { cancelled: 1, released: 1 })
  assert.doesNotMatch(result.stdout + result.stderr, /transport-test/)
})

test('follow never converts failed event, status or approval requests into completion', () => {
  for (const stage of ['events-http', 'runtime-command', 'approval-http', 'approval-command']) {
    const result = runCli(
      `
        const stage = ${JSON.stringify(stage)}
        let poll = 0
        const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
        const rejected = () => json({ ok: false, error: { code: 'TEST_COMMAND_REJECTED', message: 'Current request rejected' } })
        globalThis.fetch = async (url, options) => {
          if (url.includes('/v1/hooks/events?')) {
            poll++
            if (stage === 'events-http' && poll > 1)
              return json({ error: { code: 'TEST_UNAVAILABLE' } }, 500)
            return json({ events: poll === 1 ? [{ sequence: 1, kind: 'execution.state', payload: { kind: 'running' } }] : [] })
          }
          const command = JSON.parse(options.body)
          if (command.kind === 'get_runtime_status') {
            if (stage === 'runtime-command' && poll > 1) return rejected()
            return json({ ok: true, data: {
              running: poll === 1 && !stage.startsWith('approval'), hasPendingConfirmation: stage.startsWith('approval'),
              hasPendingInput: false, queuedInputs: 0, pendingConfirmation: { confirmationId: 'current-card' },
            } })
          }
          if (command.kind === 'resolve_confirmation')
            return stage === 'approval-http' ? json({ error: { code: 'TEST_UNAVAILABLE' } }, 503) : rejected()
          throw new Error('Unexpected command')
        }
      `,
      [
        'follow',
        '--session',
        'fixture-session',
        '--auto-approve=true',
        '--timeout',
        '1',
        '--interval',
        '0.001',
      ]
    )
    assert.equal(result.status, 1, `${stage}: ${result.stdout}\n${result.stderr}`)
    assert.match(
      result.stderr,
      stage.endsWith('http') ? /request failed \(50[03]\)/ : /TEST_COMMAND_REJECTED/
    )
    assert.doesNotMatch(result.stdout, /session idle — follow done|auto-approved pending/)
    assert.doesNotMatch(result.stdout + result.stderr, /transport-test/)
  }
})

test('help describes real session targets without contacting hooks', () => {
  const result = runCli(
    "globalThis.fetch = async () => { throw new Error('Help must not contact Hooks') }",
    ['--help']
  )
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /--session 使用真实会话 id/)
  assert.match(result.stdout, /文件夹只用于整理，不作为执行目标/)
  assert.doesNotMatch(result.stdout, /activeMemberSessionId/)
})
