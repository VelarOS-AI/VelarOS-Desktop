// 用途：为连通探针或显式真实案例复跑创建隔离、无凭据的工作区快照。
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'

import type {
  JourneySetup,
  LegSpec,
  SessionHandle,
  SessionSpec,
} from '@velaros-ai/agent-lab/protocol'

import { materializeCorpusFixture } from './corpus/FixtureMaterializer'

const execFileAsync = promisify(execFile)
const DefaultFixtureRoot = join(tmpdir(), 'velaros-agent-lab-real-tasks')

export function resolveAgentLabFixtureRoot(): string {
  return resolve(process.env.VELAR_AGENT_LAB_WORKSPACES ?? DefaultFixtureRoot)
}

function safeSegment(value: string): string {
  return value.replaceAll(/[^a-zA-Z0-9._-]/g, '-').slice(0, 180)
}

function assertOwnedPath(candidate: string): void {
  const relation = relative(resolveAgentLabFixtureRoot(), resolve(candidate))
  if (!relation || relation.startsWith('..') || isAbsolute(relation)) {
    throw new Error(`Refusing to mutate a non-trial workspace: ${candidate}`)
  }
}

async function prepareCase(root: string, setup: JourneySetup): Promise<void> {
  const kind = setup.parameters.kind
  const sourcePath = setup.parameters.sourcePath
  const reference = setup.parameters.reference
  if (
    (kind !== 'git' && kind !== 'archive' && kind !== 'manual') ||
    typeof sourcePath !== 'string' ||
    !sourcePath.trim() ||
    typeof reference !== 'string' ||
    !reference.trim()
  ) {
    throw new Error('Real-task replay requires kind, sourcePath, and reference')
  }
  const source = resolve(sourcePath)
  if (kind === 'git') {
    await execFileAsync('git', ['clone', '--quiet', '--shared', '--no-checkout', source, root])
    await execFileAsync('git', ['checkout', '--quiet', '--detach', reference], { cwd: root })
    return
  }
  await mkdir(root, { recursive: true })
  await cp(source, root, { recursive: true, force: false, errorOnExist: true })
}

export function resolveFixtureRoot(spec: SessionSpec, workspaceKey = spec.trial.id): string {
  const trialDigest = createHash('sha256').update(workspaceKey).digest('hex').slice(0, 10)
  const workspaceName =
    workspaceKey === spec.trial.id
      ? safeSegment(spec.trial.journeyId).slice(0, 80)
      : safeSegment(workspaceKey).slice(0, 140)
  return join(resolveAgentLabFixtureRoot(), `${workspaceName}-${trialDigest}`)
}

export async function prepareFixture(
  session: SessionHandle,
  setup: JourneySetup | null
): Promise<void> {
  if (!setup) throw new Error('Desktop Agent Lab requires an explicit setup')
  const root = session.metadata.workspaceRoot
  if (typeof root !== 'string') throw new Error('Trial workspace root is missing')
  assertOwnedPath(root)
  await rm(root, { recursive: true, force: true })
  if (setup.adapter === 'desktop-directory-snapshot') {
    await prepareCase(root, setup)
  } else if (
    setup.adapter === 'desktop-system-corpus' ||
    setup.adapter === 'desktop-project-corpus' ||
    setup.adapter === 'desktop-browser-corpus'
  ) {
    const taskId = setup.parameters.taskId
    if (typeof taskId !== 'string' || !taskId.trim()) {
      throw new Error(`${setup.adapter} requires taskId`)
    }
    await mkdir(root, { recursive: true })
    await materializeCorpusFixture(root, taskId)
  } else if (setup.adapter === 'desktop-fixture' && setup.parameters.fixture === 'driver-probe') {
    await mkdir(root, { recursive: true })
    await writeFile(join(root, 'README.md'), '# Desktop Agent Lab driver probe\n', 'utf8')
  } else {
    throw new Error(`Unknown Desktop Agent Lab setup adapter: ${setup.adapter}`)
  }
  await writeFile(
    join(root, '.agent-lab-fixture.json'),
    `${JSON.stringify({ schema: 'velaros/agent-lab-fixture@2', adapter: setup.adapter, trialId: session.metadata.trialId }, null, 2)}\n`,
    'utf8'
  )
}

export async function applyLegMutation(_session: SessionHandle, leg: LegSpec): Promise<void> {
  if (Object.hasOwn(leg.driverParameters, 'prepare')) {
    throw new Error('Scripted task mutations were retired; replay a real snapshot instead')
  }
}
