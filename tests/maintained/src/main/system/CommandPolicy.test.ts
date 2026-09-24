import assert from 'node:assert/strict'
import { test } from 'node:test'

import { shellCommandPolicy } from '@velaros-ai/velaros/shell'
import { appendOutput, createOutputBuffer, normalizeTimeoutMs, summarizeCommandVerification, validateCommand } from '@main/platform/domain/rules/CommandsRules'

test('Desktop uses the current Shell policy and requires explicit authorization for dangerous commands', () => {
  assert.throws(() => validateCommand('  '), /不能为空/u)
  for (const command of ['git status', 'git reset --hard', 'rm -rf ./build', 'sudo reboot']) {
    if (shellCommandPolicy.analyze(command).isDangerous)
      assert.throws(() => validateCommand(command), /安全策略/u)
    else assert.equal(validateCommand(command), command)
    assert.equal(validateCommand(`  ${command}  `, true), command)
  }
})

test('invalid budgets cannot make capture or command timeouts unbounded', () => {
  for (const invalid of [NaN, Infinity, -Infinity]) {
    assert.equal(normalizeTimeoutMs(invalid), 60_000)
    assert.equal(createOutputBuffer(invalid).maxChars, 20_000)
  }
  assert.equal(normalizeTimeoutMs(500), 1_000)
  assert.equal(normalizeTimeoutMs(1e9), 600_000)
  const buffer = createOutputBuffer(2.7)
  appendOutput(buffer, '🙂尾')
  assert.equal(buffer.text, '尾')
  assert.equal(buffer.truncated, true)
})

test('verification preserves cancellation and incomplete-output status for Desktop journal consumers', () => {
  assert.equal(
    summarizeCommandVerification('bun test', '', 'error', true, false, false, true).status,
    'aborted'
  )
  const partial = summarizeCommandVerification('bun run typecheck', 'passed', '', false, true, true)
  assert.equal(partial.kind, 'typecheck')
  assert.equal(partial.status, 'unknown')
  assert.match(partial.issues[0]!, /truncated/u)
})
