import assert from 'node:assert/strict'
import test from 'node:test'
import {
  analyzeCommandExecution,
  buildBackgroundCommandConfirmationMessage,
  isParallelCommandExecutionSafe,
} from '../../../main/tools/utils/CommandExecutionPolicyHelper'

test('analyzeCommandExecution marks dangerous commands for confirmation', () => {
  const plan = analyzeCommandExecution('sudo rm -rf /tmp/demo')

  assert.equal(plan.isDangerous, true)
  assert.equal(plan.shouldRequestConfirmation, true)
  assert.match(plan.dangerousReason ?? '', /sudo|高风险|提权/)
})

test('analyzeCommandExecution detects long-running background commands and ports', () => {
  const plan = analyzeCommandExecution('npm run dev -- --port 3000')
  const message = buildBackgroundCommandConfirmationMessage(
    'npm run dev -- --port 3000',
    plan,
    '当前工作区',
    true
  )

  assert.equal(plan.shouldStartInBackground, true)
  assert.equal(plan.shouldRequestConfirmation, true)
  assert.deepEqual(plan.ports, [3000])
  assert.match(message, /3000/)
  assert.match(message, /长期驻留/)
})

test('analyzeCommandExecution does not treat stderr redirection as a background operator', () => {
  const plan = analyzeCommandExecution('bun run typecheck:node 2>&1 | head -80')

  assert.equal(plan.shouldStartInBackground, false)
  assert.equal(plan.shouldRequestConfirmation, false)
  assert.equal(plan.reason, null)
})

test('analyzeCommandExecution still detects a standalone trailing background operator', () => {
  const plan = analyzeCommandExecution('echo ok > /tmp/velaros.log 2>&1 &')

  assert.equal(plan.shouldStartInBackground, true)
  assert.equal(plan.shouldRequestConfirmation, true)
  assert.match(plan.reason ?? '', /后台执行操作符/)
})

test('isParallelCommandExecutionSafe requires an explicit short safe command', () => {
  assert.equal(
    isParallelCommandExecutionSafe({
      command: 'bun run typecheck:node',
      parallel: true,
    }),
    true
  )
  assert.equal(
    isParallelCommandExecutionSafe({
      command: 'bun run typecheck:node',
    }),
    false
  )
  assert.equal(
    isParallelCommandExecutionSafe({
      command: 'npm run dev -- --port 3000',
      parallel: true,
    }),
    false
  )
  assert.equal(
    isParallelCommandExecutionSafe({
      command: 'sudo echo ok',
      parallel: true,
    }),
    false
  )
  assert.equal(
    isParallelCommandExecutionSafe({
      command: 'echo ok',
      background: true,
      parallel: true,
    }),
    false
  )
})
