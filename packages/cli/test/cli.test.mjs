/**
 * @test-meta
 * title: 桌面命令行工具
 * summary: 发布契约：构建后验证命令行分发产物与帮助信息。
 * area: packages
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const cliPath = new URL('../dist/cli.js', import.meta.url)

test('velaros cli routes workspace commands', async () => {
  const { runVelarosCli } = await import(cliPath.href)

  const result = await runVelarosCli(['workspace', 'help'])

  assert.equal(result.exitCode, 0)
  assert.match(result.text, /Velaros Workspace CLI/)
})

test('velaros cli routes system tools commands', async () => {
  const { runVelarosCli } = await import(cliPath.href)

  const result = await runVelarosCli(['system', 'tools', 'list'])

  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.cli.system.tools.list')
  assert.ok(parsed.result.tools.some((tool) => tool.name === 'get_system_overview'))
})

test('velaros cli routes browser tools commands', async () => {
  const { runVelarosCli } = await import(cliPath.href)

  const result = await runVelarosCli(['browser', 'tools', 'list'])

  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.cli.browser.tools.list')
  assert.ok(parsed.result.tools.some((tool) => tool.name === 'enter_browser_site'))
})

test('velaros cli routes office tools commands', async () => {
  const { runVelarosCli } = await import(cliPath.href)

  const result = await runVelarosCli(['office', 'tools', 'list'])

  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.cli.office.tools.list')
  assert.ok(parsed.result.tools.some((tool) => tool.name === 'preview_office_document'))
})

test('velaros cli routes memory commands', async () => {
  const { runVelarosCli } = await import(cliPath.href)

  const result = await runVelarosCli(['memory', 'tools', 'list'])

  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.cli.memory.tools.list')
  assert.ok(parsed.result.tools.some((tool) => tool.name === 'search_knowledge'))
})

test('velaros cli exposes quality as a formal namespace', async () => {
  const { runVelarosCli } = await import(cliPath.href)

  const result = await runVelarosCli(['quality', 'select', '--suite', 'typecheck:node', '--json'])

  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.cli.quality.select')
  assert.match(parsed.result.stdout, /typecheck:node/)
})

test('velaros cli exposes agent as a formal namespace', async () => {
  const { runVelarosCli } = await import(cliPath.href)

  const result = await runVelarosCli(['agent', 'manifest', '--json'])

  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.cli.agent.manifest')
  assert.equal(parsed.result.namespace, 'agent')
  assert.deepEqual(parsed.result.commands, ['help', 'manifest', 'status', 'run', 'verify'])
})

test('velaros agent status reads task artifacts without a script bridge', async () => {
  const { runVelarosCli } = await import(cliPath.href)
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'velaros-agent-cli-'))
  const taskDir = join(workspaceRoot, '.velaros', 'agent-runs', 'tasks', 'task-1')
  const taskJsonPath = '.velaros/agent-runs/tasks/task-1/task.json'
  const ledger = {
    schemaVersion: 1,
    kind: 'velaros.devWorkbenchTaskRun',
    taskId: 'task-1',
    result: {
      status: 'passed',
    },
  }

  try {
    mkdirSync(taskDir, { recursive: true })
    writeFileSync(join(taskDir, 'task.json'), JSON.stringify(ledger), 'utf8')
    mkdirSync(join(workspaceRoot, '.velaros', 'agent-runs'), { recursive: true })
    writeFileSync(
      join(workspaceRoot, '.velaros', 'agent-runs', 'latest-task.json'),
      JSON.stringify({
        schemaVersion: 1,
        taskId: 'task-1',
        taskJsonPath,
      }),
      'utf8'
    )

    const result = await runVelarosCli([
      'agent',
      'status',
      '--workspace-root',
      workspaceRoot,
      '--full',
      '--json',
    ])

    assert.equal(result.exitCode, 0)
    const parsed = JSON.parse(result.text)
    assert.equal(parsed.kind, 'velaros.cli.agent.status')
    assert.equal(parsed.result.workspaceRoot, workspaceRoot)
    assert.equal(parsed.result.taskId, 'task-1')
    assert.equal(parsed.result.status, 'passed')
    assert.deepEqual(parsed.result.ledger, ledger)
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('agent help does not expose stale ai-manager, dev-workbench, or local AI script names', async () => {
  const { runVelarosCli } = await import(cliPath.href)

  const result = await runVelarosCli(['agent', 'help'])

  assert.equal(result.exitCode, 0)
  assert.match(result.text, /VelarOS Agent CLI/)
  assert.doesNotMatch(result.text, /ai-manager/)
  assert.doesNotMatch(result.text, /dev-workbench/)
  assert.doesNotMatch(result.text, /ai-local-cli/)
})

test('velaros root help hides stale ai-manager and dev-workbench namespaces', async () => {
  const { runVelarosCli } = await import(cliPath.href)

  const result = await runVelarosCli(['help'])

  assert.equal(result.exitCode, 0)
  assert.match(result.text, /agent/)
  assert.doesNotMatch(result.text, /ai-manager/)
  assert.doesNotMatch(result.text, /dev-workbench/)
})

test('velaros cli no longer exposes old agent namespaces', async () => {
  const { runVelarosCli } = await import(cliPath.href)

  const devWorkbenchResult = await runVelarosCli(['dev-workbench', 'help', '--json'])
  const aiManagerResult = await runVelarosCli(['ai-manager', 'help', '--json'])
  const scriptBackedAgentResult = await runVelarosCli(['agent', 'schema', '--json'])
  const taskTemplateResult = await runVelarosCli(['quality', 'task-template', '--json'])

  assert.equal(devWorkbenchResult.exitCode, 2)
  assert.equal(aiManagerResult.exitCode, 2)
  assert.equal(scriptBackedAgentResult.exitCode, 2)
  assert.equal(taskTemplateResult.exitCode, 2)
  assert.equal(JSON.parse(devWorkbenchResult.text).error.code, 'UNKNOWN_NAMESPACE')
  assert.equal(JSON.parse(aiManagerResult.text).error.code, 'UNKNOWN_NAMESPACE')
  assert.equal(JSON.parse(scriptBackedAgentResult.text).error.code, 'UNKNOWN_COMMAND')
  assert.equal(JSON.parse(taskTemplateResult.text).error.code, 'UNKNOWN_COMMAND')
})

test('velaros cli returns stable unknown namespace errors', async () => {
  const { runVelarosCli } = await import(cliPath.href)

  const result = await runVelarosCli(['not-a-namespace', '--json'])

  assert.equal(result.exitCode, 2)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.cli.error')
  assert.equal(parsed.status, 'error')
  assert.equal(parsed.error.code, 'UNKNOWN_NAMESPACE')
})

test('velaros cli module import is side-effect-free', () => {
  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '--eval', `import ${JSON.stringify(cliPath.href)}`],
    { encoding: 'utf8' }
  )

  assert.equal(result.status, 0)
  assert.equal(result.stdout, '')
  assert.equal(result.stderr, '')
})
