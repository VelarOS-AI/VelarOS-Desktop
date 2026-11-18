import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { test } from 'node:test'

import { resolveDataRoot } from '../../../../src/main/domain/rules/StorageRules'
import {
  configureInstalledDataRoot,
  readInstalledDataRoot,
  removeInstalledUserData,
} from '../../../../src/main/infrastructure/storage/InstalledDataLocation'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'desktop-install-data-'))
  return {
    root,
    defaults: join(root, 'roaming', 'Desktop'),
    program: join(root, 'program'),
    custom: join(root, '数据 目录'),
    dispose: () => rmSync(root, { recursive: true, force: true }),
  }
}

void test('installation stores a Unicode location and reinstalls retain that selection; explicit overrides do not read it', () => {
  const f = fixture()
  try {
    assert.equal(readInstalledDataRoot(f.defaults), null)
    assert.equal(configureInstalledDataRoot(f.defaults, f.program, f.custom), f.custom)
    assert.equal(readInstalledDataRoot(f.defaults), f.custom)
    assert.equal(configureInstalledDataRoot(f.defaults, f.program), f.custom)
    assert.equal(readFileSync(join(f.defaults, 'data-root.path')).readUInt16LE(0), 0xfeff)
    let reads = 0
    const input = {
      argv: [],
      env: {},
      cwd: f.root,
      platformDefault: f.defaults,
      installedDataRoot: () => {
        reads++
        return f.custom
      },
    }
    assert.equal(
      resolveDataRoot({ ...input, argv: ['--data-root=isolated'] }),
      join(f.root, 'isolated')
    )
    assert.equal(
      resolveDataRoot({ ...input, env: { VELAROS_DATA_ROOT: 'env' } }),
      join(f.root, 'env')
    )
    assert.equal(reads, 0)
    assert.equal(resolveDataRoot(input), f.custom)
    assert.equal(reads, 1)
  } finally {
    f.dispose()
  }
})

void test('installation rejects a volume root, program overlap and a nonempty unrelated directory without changing its files', () => {
  const f = fixture()
  try {
    mkdirSync(f.custom)
    writeFileSync(join(f.custom, 'private.txt'), 'keep')
    for (const path of [parse(f.root).root, f.program, join(f.program, 'data'), f.root, f.custom]) {
      assert.throws(() => configureInstalledDataRoot(f.defaults, f.program, path), {
        code: 'VALIDATION',
      })
    }
    assert.deepEqual(readdirSync(f.custom), ['private.txt'])
    assert.equal(existsSync(f.defaults), false)
  } finally {
    f.dispose()
  }
})

void test('explicit cleanup removes app data and location while retaining unrelated custom-folder files and link targets', () => {
  const f = fixture()
  try {
    configureInstalledDataRoot(f.defaults, f.program, f.custom)
    const external = join(f.root, 'external')
    mkdirSync(external)
    writeFileSync(join(external, 'sentinel'), 'keep')
    symlinkSync(
      external,
      join(f.custom, 'storage'),
      process.platform === 'win32' ? 'junction' : 'dir'
    )
    mkdirSync(join(f.custom, 'config'))
    mkdirSync(join(f.custom, 'features'))
    writeFileSync(join(f.custom, 'config', 'settings.json'), '{}')
    writeFileSync(join(f.custom, 'unrelated.txt'), 'keep')
    removeInstalledUserData(f.defaults)
    assert.equal(existsSync(f.defaults), false)
    assert.deepEqual(readdirSync(f.custom), ['unrelated.txt'])
    assert.equal(readFileSync(join(external, 'sentinel'), 'utf8'), 'keep')
  } finally {
    f.dispose()
  }
})

void test('default data can be explicitly cleared, while an unowned or linked root cannot be deleted', () => {
  const f = fixture()
  try {
    mkdirSync(f.defaults, { recursive: true })
    writeFileSync(join(f.defaults, 'settings'), 'keep')
    assert.throws(() => removeInstalledUserData(f.defaults), { code: 'FORBIDDEN' })
    configureInstalledDataRoot(f.defaults, f.program)
    removeInstalledUserData(f.defaults)
    assert.equal(existsSync(f.defaults), false)
    mkdirSync(f.custom)
    symlinkSync(f.custom, f.defaults, process.platform === 'win32' ? 'junction' : 'dir')
    assert.throws(() => configureInstalledDataRoot(f.defaults, f.program), { code: 'VALIDATION' })
  } finally {
    f.dispose()
  }
})
