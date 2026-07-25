import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  ProductManualEntries,
  searchProductManual,
} from '../../../../../apps/desktop/src/main/pet/ProductManual'

void test('Desktop product manual does not advertise an embedded Workbench page', () => {
  assert.equal(ProductManualEntries.some((entry) => entry.id === 'workbench'), false)
  assert.equal(
    ProductManualEntries.some((entry) => String(entry.location?.page) === 'workbench'),
    false
  )
  assert.deepEqual(searchProductManual('workbench'), [])
})
