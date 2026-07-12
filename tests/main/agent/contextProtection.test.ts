import '../../setup/bunExtensions'

import { describe, expect, test } from 'bun:test'

import { ContextBuilder } from '../../../packages/agent-runtime/src/agent/ContextBuilder'
import { createTaskRuntimePromptSegments } from '../../../packages/agent-runtime/src/prompts/segments/task'
import type { ActiveContextArtifact } from '../../../packages/core/src/types'
import {
  ActiveDirectiveLimits,
  isActiveDirectiveArtifact,
} from '../../../src/main/tools/collections/builtin/ActiveDirectives'
import { activeDirectiveTools } from '../../../src/main/tools/collections/builtin/ActiveDirectives.tool'

function makeArtifact(
  input: Partial<ActiveContextArtifact> & Pick<ActiveContextArtifact, 'id' | 'title' | 'content'>
): ActiveContextArtifact {
  return {
    id: input.id,
    kind: input.kind ?? 'requirement',
    scope: input.scope ?? 'session',
    status: input.status ?? 'active',
    sessionId: input.sessionId ?? 'session-1',
    title: input.title,
    content: input.content,
    metadata: input.metadata ?? { directive: true, directiveType: 'process' },
    createdAt: input.createdAt ?? 1,
    updatedAt: input.updatedAt ?? 1,
  }
}

function createActiveContextHarness(initial: ActiveContextArtifact[] = []) {
  let artifacts = [...initial]
  let timestamp = 10

  const context = {
    activeContext: {
      listActiveContextArtifacts: async () => [...artifacts],
      upsertActiveContextArtifact: async (input: {
        id?: string
        kind: ActiveContextArtifact['kind']
        scope?: ActiveContextArtifact['scope']
        status?: ActiveContextArtifact['status']
        title: string
        content: string
        metadata?: Record<string, unknown>
      }) => {
        const existing = artifacts.find((artifact) => artifact.id === input.id)
        const artifact = makeArtifact({
          ...existing,
          ...input,
          id: input.id!,
          sessionId: 'session-1',
          createdAt: existing?.createdAt ?? timestamp,
          updatedAt: timestamp,
        })
        timestamp += 1
        artifacts = [...artifacts.filter((item) => item.id !== artifact.id), artifact]
        return artifact
      },
    },
  }

  return {
    context: context as never,
    read: () => [...artifacts],
  }
}

describe('session context protection', () => {
  test('creates stable distinct ids instead of overwriting every directive without an id', async () => {
    const harness = createActiveContextHarness()
    const execute = activeDirectiveTools.upsert_active_directive.execute

    const first = await execute(
      {
        title: 'Do not restart the app',
        content: 'Do not restart the application during this session.',
        directiveType: 'prohibition',
      },
      harness.context
    )
    const second = await execute(
      {
        title: 'Do not run E2E',
        content: 'Use focused checks only; do not run E2E tests.',
        directiveType: 'process',
      },
      harness.context
    )

    expect(first.directive.id).not.toBe(second.directive.id)
    expect(first.directive.id).toStartWith('active-directive:')
    expect(harness.read().filter(isActiveDirectiveArtifact)).toHaveLength(2)

    await execute(
      {
        title: '  DO NOT RESTART THE APP ',
        content: 'Do not restart unless the user explicitly changes this instruction.',
        directiveType: 'prohibition',
      },
      harness.context
    )
    expect(harness.read().filter(isActiveDirectiveArtifact)).toHaveLength(2)
  })

  test('fails closed when the protected area is full or an id belongs to other state', async () => {
    const full = createActiveContextHarness(
      Array.from({ length: ActiveDirectiveLimits.maxActive }, (_, index) =>
        makeArtifact({
          id: `active-directive:${index}`,
          title: `Rule ${index}`,
          content: `Protected rule ${index}`,
        })
      )
    )

    await expect(
      activeDirectiveTools.upsert_active_directive.execute(
        {
          title: 'One too many',
          content: 'This must not silently displace an existing directive.',
          directiveType: 'requirement',
        },
        full.context
      )
    ).rejects.toThrow('Context protection area already contains')

    const collision = createActiveContextHarness([
      makeArtifact({
        id: 'goal:active',
        title: 'Current goal',
        content: 'Temporary goal state',
        metadata: { goal: true },
      }),
    ])
    await expect(
      activeDirectiveTools.upsert_active_directive.execute(
        {
          id: 'goal:active',
          title: 'Conflicting rule',
          content: 'Must not overwrite goal state.',
          directiveType: 'requirement',
        },
        collision.context
      )
    ).rejects.toThrow('conflicts with non-directive active context')
  })

  test('injects every persisted directive in a protected prompt segment', () => {
    const directives = Array.from({ length: 10 }, (_, index) =>
      makeArtifact({
        id: `legacy-directive:${index}`,
        title: `Protected rule ${index + 1}`,
        content: `Keep rule ${index + 1}`,
      })
    )
    const segments = createTaskRuntimePromptSegments({
      sessionActiveDirectives: directives,
      availableSkills: [],
      toolCapabilityCategories: [],
      recentToolFailures: [],
    } as never)
    const protectedSegment = segments.find(
      (segment) => segment.id === 'runtime.session-active-directives'
    )!

    expect(protectedSegment.retention).toBe('protected')
    expect(protectedSegment.render({})).toContain('Protected rule 10')

    const builder = new ContextBuilder()
      .registerPromptSegment(protectedSegment)
      .registerPromptSegment({
        id: 'runtime.disposable-test-context',
        stability: 'dynamic',
        source: 'runtime',
        priority: 9_000,
        render: () => 'disposable '.repeat(500),
      })
    const built = builder.build(undefined, {}, {
      promptBudget: { profile: 'test-tight', maxChars: 600 },
    })

    expect(built.segments.some((segment) => segment.id === protectedSegment.id)).toBe(true)
    expect(
      built.segments.some((segment) => segment.id === 'runtime.disposable-test-context')
    ).toBe(false)
    expect(built.systemPrompt).toContain('Protected rule 10')
    expect(built.systemPrompt).toContain('ret="protected"')
  })

  test('teaches the model about the protected area even before the first directive exists', () => {
    const segments = createTaskRuntimePromptSegments({
      sessionActiveDirectives: [],
      availableSkills: [],
      toolCapabilityCategories: [
        {
          tools: [
            { name: 'list_active_directives' },
            { name: 'upsert_active_directive' },
            { name: 'archive_active_directive' },
          ],
        },
      ],
      recentToolFailures: [],
    } as never)
    const lifecycleSegment = segments.find(
      (segment) => segment.id === 'runtime.session-active-directive-tools'
    )!

    expect(lifecycleSegment.when?.({})).toBe(true)
    expect(lifecycleSegment.retention).toBe('protected')
    expect(lifecycleSegment.render({})).toContain('上下文保护区')
    expect(lifecycleSegment.render({})).toContain('立即用 upsert_active_directive 固定')
    expect(lifecycleSegment.render({})).toContain('不要只在回复里口头承诺')
  })
})
