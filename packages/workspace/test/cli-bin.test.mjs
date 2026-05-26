import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'

import { test } from 'bun:test'

const cliPath = new URL('../dist/cli.js', import.meta.url)

async function makeFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'velaros-workspace-cli-bin-'))
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(path.join(root, 'src/index.ts'), 'export const cliValue = 1\n')
  return root
}

function runCli(args, cwd) {
  return spawnSync(process.execPath, [cliPath.pathname, ...args], {
    cwd,
    encoding: 'utf8',
  })
}

test('binary read command emits JSON envelope', async () => {
  const root = await makeFixture()
  const result = runCli(['read', 'src/index.ts', '--max-bytes', '2000', '--json'], root)
  assert.equal(result.status, 0)
  const parsed = JSON.parse(result.stdout)
  assert.equal(parsed.kind, 'velaros.workspaceCli.read')
  assert.match(parsed.result.content, /cliValue/)
})

test('binary tools list defaults to JSON', async () => {
  const root = await makeFixture()
  const result = runCli(['tools', 'list'], root)
  assert.equal(result.status, 0)
  const parsed = JSON.parse(result.stdout)
  assert.equal(parsed.kind, 'velaros.workspaceCli.tools.list')
  assert.ok(parsed.result.tools.length > 0)
})

test('binary unknown command returns exit code 2', async () => {
  const root = await makeFixture()
  const result = runCli(['not-a-command', '--json'], root)
  assert.equal(result.status, 2)
  const parsed = JSON.parse(result.stderr)
  assert.equal(parsed.error.code, 'UNKNOWN_COMMAND')
})
