#!/usr/bin/env node
import '@velaros/core/extensions'

import {
  createFileFilterProvider,
  createSecretRedactionProvider,
  createWorkspace,
} from './index.js'

function arg(name: string, fallback?: string): string | undefined {
  const idx = process.argv.indexOf(name)
  return idx >= 0 ? process.argv[idx + 1] : fallback
}

function has(name: string): boolean {
  return process.argv.includes(name)
}

function print(value: unknown): void {
  if (typeof value === 'string') console.log(value)
  else console.log(JSON.stringify(value, null, 2))
}

async function makeWorkspace() {
  return createWorkspace({
    root: process.cwd(),
    providers: {
      fileFilter: createFileFilterProvider({
        exclude: ['node_modules/**', '.git/**', 'dist/**', 'coverage/**'],
      }),
      secretRedaction: createSecretRedactionProvider(),
    },
  })
}

async function main(): Promise<void> {
  const command = process.argv[2]
  const workspace = await makeWorkspace()

  if (!command || command === 'help' || command === '--help') {
    print(`velaros-workspace

Commands:
  status
  read <path> [--start N] [--end N]
  search <query> [--regex]
  symbols <path>
  resolve <path> --exact <snippet>
  resolve <path> --symbol <name> [--kind function|class]
  replace <path> --old <text> --new <text> [--apply]
  json-patch <path> --op add|replace|remove --json-path /a/b [--value json] [--apply]
  journal
`)
    return
  }

  if (command === 'status') {
    print(await workspace.status())
    return
  }

  if (command === 'journal') {
    print(workspace.getJournal())
    return
  }

  if (command === 'read') {
    const file = process.argv[3]
    if (!file) throw new Error('read requires <path>')
    const start = arg('--start') ? Number(arg('--start')) : undefined
    const end = arg('--end') ? Number(arg('--end')) : undefined
    const result = await workspace.read({
      path: file,
      range: start || end ? { startLine: start, endLine: end } : undefined,
    })
    print(result.content ?? result.snapshot)
    return
  }

  if (command === 'search') {
    const query = process.argv[3]
    if (!query) throw new Error('search requires <query>')
    print(await workspace.search({ query, regex: has('--regex') }))
    return
  }

  if (command === 'symbols') {
    const file = process.argv[3]
    if (!file) throw new Error('symbols requires <path>')
    print(await workspace.listSymbols(file))
    return
  }

  if (command === 'resolve') {
    const file = process.argv[3]
    if (!file) throw new Error('resolve requires <path>')
    const exact = arg('--exact')
    const symbol = arg('--symbol')
    const kind = arg('--kind')
    const result = await workspace.resolveTarget({
      path: file,
      target: exact
        ? { exactSnippet: exact }
        : symbol
          ? { symbol: { name: symbol, kind } }
          : undefined,
      expectedMatches: 1,
    })
    print(result)
    return
  }

  if (command === 'replace') {
    const file = process.argv[3]
    if (!file) throw new Error('replace requires <path>')
    const oldText = arg('--old')
    const newText = arg('--new')
    if (!isPresent(oldText) || !isPresent(newText))
      throw new Error('replace requires --old and --new')
    const resolved = await workspace.resolveTarget({
      path: file,
      target: { exactSnippet: oldText },
      expectedMatches: 1,
    })
    if (resolved.status !== 'resolved') {
      print(resolved)
      process.exitCode = 2
      return
    }
    const tx = await workspace.prepareEdit({
      operations: [
        {
          targetId: resolved.target.targetId,
          operation: { type: 'replace_text', oldText, newText },
        },
      ],
    })
    if (has('--apply')) {
      const applied = await workspace.applyEdit({ transactionId: tx.transactionId })
      const validation = await workspace.validate({ transactionId: tx.transactionId })
      print({ transaction: tx, applied, validation })
    } else {
      print(tx)
    }
    return
  }

  if (command === 'json-patch') {
    const file = process.argv[3]
    if (!file) throw new Error('json-patch requires <path>')
    const operation = arg('--op') as 'add' | 'replace' | 'remove' | undefined
    const jsonPath = arg('--json-path')
    const valueRaw = arg('--value')
    if (!operation || !jsonPath) throw new Error('json-patch requires --op and --json-path')
    const target = await workspace.resolveTarget({
      path: file,
      target: { lineHint: { startLine: 1, endLine: 1 } },
    })
    const targetId = target.status === 'resolved' ? target.target.targetId : undefined
    const value = !isPresent(valueRaw) ? undefined : JSON.parse(valueRaw)
    const tx = await workspace.prepareEdit({
      operations: [
        {
          targetId,
          operation: { type: 'json_patch', patches: [{ op: operation, path: jsonPath, value }] },
        },
      ],
    })
    if (has('--apply')) {
      print({
        transaction: tx,
        applied: await workspace.applyEdit({ transactionId: tx.transactionId }),
      })
    } else print(tx)
    return
  }

  throw new Error(`Unknown command: ${command}`)
}

main().catch((error) => {
  console.error(error?.stack ?? error)
  process.exitCode = 1
})
