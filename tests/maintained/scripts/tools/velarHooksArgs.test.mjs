import assert from 'node:assert/strict'
import test from 'node:test'

import {
  parseHookFlags,
  validateHookChoiceFlag,
} from '../../../../scripts/tools/velar-hooks-args.mjs'

test('boolean send flags do not consume the task message', () => {
  assert.deepEqual(
    parseHookFlags([
      '--session',
      'browser-session',
      '--model',
      'pro',
      '--no-goal-mode',
      'inspect the current page',
    ]),
    {
      flags: {
        session: 'browser-session',
        model: 'pro',
        'no-goal-mode': true,
      },
      rest: ['inspect the current page'],
    }
  )
})

test('boolean command flags do not consume the positional message', () => {
  assert.deepEqual(parseHookFlags(['say', '--no-repeat', 'hello from Codex']), {
    flags: { 'no-repeat': true },
    rest: ['say', 'hello from Codex'],
  })
})

test('explicit boolean values and inline values remain supported', () => {
  assert.deepEqual(
    parseHookFlags(['--goal-mode=false', '--full', 'true', '--timeout-ms=5000', 'task']),
    {
      flags: {
        'goal-mode': 'false',
        full: 'true',
        'timeout-ms': '5000',
      },
      rest: ['task'],
    }
  )
})

test('double dash makes every following token positional', () => {
  assert.deepEqual(parseHookFlags(['--session', 's1', '--', '--literal', 'message']), {
    flags: { session: 's1' },
    rest: ['--literal', 'message'],
  })
})

test('choice flags reject stale values before a hook request is sent', () => {
  assert.equal(
    validateHookChoiceFlag({ 'run-profile': 'compact' }, 'run-profile', [
      'compact',
      'balanced',
      'expanded',
      'auto',
    ]),
    'compact'
  )
  assert.throws(
    () =>
      validateHookChoiceFlag({ 'run-profile': 'tiny' }, 'run-profile', [
        'compact',
        'balanced',
        'expanded',
        'auto',
      ]),
    /--run-profile must be one of: compact, balanced, expanded, auto\. Received: tiny/
  )
})
