// 用途：组装 Desktop Journey 目录、执行体 Driver、Detector 与 Verifier，供 CLI 和包级 run 接缝消费。
import { execFile } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { createBuiltinDetectors, DetectorRegistry } from '@velaros-ai/agent-lab/detect'
import type { JourneySpec } from '@velaros-ai/agent-lab/protocol'
import type { AgentLabRuntime } from '@velaros-ai/agent-lab/runner'

import { DesktopJourneyCatalog } from './Catalog'
import { createDesktopDriver } from './Driver'
import { resolvePlatformWorkspaceRoot } from './PlatformWorkspace'
import type { DesktopAgentLabSessionTarget } from './SessionTopology'
import { createDesktopVerifierRegistry } from './Verifier'

const execFileAsync = promisify(execFile)
const DesktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

async function commit(root: string): Promise<string | null> {
  return execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: root })
    .then((result) => result.stdout.trim() || null)
    .catch(() => null)
}

function detectorRegistry(): DetectorRegistry {
  const registry = new DetectorRegistry()
  for (const detector of createBuiltinDetectors()) registry.register(detector)
  return registry
}

export async function createAgentLabRuntime(
  catalog: readonly JourneySpec[] = DesktopJourneyCatalog,
  options: { readonly sessionTarget?: DesktopAgentLabSessionTarget } = {}
): Promise<AgentLabRuntime> {
  const journeys = new Map(catalog.map((journey) => [journey.id, journey]))
  const platformRoot = resolvePlatformWorkspaceRoot()
  const [sourceCommit, consumerCommit] = await Promise.all([
    commit(platformRoot),
    commit(DesktopRoot),
  ])
  return {
    detectors: detectorRegistry(),
    verifiers: createDesktopVerifierRegistry(),
    workspaceRoot: null,
    sourceCommit,
    consumerCommit,
    getJourney: (trial) => {
      const journey = journeys.get(trial.journeyId)
      if (!journey || journey.version !== trial.journeyVersion) {
        throw new Error(
          `Unknown Desktop journey revision: ${trial.journeyId}@${trial.journeyVersion}`
        )
      }
      return journey
    },
    resolveDriver: (trial) => {
      const journey = journeys.get(trial.journeyId)
      if (!journey) throw new Error(`Unknown Desktop journey: ${trial.journeyId}`)
      return createDesktopDriver({ trial, journey, sessionTarget: options.sessionTarget })
    },
  }
}

export default createAgentLabRuntime
