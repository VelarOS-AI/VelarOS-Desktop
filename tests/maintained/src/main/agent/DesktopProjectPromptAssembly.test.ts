import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'

import {
  AgentSkillRepository,
  ContextBuilder,
  createBuiltInPromptRegistry,
  createSelectedSkillPromptSegment,
  PrimaryAgentProfile,
  PromptStateBuilder,
  rewriteCanonicalToolReferences,
  SubAgentDispatcher,
} from '@velaros-ai/agent'
import type { ExecutionModeId } from '@velaros-ai/agent/protocol'
import { asSchema } from 'ai'
import { mock } from 'bun:test'

import { desktopAgentExtensionTools } from '../../../../../src/agent-engines/main/runtime/AgentEngineExtensionTools'
import { createProjectBundledModDefinition } from '../../../../../src/mods/project/manifest'
import { CodingSessionTracker } from '../../../../../src/main/agent/CodingSessionTracker'
import { DesktopPromptFeaturePolicy } from '../../../../../src/main/agent/PromptFeaturePolicy'
import {
  createDesktopAgentCapabilityPorts,
  DesktopSubAgentTypeProvider,
} from '../../../../../src/main/agent/DesktopAgentRuntimePolicy'
import { DesktopWorkspacePromptContributor } from '../../../../../src/main/agent/DesktopWorkspacePromptContributor'
import { scanBundledSkills } from '../../../../../src/main/agent/skills/BundledSkillCatalog'
import { BuiltinProvider } from '../../../../../src/main/tools/BuiltinProvider'
import { ToolRegistry } from '../../../../../src/main/tools/ToolRegistry'
import type { ToolContext } from '../../../../../src/main/tools/ToolTypes'

import {
  assertCurrentProjectPrompt,
  assertReadonlyProjectRole,
  DesktopPromptSourceFiles,
  readPromptSourceLiterals,
} from './projectPromptAudit'

mock.module('electron', () => ({ app: { getAppPath: () => resolve('.') } }))
const { BundledSkillProvider } =
  await import('../../../../../src/main/agent/skills/BundledSkillProvider')

function createPromptFixture() {
  const typeProvider = new DesktopSubAgentTypeProvider()
  const dispatcher = new SubAgentDispatcher(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    typeProvider
  )
  const project = createProjectBundledModDefinition()
  const registry = new ToolRegistry().registerProvider(new BuiltinProvider())
  for (const [name, definition] of Object.entries(project.bindings.tools)) {
    registry.register(name, definition, definition.category)
  }
  const selectedSkillIds = ['proposal']
  const skills = new AgentSkillRepository([
    new BundledSkillProvider({
      roleIds: ['primary-agent', 'coder', 'chat', 'operator', 'architect', 'browser'],
      isSkillEnabled: () => true,
      enabledStateVersion: () => 'prompt-audit',
    }),
  ])
  const names = registry.names.filter(
    (name) =>
      name.startsWith('project:') || /^(?:agent|tooling|context|plan|goal|proposal):/u.test(name)
  )
  const categories = [...new Set(names.map((name) => registry.getDescriptor(name)!.categoryId))]
  const codingSession = new CodingSessionTracker(categories, [], categories, [], {
    activeWorkspaceSpace: 'project',
    activeToolCategories: categories,
    allowedToolCategories: categories,
    toolSurfaceProfile: 'direct',
  })
  let aliases: Record<string, string> = {}
  const execution = { getCurrentPlan: () => [], getCurrentExecutionAdvice: () => null }
  const context = {
    abortSignal: new AbortController().signal,
    locale: 'zh-CN',
    sessionId: 'desktop-prompt-audit',
    role: { id: 'primary-agent' },
    codingSession,
    capabilityPorts: { promptContributors: [DesktopWorkspacePromptContributor] },
    project: { getRootPath: () => resolve('.'), codeAnalysisAvailable: () => true },
    hasProjectRoot: () => true,
    isToolSystemEnabled: () => true,
    isToolCategoryRuntimeAvailable: () => true,
    setCurrentVisibleToolSurfaceProfiles: () => {},
    setCurrentVisibleToolTransportNames: (value: Record<string, string>) => {
      aliases = value
    },
    execution,
    getSubAgentDispatchCatalog: () => dispatcher.describeDispatchCatalog(),
    dispatchSubAgent: async () => {
      throw new Error('Prompt assembly does not execute dispatch')
    },
    runAgentWorkflow: async () => {
      throw new Error('Prompt assembly does not execute workflows')
    },
    listToolCategories: () => registry.getOverview(),
    skills: {
      listRoleSkills: () => skills.listSkillsForRole('primary-agent', selectedSkillIds, 'project'),
    },
  } as unknown as ToolContext
  const profile = new PrimaryAgentProfile(
    {
      getSkillMarkdownForRole: (...args) => skills.getSkillMarkdownForRole(...args),
      listSkillsForRole: (role, selected, scope, features) =>
        skills.listSkillsForRole(role, selected, scope, undefined, features),
    },
    { getToolCategoryId: (name) => registry.getDescriptor(name)!.categoryId }
  )
  return {
    registry,
    context,
    names,
    skills,
    typeProvider,
    async build(
      executionModes: ExecutionModeId[],
      contextPhase: 'bootstrap' | 'operational' = 'operational',
      readonlyType?: string
    ) {
      const descriptor = readonlyType ? typeProvider.getDescriptor(readonlyType) : undefined
      const blocked = new Set(
        createDesktopAgentCapabilityPorts().delegationPolicy?.blockedToolNames ?? []
      )
      const visibleNames = descriptor
        ? names.filter(
            (name) =>
              descriptor.toolCategories.includes(registry.getDescriptor(name)!.categoryId) &&
              !blocked.has(name) &&
              registry.getDescriptor(name)!.role !== 'control'
          )
        : names
      const roleResolution = profile.resolve({
        knownToolNames: visibleNames,
        selectedSkillIds,
        activeCapabilityScope: 'project',
        allowSubAgents: !descriptor,
      })
      const runtime = await new PromptStateBuilder(DesktopPromptFeaturePolicy).build({
        toolContext: { ...context, execution },
        roleResolution,
        executionModes,
        contextPhase,
        messages: [{ role: 'user', content: '请先梳理项目缓存的问题和修改方案。' }],
      })
      const built = new ContextBuilder(createBuiltInPromptRegistry())
        .withPromptSegments([
          createSelectedSkillPromptSegment(roleResolution.skillMarkdown),
          ...runtime.segments,
        ])
        .build(undefined, { facts: runtime.facts })
      const tools = registry.toAiTools(context, [...roleResolution.allowedTools])
      return {
        built,
        tools,
        providerPrompt: rewriteCanonicalToolReferences(built.systemPrompt, aliases),
      }
    },
  }
}

