// 用途：通过真实命令入口核对参数身份、登记命令链与退出码，不运行构建或应用。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const root = resolve(import.meta.dirname, '../../..')
const bun = process.platform === 'win32' ? 'bun.exe' : 'bun'
const executor = join(root, 'scripts/package-scripts/execute.mjs')

test('the registered hooks help receives its literal flag', () => {
  const result = spawnSync(
    process.execPath,
    ['scripts/package-scripts/run.mjs', 'hooks', '--help'],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 10_000,
      windowsHide: true,
    }
  )
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /velar-hooks/u)
  assert.doesNotMatch(result.stderr, /Unknown command/u)
})

test('arguments retain whitespace, quotes and shell syntax without execution', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-script-args-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const fixture = join(directory, 'print args.mjs')
  await writeFile(fixture, 'process.stdout.write(JSON.stringify(process.argv.slice(2)))')
  const args = [
    '',
    'two words',
    "single'quote",
    'double"quote',
    'trailing\\',
    'a&b|c<d>e^f!g%PATH%',
    '$(echo injected)',
    '`echo injected`',
    '$HOME',
    'line\nbreak',
  ]
  const command = `node "${fixture.replaceAll('\\', '/')}"`
  const result = spawnSync(bun, [executor, command, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 10_000,
    windowsHide: true,
  })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), args)
})

test('registered command chains preserve order, final arguments and failure exit codes', () => {
  const result = spawnSync(bun, [executor, 'echo first && echo', 'second value'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 10_000,
    windowsHide: true,
  })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.replaceAll('\r\n', '\n'), 'first\nsecond value\n')
  const failed = spawnSync(bun, [executor, 'exit 7 && echo should-not-run'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 10_000,
    windowsHide: true,
  })
  assert.equal(failed.status, 7, failed.stderr)
  assert.equal(failed.stdout, '')
})
