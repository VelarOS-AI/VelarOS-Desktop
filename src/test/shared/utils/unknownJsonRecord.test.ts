import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { readFirstString } from '@velaros/core/utils/unknownJsonRecord'

test('readFirstString returns the first trimmed non-blank string scalar', () => {
  assert.equal(
    readFirstString(undefined, null, 42, '   ', '  path/to/file.ts  '),
    'path/to/file.ts'
  )
  assert.equal(readFirstString(false, [], {}, '   '), null)
})
