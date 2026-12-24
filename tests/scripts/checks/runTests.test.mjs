// 用途：从隔离仓运行真实测试入口，验证文件隔离、原生验收选择与预算耗尽的失败回执。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { symlink, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'desktop-test-runner-'))
  await mkdir(join(root, 'node_modules/@velaros-ai'), { recursive: true })
  await symlink(
    new URL('../../../node_modules/@velaros-ai/engineering', import.meta.url),
    join(root, 'node_modules/@velaros-ai/engineering'),
    'junction'
  )
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'scripts/checks'), { recursive: true })
  await mkdir(join(root, 'tests/scripts/conversation'), { recursive: true })
  await mkdir(join(root, 'tests/scripts/browser'), { recursive: true })
  await copyFile(
    new URL('../../../scripts/checks/runTests.mjs', import.meta.url),
    join(root, 'scripts/checks/runTests.mjs')
  )
  const source =
    "import {test} from 'node:test'; import assert from 'node:assert/strict'; test('isolated',()=>{assert.equal(globalThis.marker,undefined); globalThis.marker=true})"
  for (const name of [
    'one.test.mjs',
    'two.test.mjs',
    'scripts/conversation/script-packaged.test.mjs',
    'scripts/browser/navigation-stability.test.mjs',
    'scripts/browser/pptx-chart-layout.test.mjs',
  ])
    await writeFile(join(root, 'tests', name), source)
  return root
}

function run(root, args = [], env = {}) {
  return spawnSync(process.execPath, ['scripts/checks/runTests.mjs', ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 20_000,
    env: { ...process.env, VELAROS_CHECK_ARCH_READY: '1', ...env },
  })
}

test('default runner executes every ordinary file in its own process and native probes are explicit', async (t) => {
  const root = await fixture(t)
  const result = run(root)
  assert.equal(result.status, 0, result.stdout + result.stderr)
  const report = JSON.parse(
    await readFile(join(root, '.velaros/workspace/checks/tests.json'), 'utf8')
  )
  assert.equal(report.results.length, 2)
  assert.deepEqual(report.unfinished, [])
  const native = run(root, ['--native'])
  assert.equal(native.status, 0, native.stdout + native.stderr)
  assert.match(native.stdout, /files=3, passed=3/u)
})

test('an unknown selector fails instead of silently running the whole suite', async (t) => {
  const root = await fixture(t)
  const result = run(root, ['tests/missing'])
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /没有匹配/u)
})

test('exhausted suite budgets fail and enumerate all unfinished files', async (t) => {
  const root = await fixture(t)
  const result = run(root, [], { VELAROS_CHECK_DEADLINE: String(Date.now() - 1) })
  assert.notEqual(result.status, 0)
  const report = JSON.parse(
    await readFile(join(root, '.velaros/workspace/checks/tests.json'), 'utf8')
  )
  assert.equal(report.unfinished.length, 2)
  assert.deepEqual(report.results, [])
})
