#!/usr/bin/env node
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  runToolCollectionCli,
  VelarosCliError,
  type VelarosCliRunOptions,
  type VelarosCliRunResult,
} from '@velaros/core/cli'

import { knowledgeTools, memoryTools } from './index'
import type { MemoryToolContext } from './Types'

export type { VelarosCliRunOptions as RunMemoryCliOptions }

const memoryCliTools = {
  ...memoryTools,
  ...knowledgeTools,
}

let memoryCliRuntimeReady: Nullable<Promise<unknown>> = null

export async function runMemoryCli(
  argv: string[],
  options: VelarosCliRunOptions = {}
): Promise<VelarosCliRunResult> {
  await ensureMemoryCliRuntime()
  return runToolCollectionCli<MemoryToolContext>(argv, {
    namespace: 'memory',
    binName: 'velaros-memory',
    tools: memoryCliTools as any,
    cwd: options.cwd,
    createContext: () => ({
      abortSignal: new AbortController().signal,
      sessionId: 'local-cli',
      memory: createHostRequiredProxy('memory') as any,
      knowledge: createHostRequiredProxy('knowledge') as any,
      system: createHostRequiredProxy('system') as any,
    }),
    resolveToolAvailability: ({ name }) => ({
      available: false,
      reason: 'host-runtime-required',
      message: `Tool requires host capability: ${name}`,
    }),
  })
}

function createHostRequiredProxy(capability: string): Record<string, unknown> {
  return new Proxy(
    {},
    {
      get: (_target, property) => async () => {
        throw new VelarosCliError(
          'HOST_CAPABILITY_REQUIRED',
          `The ${capability}.${String(property)} capability requires a VelarOS host runtime.`,
          1,
          { capability: `${capability}.${String(property)}` }
        )
      },
    }
  )
}

async function ensureMemoryCliRuntime(): Promise<void> {
  memoryCliRuntimeReady ??= import('@velaros/core/extensions')
  await memoryCliRuntimeReady
}

function isDirectCliEntry(): boolean {
  const entry = process.argv[1]
  return Boolean(entry) && path.resolve(entry) === fileURLToPath(import.meta.url)
}

export async function main(
  argv = process.argv.slice(2),
  cwd = process.cwd()
): Promise<VelarosCliRunResult> {
  const result = await runMemoryCli(argv, { cwd })
  const stream = result.exitCode === 0 ? process.stdout : process.stderr
  stream.write(result.text)
  process.exitCode = result.exitCode
  return result
}

if (isDirectCliEntry()) {
  main().catch((error) => {
    const message = error instanceof Error ? error.stack ?? error.message : String(error)
    process.stderr.write(`${message}\n`)
    process.exitCode = 1
  })
}
