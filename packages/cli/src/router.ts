import { runBrowserToolsCli } from '@velaros/browser-tools/cli'
import {
  formatVelarosCliError,
  formatVelarosCliSuccess,
  VelarosCliError,
  type VelarosCliRunOptions,
  type VelarosCliRunResult,
} from '@velaros/core/cli'
import { runMemoryKnowledgeCli } from '@velaros/memory-knowledge/cli'
import { runOfficeToolsCli } from '@velaros/office-tools/cli'
import { runSystemToolsCli } from '@velaros/system-tools/cli'
import { runWorkspaceCli } from '@velaros/workspace/cli'

import { runAgentCli } from './agent.js'
import { runQualityCli } from './script-adapters.js'

const NamespaceHelp = `VelarOS CLI

Commands:
  help
  workspace ...
  system ...
  browser ...
  office ...
  memory ...
  quality ...
  agent ...
`

const AllNamespaces = ['workspace', 'system', 'browser', 'office', 'memory', 'quality', 'agent']

const NamespaceRunners: Record<
  string,
  (argv: string[], options: VelarosCliRunOptions) => Promise<VelarosCliRunResult> | VelarosCliRunResult
> = {
  workspace: async (argv, options) => (await runWorkspaceCli(argv, options)) as unknown as VelarosCliRunResult,
  system: runSystemToolsCli,
  browser: runBrowserToolsCli,
  office: runOfficeToolsCli,
  memory: runMemoryKnowledgeCli,
  quality: runQualityCli,
  agent: runAgentCli,
}

let velarosCliRuntimeReady: Nullable<Promise<unknown>> = null

export async function runVelarosCli(
  argv: string[],
  options: VelarosCliRunOptions = {}
): Promise<VelarosCliRunResult> {
  const startedAt = Date.now()
  const cwd = options.cwd ?? process.cwd()
  const namespace = argv[0] ?? 'help'
  const json = argv.includes('--json')

  try {
    await ensureVelarosCliRuntime()
    if (namespace === 'help' || namespace === '--help' || namespace === '-h') {
      return formatVelarosCliSuccess({
        namespace: 'root',
        command: 'help',
        cwd,
        durationMs: Date.now() - startedAt,
        result: {
          namespaces: AllNamespaces,
        },
        json,
        text: NamespaceHelp,
      })
    }

    const childArgv = argv.slice(1)
    const runNamespace = NamespaceRunners[namespace]
    if (runNamespace) return await runNamespace(childArgv, { cwd })

    throw new VelarosCliError('UNKNOWN_NAMESPACE', `Unknown namespace: ${namespace}`, 2, {
      namespace,
    })
  } catch (error) {
    return formatVelarosCliError(error, json)
  }
}

async function ensureVelarosCliRuntime(): Promise<void> {
  velarosCliRuntimeReady ??= import('@velaros/core/extensions')
  await velarosCliRuntimeReady
}
