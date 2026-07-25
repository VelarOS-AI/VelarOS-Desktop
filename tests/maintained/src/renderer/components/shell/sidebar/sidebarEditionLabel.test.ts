import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveSidebarEditionLabel } from '../../../../../../../apps/desktop/src/renderer/src/components/shell/sidebar/sidebarEditionLabel.pure'

void describe('sidebar edition label', () => {
  void test('development mode wins over the embedded release channel', () => {
    assert.equal(resolveSidebarEditionLabel(true, 'stable'), 'DEV')
    assert.equal(resolveSidebarEditionLabel(true, 'canary'), 'DEV')
  })

  void test('maps release channels to compact English labels', () => {
    assert.equal(resolveSidebarEditionLabel(false, 'stable'), 'STABLE')
    assert.equal(resolveSidebarEditionLabel(false, 'canary'), 'PREVIEW')
    assert.equal(resolveSidebarEditionLabel(false, 'beta'), 'TEST')
    assert.equal(resolveSidebarEditionLabel(false, 'test'), 'TEST')
  })
})
