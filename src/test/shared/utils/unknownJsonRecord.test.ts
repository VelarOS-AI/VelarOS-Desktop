import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { readFirstString } from '@velaros/core/utils/unknownJsonRecord'

import '../../../shared/extensions'

test('readFirstString returns the first trimmed non-blank string scalar', () => {
  assert.equal(
    readFirstString(undefined, null, 42, '   ', '  path/to/file.ts  '),
    'path/to/file.ts'
  )
  assert.equal(readFirstString(false, [], {}, '   '), null)
})
