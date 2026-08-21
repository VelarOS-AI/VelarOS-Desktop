import { createHash } from 'node:crypto'

import { parseRealTaskCase, type RealTaskCase } from '@velaros-ai/agent-lab/workload'

export interface DesktopTaskFixtureFile {
  readonly path: string
  readonly content: string
  readonly executable?: boolean
}

export interface DesktopTaskFixture {
  readonly files?: readonly DesktopTaskFixtureFile[]
  readonly directories?: readonly string[]
  readonly parameters?: Readonly<Record<string, unknown>>
}

export interface DesktopTaskDefinition {
  readonly id: string
  readonly title: string
  readonly prompt: string
  readonly surface: 'system' | 'project' | 'browser'
  readonly coverage: RealTaskCase['coverage']
  readonly fixture: DesktopTaskFixture
  readonly acceptance: RealTaskCase['acceptance']
  readonly labels: readonly string[]
  /** Ordinary tasks share the durable workspace; only tasks that require isolation opt out. */
  readonly workspaceIsolation?: 'shared' | 'isolated'
}

const CuratedAt = Date.parse('2026-08-03T12:00:00.000Z')

const MethodReferences = Object.freeze({
  system: [
    {
      title: 'OSWorld execution-based evaluation',
      url: 'https://github.com/xlang-ai/OSWorld',
    },
    {
      title: 'Terminal-Bench task and verifier structure',
      url: 'https://github.com/harbor-framework/terminal-bench',
    },
  ],
  project: [
    {
      title: 'Terminal-Bench task and verifier structure',
      url: 'https://github.com/harbor-framework/terminal-bench',
    },
  ],
  browser: [
    {
      title: 'WebArena realistic reproducible web environment',
      url: 'https://github.com/web-arena-x/webarena',
    },
    {
      title: 'WebArena Verified verification-driven evaluation',
      url: 'https://openreview.net/forum?id=CSIo4D7xBG',
    },
  ],
} satisfies Record<DesktopTaskDefinition['surface'], ReadonlyArray<{ title: string; url: string }>>)

function fixtureAdapter(surface: DesktopTaskDefinition['surface']): string {
  if (surface === 'browser') return 'desktop-browser-corpus'
  if (surface === 'project') return 'desktop-project-corpus'
  return 'desktop-system-corpus'
}

function fixtureDigest(fixture: DesktopTaskFixture): string {
  return createHash('sha256').update(JSON.stringify(fixture)).digest('hex')
}

export function createDesktopTaskCase(definition: DesktopTaskDefinition): RealTaskCase {
  return parseRealTaskCase({
    schema: 'agent-lab/real-task-case@3',
    id: definition.id,
    version: 1,
    createdAt: CuratedAt,
    origin: {
      kind: 'curated',
      rationale:
        '来自真实桌面工作流能力单元；任务使用隔离初始状态和执行后外部真值验收，不以工具调用名称或回答关键词代替完成结果。',
      references: MethodReferences[definition.surface],
    },
    title: definition.title,
    prompt: definition.prompt,
    source: 'curated',
    surface: definition.surface,
    coverage: definition.coverage,
    workspace: {
      adapter: fixtureAdapter(definition.surface),
      parameters: {
        taskId: definition.id,
        isolation: definition.workspaceIsolation ?? 'shared',
        ...(definition.fixture.parameters ?? {}),
      },
      reference: 'corpus-v1',
      digest: fixtureDigest(definition.fixture),
    },
    acceptance: definition.acceptance,
    privacy: {
      classification: 'shareable',
      reviewNote: '任务只包含匿名合成资料、隔离服务和确定性预期状态，不含凭据或用户数据。',
    },
    labels: ['real-task', 'coverage-corpus', definition.surface, ...definition.labels],
  })
}

export function indexTaskDefinitions(
  definitions: readonly DesktopTaskDefinition[]
): ReadonlyMap<string, DesktopTaskDefinition> {
  const entries = new Map<string, DesktopTaskDefinition>()
  const coverageCells = new Set<string>()
  for (const definition of definitions) {
    if (entries.has(definition.id)) throw new Error(`Duplicate task id: ${definition.id}`)
    const cell = `${definition.surface}\u0000${definition.coverage.capability}\u0000${definition.coverage.objective}`
    if (coverageCells.has(cell)) throw new Error(`Duplicate coverage cell: ${definition.id}`)
    coverageCells.add(cell)
    entries.set(definition.id, definition)
  }
  return entries
}
