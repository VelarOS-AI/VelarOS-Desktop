import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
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

const repositoryRoot = fileURLToPath(new URL('../../..', import.meta.url))

async function createFixture(t, files) {
  const temporaryRoot = await realpath(tmpdir())
  const prefix = 'velaros-dead-exports-'
  const directory = await mkdtemp(join(temporaryRoot, prefix))
  t.after(async () => {
    const actual = await realpath(directory)
    assert.equal(dirname(actual), temporaryRoot)
    assert.ok(basename(actual).startsWith(prefix))
    await rm(actual, { recursive: true, force: true })
  })
  await symlink(join(repositoryRoot, 'node_modules'), join(directory, 'node_modules'), 'junction')
  await writeFile(join(directory, '.gitignore'), 'node_modules/\n')
  await mkdir(join(directory, 'scripts/checks'), { recursive: true })
  const script = join(directory, 'scripts/checks/deadExports.mjs')
  await copyFile(join(repositoryRoot, 'scripts/checks/deadExports.mjs'), script)
  await writeFile(join(directory, 'package.json'), '{"type":"module"}')
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(directory, path)), { recursive: true })
    await writeFile(join(directory, path), content)
  }
  execFileSync('git', ['init', '--quiet'], { cwd: directory, windowsHide: true })
  execFileSync('git', ['add', '--', 'src', 'scripts'], { cwd: directory, windowsHide: true })
  return {
    directory,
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

test('autofix leaves embedded export examples and default exports intact', async (t) => {
  const source = [
    'const example = `',
    'export const generated = 1',
    'export { generated as generatedAlias }',
    '`',
    'export default function retainedDefault() { return example }',
    '',
  ].join('\n')
  const fixture = await createFixture(t, { 'src/main/example.mjs': source })
  assert.equal(fixture.run().status, 0)
  assert.equal(fixture.run('--fix').status, 0)
  assert.equal(await readFile(join(fixture.directory, 'src/main/example.mjs'), 'utf8'), source)
})

test('mixed variable exports require an explicit split and never hide the live sibling', async (t) => {
  const source = 'export const privateCandidate = 1, liveSibling = 2\n'
  const fixture = await createFixture(t, {
    'src/main/values.mjs': source,
    'src/main/consumer.mjs':
      'import { liveSibling } from "./values.mjs"; console.log(liveSibling)\n',
  })
  const result = fixture.run('--fix')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /privateCandidate/u)
  assert.equal(await readFile(join(fixture.directory, 'src/main/values.mjs'), 'utf8'), source)
  assert.equal(
    execFileSync(process.execPath, ['src/main/consumer.mjs'], {
      cwd: fixture.directory,
      encoding: 'utf8',
    }).trim(),
    '2'
  )
})

test('autofix removes complete dead declarations and individual export aliases without changing effects', async (t) => {
  const fixture = await createFixture(t, {
    'src/main/values.mjs': [
      'export const hiddenFirst = 1, hiddenSecond = 2',
      'const localPrivate = 3, localLive = 4',
      'export { localPrivate as privateAlias, localLive as liveAlias }',
      'globalThis.originalExportEffects = hiddenFirst + hiddenSecond + localPrivate',
      '',
    ].join('\n'),
    'src/main/types.ts':
      'export interface PrivateMerged { first: string }\nexport interface PrivateMerged { second: string }\n',
    'src/main/consumer.mjs':
      'import { liveAlias } from "./values.mjs"; console.log(JSON.stringify([liveAlias, globalThis.originalExportEffects]))\n',
  })
  const result = fixture.run('--fix')
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.equal(fixture.run().status, 0)
  const values = await readFile(join(fixture.directory, 'src/main/values.mjs'), 'utf8')
  assert.ok(!values.includes('export const'))
  const types = await readFile(join(fixture.directory, 'src/main/types.ts'), 'utf8')
  assert.ok(!types.includes('export'))
  assert.equal(
    execFileSync(process.execPath, ['src/main/consumer.mjs'], {
      cwd: fixture.directory,
      encoding: 'utf8',
    }).trim(),
    '[4,6]'
  )
})