void test('Desktop assembles current project instructions, selected skills, and provider schemas in every execution mode', async () => {
  const fixture = createPromptFixture()
  for (const phase of ['bootstrap', 'operational'] as const)
    for (const modes of [[], ['plan'], ['goal'], ['plan', 'goal']] satisfies ExecutionModeId[][]) {
      const { built, tools, providerPrompt } = await fixture.build(modes, phase)
      assert.ok(tools.agent__dispatch)
      assert.ok(tools.agent__run_workflow)
      const ids = [...providerPrompt.matchAll(/^"([^"]+)"：(默认只读|按授权工具执行)/gmu)].map(
        (match) => match[1]
      )
      assert.deepEqual(
        ids,
        fixture.typeProvider.listDescriptors().map((descriptor) => descriptor.id)
      )
      assert.ok(
        providerPrompt.includes(
          `新建省略时使用 ${JSON.stringify(fixture.typeProvider.defaultTypeId)}`
        )
      )
      for (const descriptor of fixture.typeProvider.listDescriptors()) {
        assert.ok(
          providerPrompt.includes(
            `${JSON.stringify(descriptor.id)}：${descriptor.readonlyDefault ? '默认只读' : '按授权工具执行'}`
          )
        )
        if (descriptor.description) assert.ok(providerPrompt.includes(descriptor.description))
      }
      assert.ok(built.segments.some((part) => part.id === 'runtime.active-workspace-contract'))
      assert.match(providerPrompt, /当前是项目工作区/u)
      assertCurrentProjectPrompt(providerPrompt, `provider prompt ${modes.join(',')}`)
      const proposal = fixture.skills.readSkillForRole(
        'primary-agent',
        'proposal',
        ['proposal'],
        'project'
      )
      assert.ok(proposal)
      assert.match(proposal.markdown, /project:file/u)
      assert.match(proposal.markdown, /project:change/u)
      assertCurrentProjectPrompt(proposal.markdown, 'loaded proposal skill')
      for (const name of [
        'project__list',
        'project__read',
        'project__search',
        'project__run',
        'project__file',
        'project__edit',
        'project__change',
        'project__code',
        'project__code-analysis',
      ]) {
        assert.ok(tools[name], `${name} must survive provider projection`)
        const modelSurface = JSON.stringify({
          description: tools[name]!.description,
          schema: asSchema(tools[name]!.inputSchema!).jsonSchema,
        })
        assertCurrentProjectPrompt(modelSurface, `${name} provider schema`)
      }
      assert.match(tools.project__edit!.description!, /fileRef/u)
      assert.match(tools.project__edit!.description!, /range/u)
      assert.match(tools.project__edit!.description!, /match/u)
      assert.match(tools.project__edit!.description!, /reuse/u)
      assert.match(tools.project__change!.description!, /changeRef/u)
    }
})

