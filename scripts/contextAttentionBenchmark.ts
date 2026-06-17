#!/usr/bin/env bun

import {
  evaluateContextAttentionReplayBenchmark,
  loadContextAttentionBenchmarkManifest,
} from '../packages/agent-runtime/src/agent/context/ContextAttentionReplayBenchmark'

interface CliOptions {
  manifest: Nullable<string>
  json: boolean
  help: boolean
}

function printHelp(): void {
  console.log(`VelarOS context attention benchmark

Usage:
  bun run scripts:run context:benchmark -- --manifest ./replays/manifest.json --json
  bun scripts/contextAttentionBenchmark.ts --manifest ./replays/manifest.json

Options:
  --manifest <path>  Benchmark manifest JSON.
  --json             Print full JSON benchmark result.
  -h, --help         Show this help.
`)
}

function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = {
    manifest: null,
    json: false,
    help: false,
  }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      options.help = true
      continue
    }

    if (arg === '--json') {
      options.json = true
      continue
    }

    if (arg === '--manifest') {
      const value = argv[index + 1]
      if (!value) throw new Error('--manifest requires a file path')
      options.manifest = value
      index += 1
      continue
    }

    if (arg.startsWith('--manifest=')) {
      options.manifest = arg.slice('--manifest='.length)
      continue
    }

    if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`)
    if (options.manifest) throw new Error(`Unexpected positional argument: ${arg}`)
    options.manifest = arg
  }

  return options
}

function printTextSummary(
  result: ReturnType<typeof evaluateContextAttentionReplayBenchmark>
): void {
  console.log('Context Attention Benchmark')
  console.log(`name: ${result.name}`)
  console.log(`passed: ${result.passed}`)
  console.log(`records: ${result.evaluation.totalRecords}`)
  console.log(`cases: ${result.evaluatedCases}/${result.totalCases}`)
  console.log(`tokenReduction: ${result.evaluation.totals.tokenReduction}`)
  console.log(`fatalViolations: ${result.evaluation.totals.fatalViolations}`)
  console.log(`hardRetentionViolations: ${result.evaluation.totals.hardRetentionViolations}`)
  console.log(`failures: ${result.failures.length}`)
  result.failures.slice(0, 10).forEach((failure) => {
    console.log(`- [${failure.scope}] ${failure.message}`)
  })
}

async function main(): Promise<void> {
  const options = parseArgs(Bun.argv.slice(2))
  if (options.help) {
    printHelp()
    return
  }

  if (!options.manifest) {
    throw new Error('No benchmark manifest provided. Use --manifest <path>.')
  }

  const manifest = loadContextAttentionBenchmarkManifest(options.manifest)
  const result = evaluateContextAttentionReplayBenchmark(manifest)
  if (options.json) {
    console.log(JSON.stringify(result))
  } else {
    printTextSummary(result)
  }
  if (!result.passed) process.exitCode = 1
}

main().catch((error) => {
  console.error(String(error instanceof Error ? error.message : error))
  process.exitCode = 1
})
