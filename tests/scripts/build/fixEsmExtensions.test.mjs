import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(
  new URL('../../../scripts/build/fixEsmExtensions.mjs', import.meta.url)
)

async function createFixture(t, prefix) {
  const temporaryRoot = await realpath(tmpdir())
  const directory = await mkdtemp(join(temporaryRoot, prefix))
  t.after(async () => {
    const actual = await realpath(directory)
    assert.equal(dirname(actual), temporaryRoot)
    assert.ok(basename(actual).startsWith(prefix))
    await rm(actual, { recursive: true, force: true })
  })
  return directory
}

test('rewrites actual ESM specifiers and preserves embedded code, comments and literal bytes', async (t) => {
  const directory = await createFixture(t, 'velaros-esm-specifiers-')
  await mkdir(join(directory, 'folder'))
  await writeFile(join(directory, 'package.json'), '{"type":"module"}')
  await writeFile(join(directory, 'value.js'), 'export const value = 7\n')
  await writeFile(join(directory, 'folder/index.js'), 'export const folder = 3\n')
  await writeFile(join(directory, 'side.js'), 'globalThis.esmSideEffect = true\n')
  const embedded = [
    '// export { value } from "./value"',
    'const example = `import { value } from "./value"; export * from "./folder"`',
    'const note = "from \'./value\'"',
    'const ordinary = { import: () => "./value" }',
  ].join('\n')
  const source = `${embedded}\n${[
    'import "./side"',
    'import { value } from "./value"',
    'export { folder } from "./folder"',
    'const lazy = await import /* comment */ ("./value")',
    'const template = await import(`./folder`)',
    'const escaped = await import("\\u002e/value")',
    'export const result = [value, lazy.value, template.folder, escaped.value, globalThis.esmSideEffect]',
  ].join('\n')}\n`
  const entry = join(directory, 'entry.js')
  await writeFile(entry, source)
  execFileSync(process.execPath, [script, directory], { encoding: 'utf8' })
  const patched = await readFile(entry, 'utf8')
  assert.ok(patched.startsWith(`${embedded}\n`))
  assert.ok(patched.includes('import "./side.js"'))
  assert.ok(patched.includes('import /* comment */ ("./value.js")'))
  assert.ok(patched.includes('import(`./folder/index.js`)'))
  assert.ok(patched.includes('import("\\u002e/value.js")'))
  const observed = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      'const result = await import("./entry.js"); console.log(JSON.stringify({ result: result.result, folder: result.folder }))',
    ],
    { cwd: directory, encoding: 'utf8' }
  )
  assert.deepEqual(JSON.parse(observed), { result: [7, 7, 3, 7, true], folder: 3 })
  execFileSync(process.execPath, [script, directory], { encoding: 'utf8' })
  assert.equal(await readFile(entry, 'utf8'), patched)
})

test('rewrites declaration imports and import types without changing package or absent targets', async (t) => {
  const directory = await createFixture(t, 'velaros-esm-types-')
  await writeFile(join(directory, 'value.js'), 'export const value = 7\n')
  const declaration = `${[
    'import type { Thing } from "./value"',
    'export type { Thing } from "./value"',
    'export type Imported = import("./value").Thing',
    'export type Sample = "from \'./value\'"',
    'export { external } from "some-package"',
    'export { missing } from "./missing"',
    'export { value } from "./value.js"',
  ].join('\n')}\n`
  const entry = join(directory, 'entry.d.ts')
  await writeFile(entry, declaration)
  execFileSync(process.execPath, [script, directory], { encoding: 'utf8' })
  assert.equal(await readFile(entry, 'utf8'), declaration.replaceAll('"./value"', '"./value.js"'))
})
