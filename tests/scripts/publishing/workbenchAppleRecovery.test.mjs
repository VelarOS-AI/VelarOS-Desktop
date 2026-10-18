// 用途：直接执行发布工作流里的 Apple 票据恢复代码，验证有限重试和不可放行的失败。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const workflow = await readFile(
  new URL('../../../.github/workflows/release-workbench.yml', import.meta.url),
  'utf8'
)
const recoveryModule = workflow.match(
  /\/\/ BEGIN WORKBENCH APPLE RECOVERY\r?\n([\s\S]*?)\/\/ END WORKBENCH APPLE RECOVERY/u
)
assert.ok(recoveryModule, 'workflow must expose the Apple recovery module to its behavior tests')
const { isAppleConnectionLost, isAppleTicketCommand, executeAppleValidation } = await import(
  `data:text/javascript;base64,${Buffer.from(recoveryModule[1]).toString('base64')}`
)

const DmgPath = '/tmp/signed images/VelarOS-Workbench-0.4.7-mac-arm64.dmg'
const TicketEndpoint =
  'https://api.apple-cloudkit.com/database/1/com.apple.gk.ticket-delivery/production/public/records/lookup'
const ConnectionLost =
  `Error Domain=NSURLErrorDomain Code=-1005 "The network connection was lost."\n` +
  `NSErrorFailingURLStringKey=${TicketEndpoint}`

function ticketFailure(overrides = {}) {
  return Object.assign(new Error('stapler exited with 68'), {
    code: 68,
    stdout: '',
    stderr: ConnectionLost,
    ...overrides,
  })
}

test('recognizes only connection loss at the Apple ticket endpoint', () => {
  assert.equal(isAppleConnectionLost(ConnectionLost), true)
  for (const message of [
    undefined,
    new Error(ConnectionLost),
    '',
    'The network connection was lost.',
    ConnectionLost.replace('NSURLErrorDomain', 'kCFErrorDomainCFNetwork'),
    ConnectionLost.replace('Code=-1005', 'Code=-10050'),
    ConnectionLost.replace(TicketEndpoint, 'https://example.test/records/lookup'),
    ConnectionLost.replace('Code=-1005', 'Code=-1001'),
  ]) {
    assert.equal(isAppleConnectionLost(message), false)
  }
})

test('only staple and validate commands can enter ticket recovery', () => {
  assert.equal(isAppleTicketCommand('xcrun', ['stapler', 'staple', '-v', DmgPath]), true)
  assert.equal(isAppleTicketCommand('xcrun', ['stapler', 'validate', DmgPath]), true)
  for (const args of [
    [],
    ['stapler'],
    ['stapler', 'unknown', DmgPath],
    ['notarytool', 'submit', DmgPath, '--wait'],
    ['notarytool', 'info', 'test-submission'],
    ['--find', 'stapler'],
  ]) {
    assert.equal(isAppleTicketCommand('xcrun', args), false)
  }
  for (const command of ['spctl', '/usr/bin/xcrun', '/tmp/xcrun']) {
    assert.equal(isAppleTicketCommand(command, ['stapler', 'validate', DmgPath]), false)
  }
})

for (const operation of ['staple', 'validate']) {
  test(`${operation} retries ticket connection loss and keeps the image path and process bounds`, async (t) => {
    t.mock.method(console, 'warn', () => {})
    const calls = []
    const waits = []
    const args = ['stapler', operation, DmgPath]
    await executeAppleValidation('xcrun', args, {
      execute: async (command, receivedArgs, options) => {
        calls.push({ command, args: [...receivedArgs], options })
        if (calls.length === 1) throw ticketFailure()
        if (calls.length === 2) throw ticketFailure({ stdout: ConnectionLost, stderr: '' })
        return { stdout: '', stderr: '' }
      },
      wait: async (milliseconds) => waits.push(milliseconds),
    })
    assert.deepEqual(
      calls,
      Array.from({ length: 3 }, () => ({
        command: 'xcrun',
        args,
        options: { timeout: 120_000, maxBuffer: 1_048_576 },
      }))
    )
    assert.deepEqual(waits, [15_000, 30_000])
  })

  test(`${operation} stops after three attempts and preserves the final command error`, async (t) => {
    t.mock.method(console, 'warn', () => {})
    const failures = [ticketFailure(), ticketFailure(), ticketFailure()]
    const waits = []
    let attempts = 0
    await assert.rejects(
      executeAppleValidation('xcrun', ['stapler', operation, DmgPath], {
        execute: async () => {
          throw failures[attempts++]
        },
        wait: async (milliseconds) => waits.push(milliseconds),
      }),
      (error) => error === failures[2]
    )
    assert.equal(attempts, 3)
    assert.deepEqual(waits, [15_000, 30_000])
  })
}

test('successful validation does not wait or run an extra command', async () => {
  let attempts = 0
  await executeAppleValidation('xcrun', ['stapler', 'validate', DmgPath], {
    execute: async () => {
      attempts += 1
      return { stdout: '', stderr: '' }
    },
    wait: async () => assert.fail('successful validation must not wait'),
  })
  assert.equal(attempts, 1)
})

for (const [reason, command, args, failure] of [
  ['Gatekeeper rejection', 'spctl', ['--assess', '--type', 'open', DmgPath], ticketFailure()],
  ['another xcrun tool', 'xcrun', ['notarytool', 'info'], ticketFailure()],
  ['another stapler operation', 'xcrun', ['stapler', 'unknown', DmgPath], ticketFailure()],
  ['another exit code', 'xcrun', ['stapler', 'validate', DmgPath], ticketFailure({ code: 65 })],
  [
    'non-network validation error',
    'xcrun',
    ['stapler', 'validate', DmgPath],
    ticketFailure({ stderr: 'Ticket is invalid' }),
  ],
  [
    'another error domain',
    'xcrun',
    ['stapler', 'validate', DmgPath],
    ticketFailure({
      stderr: ConnectionLost.replace('NSURLErrorDomain', 'kCFErrorDomainCFNetwork'),
    }),
  ],
  [
    'process timeout',
    'xcrun',
    ['stapler', 'validate', DmgPath],
    ticketFailure({ code: 'ETIMEDOUT', killed: true }),
  ],
  [
    'output limit',
    'xcrun',
    ['stapler', 'validate', DmgPath],
    ticketFailure({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }),
  ],
]) {
  test(`${reason} fails immediately without consuming retry attempts`, async () => {
    let attempts = 0
    await assert.rejects(
      executeAppleValidation(command, args, {
        execute: async () => {
          attempts += 1
          throw failure
        },
        wait: async () => assert.fail('this failure must not be retried'),
      }),
      (error) => error === failure
    )
    assert.equal(attempts, 1)
  })
}
