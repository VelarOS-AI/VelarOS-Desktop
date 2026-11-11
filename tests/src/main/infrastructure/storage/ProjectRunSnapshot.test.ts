import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { ProjectRunSnapshot } from '@main/infrastructure/storage/ProjectRunSnapshot'

void test('实际净变化使用运行前文件基线，先前脏文件不会被重复归因', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-project-snapshot-'))
  try {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true })
    git('init')
    git('config', 'user.email', 'fixture@example.test')
    git('config', 'user.name', 'Fixture')
    await writeFile(join(root, 'a.txt'), 'committed\n')
    await writeFile(join(root, 'untouched.txt'), 'committed\n')
    await writeFile(join(root, 'delete.txt'), 'remove me\n')
    await writeFile(join(root, '.gitignore'), 'ignored.log\n')
    await writeFile(join(root, 'ignored.log'), 'existing ignored file\n')
    git('add', '.')
    git('commit', '-m', 'baseline')
    await writeFile(join(root, 'a.txt'), 'existing dirty\n')
    await writeFile(join(root, 'untouched.txt'), 'existing dirty\n')
    const snapshot = new ProjectRunSnapshot(root)
    await snapshot.ready()
    await writeFile(join(root, '.gitignore'), '')
    await writeFile(join(root, 'a.txt'), 'this run\n')
    await writeFile(join(root, 'bun.lock'), 'lock changes\n')
    await writeFile(join(root, 'asset.bin'), Buffer.from([0, 255, 0]))
    await rm(join(root, 'delete.txt'))
    await snapshot.capture()
    await writeFile(join(root, 'a.txt'), 'next run\n')
    const result = snapshot.finish()
    assert.deepEqual(result.baselineDirtyPaths?.sort(), ['a.txt', 'untouched.txt'])
    assert.deepEqual(
      result.observed.files.map(({ path, status }) => [path, status]),
      [
        ['.gitignore', 'modified'],
        ['a.txt', 'modified'],
        ['asset.bin', 'added'],
        ['bun.lock', 'added'],
        ['delete.txt', 'deleted'],
      ]
    )
    assert.match(result.observed.files[1]!.patches[0]!, /-existing dirty\n\+this run/u)
    assert.equal(result.observed.files[2]!.binary, true)
    assert.equal(result.observed.error, null)
    assert.equal(await readFile(join(root, 'a.txt'), 'utf8'), 'next run\n')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

void test('非 Git 项目支持比较，忽略依赖，扫描失败明确标记不完整', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-project-nongit-'))
  try {
    await mkdir(join(root, 'node_modules'))
    await writeFile(join(root, 'node_modules', 'generated.js'), 'before')
    const snapshot = new ProjectRunSnapshot(root)
    await snapshot.ready()
    await writeFile(join(root, 'node_modules', 'generated.js'), 'after')
    await writeFile(join(root, 'new.txt'), 'created')
    await snapshot.capture()
    assert.deepEqual(
      snapshot.finish().observed.files.map(({ path }) => path),
      ['new.txt']
    )
    assert.deepEqual(snapshot.finish().baselineDirtyPaths, [])
    await rm(root, { recursive: true, force: true })
    await snapshot.capture()
    assert.ok(snapshot.finish().observed.error)
    assert.deepEqual(snapshot.finish().observed.files, [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
