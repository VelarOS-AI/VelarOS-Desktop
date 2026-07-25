import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import { resolveAutoScrollWheelDecision } from '../../../../../../apps/desktop/src/renderer/src/utils/dom/scrollBehavior.utils'

void describe('chat follow lock', () => {
  void test('cancels every wheel gesture while follow is locked without suspending auto-scroll', () => {
    assert.deepEqual(resolveAutoScrollWheelDecision(true, -120), {
      shouldPreventDefault: true,
      shouldSuspendAutoScroll: false,
    })
    assert.deepEqual(resolveAutoScrollWheelDecision(true, 120), {
      shouldPreventDefault: true,
      shouldSuspendAutoScroll: false,
    })
  })

  void test('restores the existing free-scroll behavior after follow is unlocked', () => {
    assert.deepEqual(resolveAutoScrollWheelDecision(false, -120), {
      shouldPreventDefault: false,
      shouldSuspendAutoScroll: true,
    })
    assert.deepEqual(resolveAutoScrollWheelDecision(false, 120), {
      shouldPreventDefault: false,
      shouldSuspendAutoScroll: false,
    })
  })

  void test('shares one visibility boundary with the jump controls', () => {
    const source = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/components/chat/conversation/layout/ChatScrollNavigator.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const visibilityGateIndex = source.indexOf('if (!navState.visible) return null')
    const jumpControlsIndex = source.indexOf('<div className={styles.rail}>')
    const followLockIndex = source.indexOf('<div className={styles.followLayer}>')

    assert.ok(visibilityGateIndex >= 0)
    assert.ok(jumpControlsIndex > visibilityGateIndex)
    assert.ok(followLockIndex > visibilityGateIndex)
    assert.equal(source.includes('{navState.visible && ('), false)
  })

  void test('collapses the jump controls and follow control as one narrow-width group', () => {
    const stylesheet = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/styles/components/chat/conversation/layout/ChatScrollNavigator.module.css',
        import.meta.url
      ),
      'utf8'
    )
    const narrowStyles = stylesheet.slice(
      stylesheet.indexOf('@container chat-conversation-body (max-width: 640px)')
    )

    assert.match(
      narrowStyles,
      /\.root\s*\{[^}]*opacity:\s*var\(--scroll-navigator-collapsed-opacity\);[^}]*transform:/s
    )
    assert.match(
      narrowStyles,
      /\.root:hover,\s*\.root:focus-within\s*\{[^}]*opacity:\s*1;[^}]*transform:/s
    )
    assert.match(
      narrowStyles,
      /\.root:not\(:hover\):not\(:focus-within\) \.rail,\s*\.root:not\(:hover\):not\(:focus-within\) \.followLayer/
    )
  })
})
