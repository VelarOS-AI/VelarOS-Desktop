import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EngineDriver } from '@agent-engines/main/runtime/EngineDriver'
import { CLAUDE_CODE_ENGINE } from '@agent-engines/main/runtime/descriptors'
import type { CliCommandRequest, CliCommandResult } from '@main/platform/domain/types/CliTypes'

const receipt: CliCommandResult = {
  executable: 'fixture',
  args: [],
  command: 'fixture',
  cwd: '/fixture',
  exitCode: 0,
  stdout: 'version',
  stderr: '',
  durationMs: 1,
  timedOut: false,
  aborted: false,
  truncated: false,
  signal: null,
  success: true,
  verification: { kind: 'unknown', status: 'passed', issues: [] },
}

void test('engine owns ordered version and authentication probes with their request configuration', async () => {
  const calls: CliCommandRequest[] = []
  const driver = new EngineDriver(CLAUDE_CODE_ENGINE, async (request) => {
    calls.push(request)
    return receipt
  })
  const result = await driver.probe()
  assert.equal(result.status, 'ready')
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0].args, CLAUDE_CODE_ENGINE.connector.probe?.versionArgs ?? ['--version'])
  assert.deepEqual(calls[1].args, CLAUDE_CODE_ENGINE.connector.probe?.authArgs)
  assert.equal(calls[0].timeoutMs, CLAUDE_CODE_ENGINE.connector.probe?.timeoutMs ?? 10_000)
})

for (const code of ['ENOENT', 'EACCES']) {
  void test(`probe distinguishes executable availability from ${code}`, async () => {
    const driver = new EngineDriver(CLAUDE_CODE_ENGINE, async () => {
      throw Object.assign(new Error(code), { code })
    })
    assert.equal((await driver.probe()).status, code === 'ENOENT' ? 'missing' : 'error')
  })
}

for (const condition of ['aborted', 'timedOut', 'cleanupIncomplete'] as const) {
  void test(`a zero exit code with ${condition} never triggers authentication`, async () => {
    let calls = 0
    const driver = new EngineDriver(CLAUDE_CODE_ENGINE, async () => {
      calls++
      return { ...receipt, [condition]: true }
    })
    const result = await driver.probe()
    assert.equal(result.status, 'error')
    assert.ok(result.error)
    assert.equal(calls, 1)
  })
}

void test('an installed CLI with a failed auth check offers authentication guidance', async () => {
  let calls = 0
  const driver = new EngineDriver(CLAUDE_CODE_ENGINE, async () =>
    ++calls === 1 ? receipt : { ...receipt, exitCode: 1, stderr: 'login required' }
  )
  const result = await driver.probe()
  assert.equal(result.status, 'unauthenticated')
  assert.equal(result.guidance?.action, 'auth')
})

for (const condition of ['aborted', 'timedOut', 'cleanupIncomplete'] as const) {
  void test(`login with ${condition} does not launch follow-up probes`, async () => {
    let calls = 0
    const driver = new EngineDriver(CLAUDE_CODE_ENGINE, async () => {
      calls++
      return { ...receipt, [condition]: true }
    })
    await assert.rejects(driver.login())
    assert.equal(calls, 1)
  })
}
