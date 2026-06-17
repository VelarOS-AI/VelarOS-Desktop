#!/usr/bin/env bun

import {
  evaluateContextAttentionReplayRecords,
  loadContextAttentionReplayJsonl,
} from '../packages/agent-runtime/src/agent/context/ContextAttentionReplayHarness'

interface CliOptions {
  inputs: string[]
  json: boolean
  help: boolean
}

function printHelp(): void {
  console.log(`VelarOS context attention replay harness

Usage:
  bun run scripts:run context:replay -- --input ./replays/routes.jsonl --json
  bun scripts/contextAttentionReplay.ts ./replays/routes.jsonl

Options:
  --input <path>  JSONL replay file. Can be repeated.
  --json          Print full JSON summary.
  -h, --help      Show this help.
`)
}

function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = {
    inputs: [],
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

    if (arg === '--input') {
      const value = argv[index + 1]
      if (!value) throw new Error('--input requires a file path')
      options.inputs.push(value)
      index += 1
      continue
    }

    if (arg.startsWith('--input=')) {
      options.inputs.push(arg.slice('--input='.length))
      continue
    }

    if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`)
    options.inputs.push(arg)
  }

  return options
}

function printTextSummary(summary: ReturnType<typeof evaluateContextAttentionReplayRecords>): void {
  console.log('Context Attention Replay Summary')
  console.log(`records: ${summary.totalRecords}`)
  console.log(`modes: ${summary.modes.join(', ') || '(none)'}`)
  console.log(`originalTokens: ${summary.totals.originalTokens}`)
  console.log(`routedTokens: ${summary.totals.routedTokens}`)
  console.log(`tokenReduction: ${summary.totals.tokenReduction}`)
  console.log(`handleBlocks: ${summary.totals.handleBlocks}`)
  console.log(`summaryBlocks: ${summary.totals.summaryBlocks}`)
  console.log(`droppedBlocks: ${summary.totals.droppedBlocks}`)
  console.log(`fatalViolations: ${summary.totals.fatalViolations}`)
  console.log(`hardRetentionViolations: ${summary.totals.hardRetentionViolations}`)
  console.log(`failureEvidenceRetainedRate: ${summary.totals.failureEvidenceRetainedRate}`)
  console.log(`pinnedEvidenceRetainedRate: ${summary.totals.pinnedEvidenceRetainedRate}`)
  console.log(`statefulToolRetainedRate: ${summary.totals.statefulToolRetainedRate}`)
  console.log(`recallToolResidentRate: ${summary.totals.recallToolResidentRate}`)
}

async function main(): Promise<void> {
  const options = parseArgs(Bun.argv.slice(2))
  if (options.help) {
    printHelp()
    return
  }

  if (options.inputs.length === 0) {
    throw new Error('No replay JSONL input provided. Use --input <path>.')
  }

  const records = loadContextAttentionReplayJsonl(options.inputs)
  const summary = evaluateContextAttentionReplayRecords(records)
  if (options.json) {
    console.log(JSON.stringify(summary))
    return
  }

  printTextSummary(summary)
}

main().catch((error) => {
  console.error(String(error instanceof Error ? error.message : error))
  process.exitCode = 1
})
