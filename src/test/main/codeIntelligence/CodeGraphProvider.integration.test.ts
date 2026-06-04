/**
 * @test-meta
 * title: 代码图谱提供者集成测试
 * summary: 主进程 · 代码智能集成测试：代码图谱提供者跨模块协作与端到端路径。
 * area: main
 */
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const currentDir = dirname(fileURLToPath(import.meta.url))
const fixtureRoot = resolve(currentDir, '../../fixtures/codegraph-spike')

test('CodeGraphProvider getNodesInFile returns function symbols', async () => {
  const { codeGraphBinaryResolver } = await import(
    '../../../main/codeIntelligence/codegraph/CodeGraphBinaryResolver'
  )
  if (!codeGraphBinaryResolver.resolve()) {
    return
  }

  const { CodeGraphCli } = await import('../../../main/codeIntelligence/codegraph/CodeGraphCli')
  const { CodeGraphProvider } = await import(
    '../../../main/codeIntelligence/codegraph/CodeGraphProvider'
  )
  const { spawn } = await import('node:child_process')

  const runner = (
    launch: Awaited<ReturnType<typeof codeGraphBinaryResolver.resolve>>,
    args: string[],
    cwd: string
  ) =>
    new Promise<{ exitCode: number; stdout: string; stderr: string }>((resolvePromise, reject) => {
      const child = spawn(launch!.command, [...launch!.args, ...args], {
        cwd,
        env: launch!.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      const stdoutChunks: Buffer[] = []
      const stderrChunks: Buffer[] = []
      child.stdout.on('data', (chunk) => stdoutChunks.push(Buffer.from(chunk)))
      child.stderr.on('data', (chunk) => stderrChunks.push(Buffer.from(chunk)))
      child.on('error', reject)
      child.on('close', (exitCode) => {
        resolvePromise({
          exitCode: exitCode ?? 1,
          stdout: Buffer.concat(stdoutChunks).toString('utf-8'),
          stderr: Buffer.concat(stderrChunks).toString('utf-8'),
        })
      })
    })

  const cli = new CodeGraphCli(runner)
  const provider = new CodeGraphProvider(cli)
  const nodes = await provider.getNodesInFile({
    projectRoot: fixtureRoot,
    path: 'sample.ts',
  })
  const names = nodes.map((node) => node.name).sort()
  assert.deepEqual(names, ['greet', 'unusedHelper'])

  const dead = await provider.findDeadCode({ projectRoot: fixtureRoot, limit: 10 })
  assert.ok(dead.some((node) => node.name === 'unusedHelper'))

  const deps = await provider.getFileDependencies({
    projectRoot: fixtureRoot,
    path: 'sample.ts',
  })
  assert.ok(Array.isArray(deps))
})
