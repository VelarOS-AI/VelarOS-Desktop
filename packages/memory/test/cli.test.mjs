/**
 * @test-meta
 * title: 记忆包命令行
 * summary: 发布契约：构建后验证记忆包命令行与退出码。
 * area: packages
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const cliPath = new URL('../dist/cli.js', import.meta.url)

test('memory cli lists tools', async () => {
  const { runMemoryCli } = await import(cliPath.href)

  const result = await runMemoryCli(['tools', 'list'])

  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.cli.memory.tools.list')
  assert.ok(parsed.result.tools.some((tool) => tool.name === 'search_memories'))
  assert.equal(parsed.result.tools.some((tool) => tool.name === 'get_user_profile'), false)
})

test('memory cli reports host capability requirements', async () => {
  const { runMemoryCli } = await import(cliPath.href)

  const result = await runMemoryCli(['tools', 'call', 'search_memories'])

  assert.equal(result.exitCode, 1)
  assert.equal(JSON.parse(result.text).error.code, 'HOST_CAPABILITY_REQUIRED')
})

test('memory cli returns stable unknown tool errors', async () => {
  const { runMemoryCli } = await import(cliPath.href)

  const result = await runMemoryCli(['tools', 'call', 'missing_tool'])

  assert.equal(result.exitCode, 2)
  assert.equal(JSON.parse(result.text).error.code, 'UNKNOWN_TOOL')
})

test('memory cli module import is side-effect-free', () => {
  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '--eval', `import ${JSON.stringify(cliPath.href)}`],
    { encoding: 'utf8' }
  )

  assert.equal(result.status, 0)
  assert.equal(result.stdout, '')
  assert.equal(result.stderr, '')
})
