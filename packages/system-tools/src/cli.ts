#!/usr/bin/env node
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  runToolCollectionCli,
  VelarosCliError,
  type VelarosCliRunOptions,
  type VelarosCliRunResult,
} from '@velaros/core/cli'
import { WorkspaceRootSource } from '@velaros/core/constants/workspaceSpaces'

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
    system: {
      getOverview: () => ({
        activeWorkspaceRoot: cwd,
        browserSiteContext: null,
        providers: [
          {
            id: 'local-cli',
            label: 'Local CLI',
            capabilities: ['run-command'],
          },
        ],
        workspaceRoots: [{ path: cwd, active: true, exists: true, removable: false, source: WorkspaceRootSource.Project }],
      }) as any,
      inspectEnvironment: async (commands = []) => ({
        cwd,
        shell: toNullable(process.env.SHELL),
        path: process.env.PATH ?? '',
        commands: commands.map((command) => ({
          command,
          available: false,
          path: null,
        })),
      }) as any,
      getSystemMetrics: hostCapabilityRequired('system.getSystemMetrics'),
      globalSearch: hostCapabilityRequired('system.globalSearch'),
      discoverProjects: hostCapabilityRequired('system.discoverProjects'),
      listRecentProjects: hostCapabilityRequired('system.listRecentProjects'),
      inferActiveProject: hostCapabilityRequired('system.inferActiveProject'),
      getProjectContext: hostCapabilityRequired('system.getProjectContext'),
      readRecentLogs: hostCapabilityRequired('system.readRecentLogs'),
      associateProcessesWithProjects: hostCapabilityRequired('system.associateProcessesWithProjects'),
      summarizeCurrentDevEnvironment: hostCapabilityRequired('system.summarizeCurrentDevEnvironment'),
      diagnoseDevRuntime: hostCapabilityRequired('system.diagnoseDevRuntime'),
      listOpenPorts: hostCapabilityRequired('system.listOpenPorts'),
      listBackgroundTasks: hostCapabilityRequired('system.listBackgroundTasks'),
      listWorkspaceRoots: () => [
        { path: cwd, active: true, exists: true, removable: false, source: WorkspaceRootSource.Project },
      ],
      removeWorkspaceRoot: () => [
        { path: cwd, active: true, exists: true, removable: false, source: WorkspaceRootSource.Project },
      ],
      refreshShellEnvironment: hostCapabilityRequired('system.refreshShellEnvironment'),
      openPath: hostCapabilityRequired('system.openPath'),
      revealPath: hostCapabilityRequired('system.revealPath'),
      openApplication: hostCapabilityRequired('system.openApplication'),
      runCommand: hostCapabilityRequired('system.runCommand'),
      canRefreshShellEnvironment: () => false,
      canStartBackgroundCommands: () => false,
    },
  }
}

async function ensureSystemToolsCliRuntime(): Promise<void> {
  systemToolsCliRuntimeReady ??= import('@velaros/core/extensions')
  await systemToolsCliRuntimeReady
}

function hostCapabilityRequired<TArgs extends unknown[], TResult>(
  capability: string
): (...args: TArgs) => Promise<TResult> {
  return async () => {
    throw new VelarosCliError(
      'HOST_CAPABILITY_REQUIRED',
      `The ${capability} capability requires a VelarOS host runtime.`,
      1,
      { capability }
    )
  }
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
