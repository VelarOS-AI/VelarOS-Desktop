import { expect, test } from 'bun:test'

import type { CodeGraphLaunchSpec } from '../../../src/main/codeIntelligence/codegraph/CodeGraphBinaryResolver'
import { CodeGraphCli, type CodeGraphCliRunResult } from '../../../src/main/codeIntelligence/codegraph/CodeGraphCli'

const launch: CodeGraphLaunchSpec = {
  command: '/bin/codegraph',
  args: [],
  env: {},
  packageRoot: '/tmp/codegraph',
  version: '0.9.7',
}

function ok(stdout = ''): CodeGraphCliRunResult {
  return {
    exitCode: 0,
    stdout,
    stderr: '',
  }
}

test('CodeGraph lifecycle commands do not request JSON from CLI commands that do not support it', async () => {
  const calls: string[][] = []
  const cli = new CodeGraphCli(async (_launch, args) => {
    calls.push(args)
    return ok()
  })

  await cli.index('/repo', launch, true)
  await cli.sync('/repo', launch)

  expect(calls).toEqual([
    ['index', '--quiet'],
    ['sync', '--quiet'],
  ])
})

test('CodeGraph index initializes projects that have no existing CodeGraph state', async () => {
  const calls: string[][] = []
  const cli = new CodeGraphCli(async (_launch, args) => {
    calls.push(args)
    if (args[0] === 'index') return {
        exitCode: 1,
        stdout: '',
        stderr: 'CodeGraph not initialized in /repo\nRun "codegraph init" first',
      }
    return ok()
  })

  await cli.index('/repo', launch, true)

  expect(calls).toEqual([
    ['index', '--quiet'],
    ['init', '-i'],
  ])
})

test('CodeGraph status keeps JSON output for structured diagnostics', async () => {
  const calls: string[][] = []
  const cli = new CodeGraphCli(async (_launch, args) => {
    calls.push(args)
    return ok(JSON.stringify({ initialized: true, fileCount: 2, nodeCount: 3, edgeCount: 4 }))
  })

  const status = await cli.status('/repo', launch)

  expect(calls).toEqual([['status', '--json']])
  expect(status.initialized).toBe(true)
  expect(status.stats.fileCount).toBe(2)
  expect(status.stats.nodeCount).toBe(3)
  expect(status.stats.edgeCount).toBe(4)
})

test('CodeGraph status treats existing graph statistics as initialized when the CLI omits the flag', async () => {
  const cli = new CodeGraphCli(async () =>
    ok(JSON.stringify({ fileCount: 2, nodeCount: 3, edgeCount: 4 }))
  )

  const status = await cli.status('/repo', launch)

  expect(status.initialized).toBe(true)
  expect(status.stats.nodeCount).toBe(3)
})
