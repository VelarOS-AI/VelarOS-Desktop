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

import { TypecheckPartitions } from '../../../scripts/typecheck/partitions.mjs'

const repositoryRoot = fileURLToPath(new URL('../../..', import.meta.url))

async function createFixture(t) {
  const temporaryRoot = await realpath(tmpdir())
  const prefix = 'velaros-normalize-coverage-'
  const directory = await mkdtemp(join(temporaryRoot, prefix))
  t.after(async () => {
    const actual = await realpath(directory)
    assert.equal(dirname(actual), temporaryRoot)
    assert.ok(basename(actual).startsWith(prefix))
    await rm(actual, { recursive: true, force: true })
  })
  await symlink(join(repositoryRoot, 'node_modules'), join(directory, 'node_modules'), 'junction')
  for (const file of [
    'scripts/checks/normalizeKeyCoverage.mjs',
    'scripts/build/sourceAliases.mjs',
    'scripts/typecheck/partitions.mjs',
  ]) {
    await mkdir(dirname(join(directory, file)), { recursive: true })
    await copyFile(join(repositoryRoot, file), join(directory, file))
  }
  await mkdir(join(directory, 'src'), { recursive: true })
  await mkdir(join(directory, 'packages'), { recursive: true })
  for (const { config } of TypecheckPartitions) {
    await mkdir(dirname(join(directory, config)), { recursive: true })
    await writeFile(join(directory, config), '{"compilerOptions":{"paths":{}}}')
  }
  const script = join(directory, 'scripts/checks/normalizeKeyCoverage.mjs')
  return {
    directory,
    sourcePath: join(directory, 'src/candidate.ts'),
    baselinePath: join(directory, 'scripts/checks/normalizeKeyCoverage.baseline.json'),
    run(...args) {
      const result = spawnSync(process.execPath, [script, ...args], {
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

function normalizer(body) {
  return `interface Candidate { required: string; optional?: string }\nfunction normalizeCandidate(): Candidate {\n${body}\n}\n`
}

test('actual CLI rejects missing optional fields and accepts complete returns without a baseline', async (t) => {
  const fixture = await createFixture(t)
  await writeFile(fixture.sourcePath, normalizer("return { required: 'value' }"))
  const missing = fixture.run()
  assert.notEqual(missing.status, 0)
  assert.match(missing.stderr, /normalizeCandidate.*optional/u)
  await writeFile(
    fixture.sourcePath,
    normalizer("return { required: 'value', optional: undefined }")
  )
  const complete = fixture.run()
  assert.equal(complete.status, 0, complete.stdout + complete.stderr)
  await assert.rejects(readFile(fixture.baselinePath), { code: 'ENOENT' })
})

test('actual CLI requires a reason to drop a declared field', async (t) => {
  const fixture = await createFixture(t)
  await writeFile(
    fixture.sourcePath,
    normalizer(
      "// normalize-drop: optional -- 此字段不进入持久化投影\nreturn { required: 'value' }"
    )
  )
  const dropped = fixture.run()
  assert.equal(dropped.status, 0, dropped.stdout + dropped.stderr)
  await writeFile(
    fixture.sourcePath,
    normalizer("// normalize-drop: optional -- \nreturn { required: 'value' }")
  )
  assert.notEqual(fixture.run().status, 0)
  await assert.rejects(readFile(fixture.baselinePath), { code: 'ENOENT' })
})

test('actual CLI rejects obsolete and unknown arguments before any configuration IO', async (t) => {
  const fixture = await createFixture(t)
  await rm(join(fixture.directory, TypecheckPartitions[0].config))
  for (const argument of ['--update', '--unexpected']) {
    const result = fixture.run(argument)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /不接受命令行参数/u)
  }
  await assert.rejects(readFile(fixture.baselinePath), { code: 'ENOENT' })
})
