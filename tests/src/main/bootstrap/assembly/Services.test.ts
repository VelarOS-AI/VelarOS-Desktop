import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { mock } from 'bun:test'

import { AppError } from '@velaros-ai/velaros/core/error'

import { createTestModelProviderCollection } from '../../model/modelProviderFixture'

let configDirectory = ''
void mock.module('@main/bootstrap/assembly/SharedResources', () => ({
  dataRootSchemaGuard: { isWritable: () => true },
  storagePathService: { getConfigDir: () => configDirectory },
}))
const { assembleConfiguration } = await import('@main/bootstrap/assembly/Services')

void test('startup configuration failures carry the exact file and original cause to the native dialog boundary', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-config-assembly-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const providers = createTestModelProviderCollection()
  const scripts = { supportsProvider: () => true }
  for (const failure of ['syntax', 'io'] as const) {
    configDirectory = root
    if (failure === 'syntax') await writeFile(join(root, 'settings.json'), '{ broken')
    else {
      configDirectory = join(root, 'not-a-directory')
      await writeFile(configDirectory, 'file')
    }
    const path = join(configDirectory, 'settings.json')
    assert.throws(
      () => assembleConfiguration(providers, scripts, {}),
      (error) => {
        assert.ok(error instanceof AppError)
        assert.equal(error.context.configPath, path)
        assert.ok(error.cause instanceof Error)
        return true
      }
    )
  }
})
