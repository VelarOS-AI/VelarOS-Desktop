import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { velarosCodeStyleChecks } from '../../../packages/arch-guard-velaros/src/checks/code-style'
import { forbidDoubleAsAny } from '../../../packages/arch-guard-velaros/src/checks/code-style/forbidDoubleAsAny'
import { codeStyleChecks } from '../../../packages/arch-guard-velaros/src/checks/generic/code-style'

test('double-as-any check is opt-in, not part of default code-style bundles', () => {
  assert.equal(forbidDoubleAsAny.id, 'velaros/code-style/forbid-double-as-any')
  assert.equal(
    velarosCodeStyleChecks.some((check) => check.id === forbidDoubleAsAny.id),
    false
  )
  assert.equal(
    codeStyleChecks.some((check) => check.id === 'code-style/forbid-double-as-any'),
    false
  )
})
