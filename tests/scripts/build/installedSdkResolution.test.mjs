// 用途：验收当前安装图中每个工作区实际加载的 SDK 与正式声明及启动门禁一致。
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { assertInstalledVelarosPackageVersions } from '../../../scripts/build/linkedWorkspacePackages.mjs'

import { inspectInstalledSdkResolution } from './fixtures/installedSdkResolution.mjs'

test('every workspace resolves its declared SDKs to the current root installation', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  const rows = inspectInstalledSdkResolution(root)
  assert.ok(rows.length > 0)
  for (const row of rows) {
    assert.equal(
      row.manifestPath,
      realpathSync(resolve(root, 'node_modules', row.name, 'package.json')),
      `${row.owner} / ${row.name}`
    )
  }
  assert.doesNotThrow(() => assertInstalledVelarosPackageVersions(root))
})
