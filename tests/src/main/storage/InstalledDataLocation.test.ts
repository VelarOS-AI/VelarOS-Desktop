import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { resolveDataRoot } from '../../../../src/main/domain/rules/StorageRules'
import {
  prepareInstalledDataRoot,
  removeInstalledUserData,
} from '../../../../src/main/infrastructure/storage/InstalledDataLocation'

void test('explicit overrides bypass installation storage; the default keeps data beside the executable', () => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-install-data-'))
  const program = join(root, '程序 安装')
  const data = join(program, 'data')
  try {
    const input = {
      argv: [],
      env: {},
      cwd: root,
      platformDefault: () => prepareInstalledDataRoot(program),
    }
    assert.equal(
      resolveDataRoot({ ...input, argv: ['--data-root=isolated'] }),
      join(root, 'isolated')
    )
    assert.equal(
      resolveDataRoot({ ...input, env: { VELAROS_DATA_ROOT: 'env' } }),
      join(root, 'env')
    )
    assert.equal(existsSync(program), false)
    assert.equal(resolveDataRoot(input), data)
    writeFileSync(join(data, 'settings.json'), '{}')
    assert.equal(prepareInstalledDataRoot(program), data)
    assert.equal(readFileSync(join(data, 'settings.json'), 'utf8'), '{}')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('data cleanup requires the ownership marker and does not follow directory links', () => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-install-cleanup-'))
  const program = join(root, 'program')
  const data = join(program, 'data')
  const external = join(root, 'external')
  const linkType = process.platform === 'win32' ? 'junction' : 'dir'
  try {
    mkdirSync(data, { recursive: true })
    mkdirSync(external)
    writeFileSync(join(external, 'sentinel'), 'keep')
    writeFileSync(join(data, 'unrelated.txt'), 'keep')
    assert.throws(() => prepareInstalledDataRoot(program), { code: 'VALIDATION' })
    assert.throws(() => removeInstalledUserData(program), { code: 'FORBIDDEN' })
    assert.equal(readFileSync(join(data, 'unrelated.txt'), 'utf8'), 'keep')
    rmSync(join(data, 'unrelated.txt'))

    prepareInstalledDataRoot(program)
    symlinkSync(external, join(data, 'storage'), linkType)
    removeInstalledUserData(program)
    assert.equal(existsSync(data), false)
    symlinkSync(external, data, linkType)
    assert.throws(() => prepareInstalledDataRoot(program), { code: 'VALIDATION' })
    assert.throws(() => removeInstalledUserData(program), { code: 'FORBIDDEN' })
    assert.equal(readFileSync(join(external, 'sentinel'), 'utf8'), 'keep')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
