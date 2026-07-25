/**
 * @test-meta
 * title: 模型运行时包入口
 * summary: 包 · 模型运行时：验证发布入口通过构建产物导出可被节点模块正常解析。
 * area: package
 */
import assert from 'node:assert/strict'
import test from 'node:test'

test('package entry resolves through dist exports', async () => {
  const runtime = await import('@velaros-ai/model-runtime')

  assert.equal(typeof runtime.AgentModelRuntime, 'function')
  assert.equal(typeof runtime.AgentModelResolver, 'function')
})
