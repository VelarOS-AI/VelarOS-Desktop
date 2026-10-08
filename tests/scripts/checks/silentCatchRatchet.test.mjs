import assert from 'node:assert/strict'
import { test } from 'node:test'

import { countEscapeHatches } from '../../../scripts/checks/silentCatchRatchet.mjs'

test('counts real empty catches, empty fallbacks and explicit suppression comments', () => {
  assert.deepEqual(
    countEscapeHatches(`
      try { run() } catch {}
      try { run() } catch (error) {}
      promise.catch(() => null)
      promise.catch(() => undefined)
      promise.catch(() => {})
      promise.catch(() => [])
      try { run() } catch {
        // arch-guard:silent-catch-ok optional metadata
        return null
      }
      promise.catch(() => undefined /* arch-guard:silent-catch-ok best effort */)
      try { run() } catch {
        // arch-guard:silent-catch-ok optional response body
      }
    `),
    { emptyCatchBlock: 2, catchToEmptyValue: 4, escapeComment: 3 }
  )
})

test('ignores documentation, diagnostic strings, regular expressions and JSX text', () => {
  const source = [
    '// Example: try {} catch {}',
    '// 1) try {} /* arch-guard:silent-catch-ok */ catch {}',
    '/** Empty .catch(() => undefined) is reported. */',
    "const description = 'catch {} and .catch(() => [])'",
    "const marker = 'arch-guard:silent-catch-ok'",
    'const diagnostic = `Use // arch-guard:silent-catch-ok or fix .catch(() => {})`',
    'const pattern = /arch-guard:silent-catch-ok/',
    'const view = <pre>arch-guard:silent-catch-ok</pre>',
  ].join('\n')
  assert.deepEqual(countEscapeHatches(source, 'source.tsx'), {})
})

test('counts nested executable syntax once and retains handled catches', () => {
  const source = [
    'promise.catch(() => recover(other.catch(() => null)))',
    'const message = `value: ${other.catch(() => undefined)}`',
    'try { run() } catch (error) { try { recover() } catch {} }',
    'promise.catch((error) => { throw error })',
    'try { run() } catch (error) { report(error) }',
  ].join('\n')
  assert.deepEqual(countEscapeHatches(source), { catchToEmptyValue: 2, emptyCatchBlock: 1 })
})
