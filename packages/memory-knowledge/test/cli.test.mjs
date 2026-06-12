/**
 * @test-meta
 * title: 记忆知识包命令行
 * summary: 发布契约：构建后验证记忆知识包命令行与退出码。
 * area: packages
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const cliPath = new URL('../dist/cli.js', import.meta.url)

test('memory knowledge cli lists tools', async () => {
  const { runMemoryKnowledgeCli } = await import(cliPath.href)

  const result = await runMemoryKnowledgeCli(['tools', 'list'])

  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.cli.memory.tools.list')
  assert.ok(parsed.result.tools.some((tool) => tool.name === 'search_memories'))
  assert.equal(parsed.result.tools.some((tool) => tool.name === 'get_user_profile'), false)
})

test('memory knowledge cli reports host capability requirements', async () => {
  const { runMemoryKnowledgeCli } = await import(cliPath.href)

  const result = await runMemoryKnowledgeCli(['tools', 'call', 'search_memories'])

  assert.equal(result.exitCode, 1)
  assert.equal(JSON.parse(result.text).error.code, 'HOST_CAPABILITY_REQUIRED')
})

test('memory knowledge cli returns stable unknown tool errors', async () => {
  const { runMemoryKnowledgeCli } = await import(cliPath.href)

  const result = await runMemoryKnowledgeCli(['tools', 'call', 'missing_tool'])

  assert.equal(result.exitCode, 2)
  assert.equal(JSON.parse(result.text).error.code, 'UNKNOWN_TOOL')
})

test('memory knowledge cli module import is side-effect-free', () => {
  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '--eval', `import ${JSON.stringify(cliPath.href)}`],
    { encoding: 'utf8' }
  )

  assert.equal(result.status, 0)
  assert.equal(result.stdout, '')
  assert.equal(result.stderr, '')
})
