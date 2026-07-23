import assert from 'node:assert/strict'
import { test } from 'node:test'

import { resolveDesktopUpdateChannel } from '../../../../../apps/desktop/src/main/updates/UpdateChannel'

void test('accepts only channels that the release build can embed', () => {
  assert.equal(resolveDesktopUpdateChannel('stable'), 'stable')
  assert.equal(resolveDesktopUpdateChannel('canary'), 'canary')
  assert.throws(() => resolveDesktopUpdateChannel('beta'), /无效更新通道/u)
  assert.throws(() => resolveDesktopUpdateChannel('preview'), /无效更新通道/u)
})
