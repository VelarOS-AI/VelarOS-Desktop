#!/usr/bin/env bun
import { pathToFileURL } from 'node:url'

import { booleanFlag, parseFlagArgs } from './lib/arg-parser.mjs'
import {
  cleanupWorkspaceToolSmoke,
  runWorkspaceToolSmoke,
} from './lib/workspace-tool-runner.mjs'

const SmokeFlagSpecs = [
  booleanFlag(['--json'], 'json'),
  booleanFlag(['--keep'], 'keep'),
]

function parseArgs(argv) {
  return parseFlagArgs(
    argv,
    {
      json: false,
      keep: false,
    },
    SmokeFlagSpecs,
    {
      label: 'workspace tool smoke argument',
    }
  )
}

function printTextReport(report, options) {
  console.info(`workspace tool smoke: ${report.status}`)
  console.info(`workspace: ${report.workspaceRoot}${options.keep ? '' : ' (removed)'}`)
  for (const result of report.results) {
    console.info(`  ${result.status} ${result.name} ${result.durationMs}ms`)
  }
  if (report.status !== 'passed') {
    console.info(`error: ${report.error}`)
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const report = await runWorkspaceToolSmoke()
  await cleanupWorkspaceToolSmoke(report, options)

  if (options.json) {
    console.info(JSON.stringify(report, null, 2))
  } else {
    printTextReport(report, options)
  }
  process.exitCode = report.status === 'passed' ? 0 : 1
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