void test('Desktop readonly role assembly excludes dispatch catalog, workflow and Project write tools', async () => {
  const fixture = createPromptFixture()
  for (const role of fixture.typeProvider
    .listDescriptors()
    .filter((descriptor) => descriptor.readonlyDefault)) {
    for (const phase of ['bootstrap', 'operational'] as const) {
      const { built, tools, providerPrompt } = await fixture.build([], phase, role.id)
      assert.ok(tools.project__read)
      for (const name of [
        'agent__dispatch',
        'agent__run_workflow',
        'project__file',
        'project__edit',
        'project__change',
      ])
        assert.equal(tools[name], undefined, `${role.id} must not receive ${name}`)
      assert.doesNotMatch(providerPrompt, /本轮可用 subagent_type/u)
      assert.ok(!built.segments.some((segment) => segment.id === 'runtime.sub-agent-dispatch'))
    }
  }
})

void test('every shipped skill loads through the Desktop catalog with current Project references', () => {
  const scan = scanBundledSkills(resolve('resources/skills'))
  assert.deepEqual(scan.defects, [])
  assert.ok(scan.records.length >= 13)
  for (const skill of scan.records) {
    assertCurrentProjectPrompt(`${skill.description}\n${skill.markdown}`, skill.id)
  }
})

void test('external engine project search describes the symbol operation its schema actually exposes', () => {
  const specs = desktopAgentExtensionTools.codexSpecs()
  assert.equal(specs.length, 1)
  const spec = specs[0]!
  assert.match(String(spec.description), /symbols/u)
  assert.doesNotMatch(String(spec.description), /dependencies|project:query-code/u)
  assert.deepEqual((spec.inputSchema as { required: string[] }).required, ['query'])
  const captured: Record<string, unknown>[] = []
  desktopAgentExtensionTools.claudeServer(resolve('.'), {
    tool(
      name: string,
      description: string,
      schema: Record<string, unknown>,
      _execute: unknown,
      options: unknown
    ) {
      captured.push({ name, description, schema: Object.keys(schema), options })
      return {}
    },
    createSdkMcpServer(options: { instructions?: string }) {
      captured.push({ instructions: options.instructions })
      return {}
    },
  } as unknown as Parameters<typeof desktopAgentExtensionTools.claudeServer>[1])
  assert.match(JSON.stringify(captured), /project symbols definitions symbol name/u)
  assert.doesNotMatch(JSON.stringify(captured), /dependencies|project:query-code/u)
})

void test('every reviewed Desktop injection source and readonly role follows the current protocol', () => {
  const paths = Object.values(DesktopPromptSourceFiles).flat()
  assert.equal(new Set(paths).size, paths.length)
  for (const path of paths) assertCurrentProjectPrompt(readPromptSourceLiterals(path), path)
  for (const role of new DesktopSubAgentTypeProvider().listDescriptors()) {
    assertCurrentProjectPrompt(role.promptAppend ?? '', `sub-agent ${role.id}`)
    assertReadonlyProjectRole(role)
  }
})

void test('the prompt audit rejects old protocol guidance and readonly write grants', () => {
  for (const obsolete of [
    'Use project:write to create the file.',
    'Replace source through project__query-code.',
    'Pass baseRevision from the latest read.',
    'Retry by changing ["edits", 0, "occurrence"].',
    'Use expectedMatches to replace every match.',
    'Read results use 42|源码.',
  ])
    assert.throws(
      () => assertCurrentProjectPrompt(obsolete, 'negative fixture'),
      /obsolete Project guidance/u
    )
  const readonly = new DesktopSubAgentTypeProvider().getDescriptor('review')!
  assert.throws(
    () =>
      assertReadonlyProjectRole({
        ...readonly,
        toolCategories: [...readonly.toolCategories, 'project-changes'],
      }),
    /readonly role exposes/u
  )
  assert.throws(
    () => assertReadonlyProjectRole({ ...readonly, toolNames: ['project:edit'] }),
    /readonly role exposes/u
  )
  assert.throws(
    () =>
      assertReadonlyProjectRole({ ...readonly, promptAppend: '直接修改项目文件，然后返回结果。' }),
    /missing readonly guidance/u
  )
})
