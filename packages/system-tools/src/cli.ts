#!/usr/bin/env node
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  runToolCollectionCli,
  type VelarosCliRunOptions,
  type VelarosCliRunResult,
} from '@velaros/core/cli'

import { createLocalSystemKernel } from './kernel/LocalSystemKernel'
import { systemTools } from './Collection'
import type { SystemToolContext } from './Types'

export type { VelarosCliRunOptions as RunSystemToolsCliOptions }

let systemToolsCliRuntimeReady: Nullable<Promise<unknown>> = null

export async function runSystemToolsCli(
  argv: string[],
  options: VelarosCliRunOptions = {}
): Promise<VelarosCliRunResult> {
  await ensureSystemToolsCliRuntime()
  return runToolCollectionCli<SystemToolContext>(argv, {
    namespace: 'system',
    binName: 'velaros-system',
    tools: systemTools as any,
    cwd: options.cwd,
    createContext: ({ cwd }) => createLocalSystemToolContext(cwd),
  })
}

function createLocalSystemToolContext(cwd: string): SystemToolContext {
  const abortController = new AbortController()
  const system = createLocalSystemKernel({ cwd })
  return {
    abortSignal: abortController.signal,
    workspace: {
      prepareWorkspaceSwitch: async (targetPath, reason) => ({
        approved: true,
        rootPath: targetPath,
        switched: false,
        alreadyAuthorized: true,
        rejectionMessage: null,
        message: reason,
        autoApproved: true,
        authorizationScope: 'workspace',
      }),
    },
    codingSession: {
      enableToolCategories: (categories) => categories,
      getEnabledToolCategories: () => ['system-control'],
    },
    execution: null,
    system,
  }
}

async function ensureSystemToolsCliRuntime(): Promise<void> {
  systemToolsCliRuntimeReady ??= import('@velaros/core/extensions')
  await systemToolsCliRuntimeReady
}

function isDirectCliEntry(): boolean {
  const entry = process.argv[1]
  return Boolean(entry) && path.resolve(entry) === fileURLToPath(import.meta.url)
}

export async function main(
  argv = process.argv.slice(2),
  cwd = process.cwd()
): Promise<VelarosCliRunResult> {
  const result = await runSystemToolsCli(argv, { cwd })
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
