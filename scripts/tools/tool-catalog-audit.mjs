#!/usr/bin/env bun
// 用途：审计工具 catalog、CLI 覆盖和结构化工具描述一致性。

import { z } from 'zod'

// 独立产品包一律经 registry 安装的 dist 门面导入，不再读取其它仓库的 src 深路径。
import { runBrowserToolsCli } from '@velaros-ai/browser/tools/cli'
import { DefaultToolContractExampleRegistry } from '@velaros-ai/core/tool-contract'
import { isStructuredToolDescription } from '@velaros-ai/core/utils/ToolDescription'
import { runKnowledgeCli } from '@velaros-ai/memory/knowledge/cli'
import { runOfficeToolsCli } from '@velaros-ai/office-tools/cli'
import { runSystemToolsCli } from '@velaros-ai/system-tools/cli'
import { runWorkspaceCli } from '@velaros-ai/workspace/cli'
import { runMemoryCli } from '@velaros-ai/memory/cli'
import { ToolCollectionsByCategory } from '../../apps/desktop/src/main/tools/ToolCollections.ts'

const CliRunners = {
  browser: runBrowserToolsCli,
  knowledge: runKnowledgeCli,
  memory: runMemoryCli,
  office: runOfficeToolsCli,
  system: runSystemToolsCli,
  workspace: runWorkspaceCli,
}

function parseArgs(argv) {
  return {
    json: argv.includes('--json'),
    uncoveredOnly: argv.includes('--uncovered'),
    namesOnly: argv.includes('--names-only'),
    failOnIssues: argv.includes('--fail-on-issues'),
    help: argv.includes('--help') || argv.includes('-h'),
  }
}

function printHelp() {
  process.stdout.write(
    [
      'VelarOS tool catalog audit',
      '',
      'Usage:',
      '  bun --conditions=source scripts/tools/tool-catalog-audit.mjs [--json] [--uncovered] [--names-only] [--fail-on-issues]',
      '',
      'Options:',
      '  --json            Print a JSON envelope.',
      '  --uncovered       Include only main-registry tools not covered by package CLIs.',
      '  --names-only      Print only tool names in text mode.',
      '  --fail-on-issues  Exit 1 when audit issues are found.',
      '',
    ].join('\n')
  )
}

function collectMainTools() {
  return Object.entries(ToolCollectionsByCategory).flatMap(([categoryId, tools]) =>
    Object.entries(tools).map(([name, tool]) => ({
      name,
      categoryId,
      tool,
    }))
  )
}

async function collectPackageCliTools(cwd) {
  const rows = []
  const failures = []

  for (const [namespace, run] of Object.entries(CliRunners)) {
    const result = await run(['tools', 'list', '--json'], { cwd })
    if (result.exitCode !== 0) {
      failures.push({
        namespace,
        error: result.envelope?.error ?? null,
      })
      continue
    }

    for (const tool of result.envelope.result.tools) {
      rows.push({
        namespace,
        name: tool.name,
        availability: tool.availability ?? null,
      })
    }
  }

  return { rows, failures }
}

function toInputSchema(toolName, tool, issues) {
  try {
    return z.toJSONSchema(tool.schema, { io: 'input' })
  } catch (error) {
    issues.push({
      severity: 'error',
      toolName,
      code: 'schema_json_export_failed',
      message: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

function auditTool({ name, categoryId, tool }, packageCliByName, examplesByToolName) {
  const issues = []
  const inputSchema = toInputSchema(name, tool, issues)
  const serializedSchema = JSON.stringify(inputSchema)
  const examples = examplesByToolName.get(name) ?? []

  if (!isStructuredToolDescription(tool.description)) {
    issues.push({
      severity: 'error',
      toolName: name,
      code: 'unstructured_description',
      message: 'Tool description does not satisfy the structured model-facing contract.',
    })
  }

  if (serializedSchema.includes('描述：描述：')) {
    issues.push({
      severity: 'warning',
      toolName: name,
      code: 'duplicated_parameter_description_prefix',
      message: 'Input schema contains duplicated 描述 prefix text.',
    })
  }

  for (const example of examples) {
    const parsed = tool.schema.safeParse(example)
    if (!parsed.success) {
      issues.push({
        severity: 'error',
        toolName: name,
        code: 'invalid_contract_example',
        message: JSON.stringify(example),
      })
    }
  }

  return {
    name,
    categoryId,
    packageCliNamespace: packageCliByName.get(name)?.namespace ?? null,
    packageCliAvailability: packageCliByName.get(name)?.availability ?? null,
    descriptionChars: tool.description.length,
    schemaExported: Boolean(inputSchema),
    exampleCount: examples.length,
    issues,
  }
}

function formatText(envelope, namesOnly) {
  if (namesOnly) return `${envelope.result.tools.map((tool) => tool.name).join('\n')}\n`

  const lines = [
    `main tools: ${envelope.result.mainToolCount}`,
    `package-cli tools: ${envelope.result.packageCliToolCount}`,
    `uncovered: ${envelope.result.uncoveredToolCount}`,
    `issues: ${envelope.result.issueCount}`,
  ]

  for (const tool of envelope.result.tools) {
    const coverage = tool.packageCliNamespace ? `cli:${tool.packageCliNamespace}` : 'cli:uncovered'
    const issueSuffix = tool.issues.length ? ` issues:${tool.issues.map((issue) => issue.code).join(',')}` : ''
    lines.push(`${tool.name} [${tool.categoryId}] ${coverage}${issueSuffix}`)
  }

  return `${lines.join('\n')}\n`
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    printHelp()
    return 0
  }

  const mainTools = collectMainTools()
  const packageCli = await collectPackageCliTools(process.cwd())
  const packageCliByName = new Map(packageCli.rows.map((row) => [row.name, row]))
  const examplesByToolName = DefaultToolContractExampleRegistry.snapshot()
  const auditedTools = mainTools.map((tool) =>
    auditTool(tool, packageCliByName, examplesByToolName)
  )
  const uncoveredTools = auditedTools.filter((tool) => !tool.packageCliNamespace)
  const selectedTools = options.uncoveredOnly ? uncoveredTools : auditedTools
  const issues = selectedTools.flatMap((tool) => tool.issues)
  const envelope = {
    schemaVersion: 1,
    kind: 'velaros.toolCatalogAudit',
    status: issues.some((issue) => issue.severity === 'error') ? 'error' : 'ok',
    result: {
      mainToolCount: mainTools.length,
      packageCliToolCount: packageCli.rows.length,
      packageCliFailures: packageCli.failures,
      uncoveredToolCount: uncoveredTools.length,
      issueCount: issues.length,
      tools: selectedTools,
    },
  }

  if (options.json) {
    process.stdout.write(`${JSON.stringify(envelope, null, 2)}\n`)
  } else {
    process.stdout.write(formatText(envelope, options.namesOnly))
  }

  return options.failOnIssues && issues.length ? 1 : 0
}

main()
  .then((exitCode) => {
    process.exitCode = exitCode
  })
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 1
  })
