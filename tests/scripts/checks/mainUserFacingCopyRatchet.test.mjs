import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const RepositoryRoot = fileURLToPath(new URL('../../..', import.meta.url))
const ChineseError = "throw new AppError('FAILED', '读取失败')\n"
const OriginalBaseline = {
  note: 'Keep the reviewed explanation.',
  review: { owner: 'cleanup' },
  total: 3,
  files: { 'src/main/current.ts': 2, 'src/main/retired.ts': 1 },
}

async function createFixture(
  t,
  {
    baseline = JSON.stringify(OriginalBaseline),
    sources = { 'src/main/current.ts': ChineseError },
  } = {}
) {
  const temporaryRoot = await realpath(tmpdir())
  const prefix = 'velaros-main-copy-ratchet-'
  const directory = await mkdtemp(join(temporaryRoot, prefix))
  t.after(async () => {
    const actual = await realpath(directory)
    assert.equal(dirname(actual), temporaryRoot)
    assert.ok(basename(actual).startsWith(prefix))
    await rm(actual, { recursive: true, force: true })
  })
  await symlink(join(RepositoryRoot, 'node_modules'), join(directory, 'node_modules'), 'junction')
  await mkdir(join(directory, 'scripts/checks'), { recursive: true })
  const script = join(directory, 'scripts/checks/mainUserFacingCopyRatchet.mjs')
  const baselinePath = join(directory, 'scripts/checks/mainUserFacingCopyRatchet.baseline.json')
  await copyFile(join(RepositoryRoot, 'scripts/checks/mainUserFacingCopyRatchet.mjs'), script)
  for (const [file, source] of Object.entries(sources)) {
    const path = join(directory, file)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, source)
  }
  await writeFile(baselinePath, baseline)
  return {
    baselinePath,
    run(update = false) {
      const result = spawnSync(process.execPath, [script, ...(update ? ['--update'] : [])], {
        cwd: directory,
        encoding: 'utf8',
        timeout: 10_000,
        windowsHide: true,
      })
      assert.equal(result.error, undefined)
      return result
    },
  }
}

test('check and update reject per-file growth and moved allowances even when the total falls', async (t) => {
  const baseline = JSON.stringify({
    total: 6,
    files: { 'src/main/current.ts': 1, 'src/main/retired.ts': 5 },
  })
  const fixture = await createFixture(t, {
    baseline,
    sources: {
      'src/main/current.ts': ChineseError.repeat(2),
      'src/main/moved.ts': ChineseError,
    },
  })
  for (const update of [false, true]) {
    const result = fixture.run(update)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /2 个主进程文件的中文 AppError 文案上涨/u)
    assert.match(result.stderr, /src\/main\/current\.ts: 1 → 2/u)
    assert.match(result.stderr, /src\/main\/moved\.ts: 0 → 1/u)
    assert.equal(await readFile(fixture.baselinePath, 'utf8'), baseline)
  }
})

test('only tightening publishes current counts and retains metadata while repeated update preserves bytes', async (t) => {
  const fixture = await createFixture(t)
  assert.equal(fixture.run().status, 0)
  assert.equal(await readFile(fixture.baselinePath, 'utf8'), JSON.stringify(OriginalBaseline))
  assert.equal(fixture.run(true).status, 0)
  const tightened = await readFile(fixture.baselinePath, 'utf8')
  assert.deepEqual(JSON.parse(tightened), {
    ...OriginalBaseline,
    total: 1,
    files: { 'src/main/current.ts': 1 },
  })
  assert.equal(fixture.run().status, 0)
  assert.equal(fixture.run(true).status, 0)
  assert.equal(await readFile(fixture.baselinePath, 'utf8'), tightened)
})

test('invalid baseline data and failed scans cannot publish or recreate allowances', async (t) => {
  const fixture = await createFixture(t)
  for (const baseline of [
    '{',
    JSON.stringify({ ...OriginalBaseline, files: [] }),
    JSON.stringify({ ...OriginalBaseline, files: { 'src/main/current.ts': 'unknown' } }),
    JSON.stringify({ ...OriginalBaseline, total: 0 }),
  ]) {
    await writeFile(fixture.baselinePath, baseline)
    const result = fixture.run(true)
    assert.notEqual(result.status, 0)
    assert.match(
      result.stderr,
      /基线无效 scripts\/checks\/mainUserFacingCopyRatchet\.baseline\.json/u
    )
    assert.equal(await readFile(fixture.baselinePath, 'utf8'), baseline)
  }
  assert.notEqual(fixture.run().status, 0)
  await rm(fixture.baselinePath)
  assert.notEqual(fixture.run(true).status, 0)
  await assert.rejects(readFile(fixture.baselinePath), { code: 'ENOENT' })

  const failedScan = await createFixture(t, { sources: {} })
  const result = failedScan.run(true)
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /ENOENT/u)
  assert.equal(await readFile(failedScan.baselinePath, 'utf8'), JSON.stringify(OriginalBaseline))
})
