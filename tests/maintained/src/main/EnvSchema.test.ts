import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { env } from '../../../../apps/desktop/src/main/EnvSchema'

void describe('main process environment', () => {
  void test('uses the production VelarOS Cloud endpoint when no override is configured', () => {
    const original = process.env.VELAROS_CLOUD_URL
    try {
      delete process.env.VELAROS_CLOUD_URL
      assert.equal(env.VELAROS_CLOUD_URL, 'https://8.152.209.233/api')

      process.env.VELAROS_CLOUD_URL = '   '
      assert.equal(env.VELAROS_CLOUD_URL, 'https://8.152.209.233/api')

      process.env.VELAROS_CLOUD_URL = '  http://127.0.0.1:4410  '
      assert.equal(env.VELAROS_CLOUD_URL, 'http://127.0.0.1:4410')
    } finally {
      if (original === undefined) delete process.env.VELAROS_CLOUD_URL
      else process.env.VELAROS_CLOUD_URL = original
    }
  })
})
