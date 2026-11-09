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

import { countEscapeHatches } from '../../../scripts/checks/silentCatchRatchet.mjs'

test('counts real empty catches, empty fallbacks and explicit suppression comments', () => {
  assert.deepEqual(
    countEscapeHatches(`
      try { run() } catch {}
      try { run() } catch (error) {}
      promise.catch(() => null)
      promise.catch(() => undefined)
      promise.catch(() => {})
      promise.catch(() => [])
      try { run() } catch {
        // arch-guard:silent-catch-ok optional metadata
        return null
      }
      promise.catch(() => undefined /* arch-guard:silent-catch-ok best effort */)
      try { run() } catch {
        // arch-guard:silent-catch-ok optional response body
      }
    `),
    { emptyCatchBlock: 2, catchToEmptyValue: 4, escapeComment: 3 }
  )
})

test('ignores documentation, diagnostic strings, regular expressions and JSX text', () => {
  const source = [
    '// Example: try {} catch {}',
    '// 1) try {} /* arch-guard:silent-catch-ok */ catch {}',
    '/** Empty .catch(() => undefined) is reported. */',
    "const description = 'catch {} and .catch(() => [])'",
    "const marker = 'arch-guard:silent-catch-ok'",
    'const diagnostic = `Use // arch-guard:silent-catch-ok or fix .catch(() => {})`',
    'const pattern = /arch-guard:silent-catch-ok/',
    'const view = <pre>arch-guard:silent-catch-ok</pre>',
  ].join('\n')
  assert.deepEqual(countEscapeHatches(source, 'source.tsx'), {})
})

test('counts nested executable syntax once and retains handled catches', () => {
  const source = [
    'promise.catch(() => recover(other.catch(() => null)))',
    'const message = `value: ${other.catch(() => undefined)}`',
    'try { run() } catch (error) { try { recover() } catch {} }',
    'promise.catch((error) => { throw error })',
    'try { run() } catch (error) { report(error) }',
  ].join('\n')
  assert.deepEqual(countEscapeHatches(source), { catchToEmptyValue: 2, emptyCatchBlock: 1 })
})

const RepositoryRoot = fileURLToPath(new URL('../../..', import.meta.url))
const EscapeComment = '// arch-guard:silent-catch-ok optional cleanup\n'
const OriginalBaseline = {
  note: 'Keep the reviewed explanation.',
  review: { owner: 'cleanup' },
  totals: { escapeComment: 3, catchToEmptyValue: 0, emptyCatchBlock: 0 },
  files: { 'src/current.ts': { escapeComment: 2 }, 'src/retired.ts': { escapeComment: 1 } },
}

async function createFixture(
  t,
  {
    baseline = JSON.stringify(OriginalBaseline),
    sources = { 'src/current.ts': EscapeComment },
  } = {}
) {
  const temporaryRoot = await realpath(tmpdir())
  const prefix = 'velaros-silent-ratchet-'
  const directory = await mkdtemp(join(temporaryRoot, prefix))
  t.after(async () => {
    const actual = await realpath(directory)
    assert.equal(dirname(actual), temporaryRoot)
    assert.ok(basename(actual).startsWith(prefix))
    await rm(actual, { recursive: true, force: true })
  })
  await symlink(join(RepositoryRoot, 'node_modules'), join(directory, 'node_modules'), 'junction')
  await mkdir(join(directory, 'scripts/checks'), { recursive: true })
  await mkdir(join(directory, 'packages'))
  const script = join(directory, 'scripts/checks/silentCatchRatchet.mjs')
  const baselinePath = join(directory, 'scripts/checks/silentCatchRatchet.baseline.json')
  await copyFile(join(RepositoryRoot, 'scripts/checks/silentCatchRatchet.mjs'), script)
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

test('check and update reject growing cells, new categories and moved allowances even when the total falls', async (t) => {
  const baseline = JSON.stringify({
    totals: { escapeComment: 6, catchToEmptyValue: 0, emptyCatchBlock: 0 },
    files: { 'src/current.ts': { escapeComment: 1 }, 'src/retired.ts': { escapeComment: 5 } },
  })
  const fixture = await createFixture(t, {
    baseline,
    sources: {
      'src/current.ts': `${EscapeComment}${EscapeComment}try { run() } catch {}`,
      'src/moved.ts': EscapeComment,
    },
  })
  for (const update of [false, true]) {
    const result = fixture.run(update)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /3 格逃生口计数上涨/u)
    assert.match(result.stderr, /src\/current\.ts: 空 catch 块 0 → 1/u)
    assert.match(result.stderr, /src\/moved\.ts/u)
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
    totals: { escapeComment: 1, catchToEmptyValue: 0, emptyCatchBlock: 0 },
    files: { 'src/current.ts': { escapeComment: 1 } },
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
    JSON.stringify({
      ...OriginalBaseline,
      files: { 'src/current.ts': { escapeComment: 'unknown' } },
    }),
    JSON.stringify({
      ...OriginalBaseline,
      totals: { escapeComment: 0, catchToEmptyValue: 0, emptyCatchBlock: 0 },
    }),
  ]) {
    await writeFile(fixture.baselinePath, baseline)
    const result = fixture.run(true)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /基线无效 scripts\/checks\/silentCatchRatchet\.baseline\.json/u)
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
