// 用途：锁定本地与 CI 的同一质量入口，避免 CI 重复跑测试或重新放宽五分钟限制。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

import { parse } from 'yaml'

test('CI has one read-only five-minute job using the local complete gate', async () => {
  const workflow = parse(
    await readFile(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8')
  )
  assert.deepEqual(Object.keys(workflow.on).sort(), ['pull_request', 'push', 'workflow_dispatch'])
  assert.deepEqual(workflow.permissions, { contents: 'read' })
  assert.equal(workflow.concurrency['cancel-in-progress'], true)
  assert.equal(workflow.jobs.check['timeout-minutes'], 5)
  const commands = workflow.jobs.check.steps.map((step) => step.run).filter(Boolean)
  assert.equal(commands.filter((command) => command === 'bun run check').length, 1)
  assert.ok(commands.includes('bun install --frozen-lockfile'))
  assert.ok(commands.every((command) => !command.includes('bun run test')))
  for (const step of workflow.jobs.check.steps.filter((step) => step.uses))
    assert.match(step.uses, /@[a-f0-9]{40}$/u)
})
