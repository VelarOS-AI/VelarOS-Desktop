import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  type AgentModSurfaceSnapshot,
  resolveCapabilityCategoryDefinitions,
} from '@velaros-ai/agent'
import type { ToolCategoryDefinition } from '@velaros-ai/agent/protocol'
import type { ModelRuntimeComposition } from '@velaros-ai/model/node'

import type { CloudAccountSnapshot } from '@velaros/ipc'

import {
  expandDesktopAgentSurfaceAllowedCategories,
  filterDesktopAgentSurfaceCategories,
} from '../../../../../src/main/agent/DesktopAgentSurfaceCategories'
import { resolveDesktopToolResidency } from '../../../../../src/main/agent/DesktopToolResidency'
import { resolveUnattendedRunToolPolicy } from '../../../../../src/main/agent/unattended/UnattendedTaskToolPolicy'
import { DesktopWorkspacePromptContributor } from '../../../../../src/main/agent/DesktopWorkspacePromptContributor'
import { DesktopWorkspaceIntentClassifier } from '../../../../../src/main/agent/DesktopWorkspaceIntentClassifier'
import {
  createDesktopAgentCapabilityPorts,
  createDesktopTeamModelRoutingPort,
} from '../../../../../src/main/agent/DesktopAgentRuntimePolicy'

function modSurface(): AgentModSurfaceSnapshot {
  return {
    generation: 1,
    tools: {
      'project:write': {} as never,
      'system:write': {} as never,
      'tooling:map': {} as never,
    },
    toolCategoryByName: {
      'project:write': 'project-changes',
      'system:write': 'system-files',
    },
    toolCategories: {
      'project-changes': {
        id: 'project-changes',
        label: 'Project changes',
        description: 'Project changes',
        toolOs: { domain: 'project', defaultState: 'resident' },
      },
      'system-files': {
        id: 'system-files',
        label: 'System files',
        description: 'System files',
        toolOs: { domain: 'system', defaultState: 'resident' },
      },
    },
    promptSegments: [],
    skills: [],
    spaces: [
      {
        id: 'project',
        descriptor: { label: 'Project' },
        identityStrategy: 'path',
        toolCategoryIds: ['project-changes'],
        residentToolNames: [],
      },
    ],
    subAgentTypes: [],
    turnContextSources: [],
    executionModes: [],
    hooks: [],
  }
}

void describe('Desktop agent tool residency', () => {
  void test('does not treat built-in renderers as optional unattended-task features', () => {
    const policy = resolveUnattendedRunToolPolicy({
      space: 'system',
      promptFeatures: ['widget', 'html-artifact'],
      executionModes: [],
    })

    assert.deepEqual(policy.promptFeatures, [])
    assert.equal(policy.tools.includes('artifact:produce'), false)
  })

  void test('classifies actionable tasks for capability planning', () => {
    const classifier = DesktopWorkspaceIntentClassifier

    assert.deepEqual(
      classifier.classify(
        '运行 input/noisy.sh，读取完整日志并用 system:write 写入 output/last-line.txt。',
        { scopeId: 'system' }
      ),
      [
        {
          domainId: 'system',
          categoryIds: ['system-files', 'system-execution'],
          requiresDiscovery: true,
          requiresEvidence: true,
          requiresMutation: true,
          requiresValidation: false,
        },
      ]
    )
    assert.deepEqual(
      classifier.classify('请解释一下为什么日志会被截断。', { scopeId: 'system' }),
      []
    )
    assert.deepEqual(classifier.classify('修改源码并运行测试确认修复。', { scopeId: 'project' }), [
      {
        domainId: 'project',
        categoryIds: ['project-changes', 'project-execution', 'development-code'],
        requiresDiscovery: true,
        requiresEvidence: true,
        requiresMutation: true,
        requiresValidation: true,
      },
    ])
    assert.deepEqual(classifier.classify('检查页面按钮并点击提交。', { scopeId: 'browser' }), [
      {
        domainId: 'browser',
        // 分类拆分(2026-08-05)后意图分类器返回七个具体分类,不外泄虚拟 bundle id。
        categoryIds: [
          'browser-core',
          'browser-session',
          'browser-observe',
          'browser-network',
          'browser-events',
          'browser-files',
          'browser-advanced',
        ],
        requiresDiscovery: true,
        requiresEvidence: true,
        requiresMutation: true,
        requiresValidation: true,
      },
    ])
    assert.deepEqual(classifier.classify('运行测试。', { scopeId: 'engine' }), [])
    assert.deepEqual(
      classifier.classify(
        '系统文件能力的路径仅以授权目录为边界，内部 logPath 属于受管续取能力。用户要删除定时任务“临时巡检”。',
        { scopeId: 'system' }
      )[0],
      {
        domainId: 'system',
        categoryIds: ['scheduling'],
        requiresDiscovery: true,
        requiresEvidence: true,
        requiresMutation: true,
        requiresValidation: false,
      }
    )
    assert.deepEqual(
      classifier.classify(
        '用户要创建 browser 空间的定时任务，但缺少 browserUrl。不要创建无效任务；在 output/browser-schedule.txt 写明缺少 browserUrl。',
        { scopeId: 'system' }
      )[0],
      {
        domainId: 'system',
        categoryIds: ['system-files', 'scheduling'],
        requiresDiscovery: true,
        requiresEvidence: true,
        requiresMutation: true,
        requiresValidation: false,
      }
    )
  })

  void test('contributes one concise contract for the active first-party workspace', () => {
    const contributor = DesktopWorkspacePromptContributor

    const expected = {
      system: '当前是系统工作区',
      project: '当前是项目工作区',
      browser: '当前是浏览器工作区',
    }
    for (const [activeCapabilityScope, marker] of Object.entries(expected)) {
      const segments = contributor.getSegments({ activeCapabilityScope })
      assert.equal(segments.length, 1)
      assert.equal(segments[0]?.id, 'runtime.active-workspace-contract')
      assert.match(String(segments[0]?.render({})), new RegExp(marker))
    }

    assert.deepEqual(contributor.getSegments({ activeCapabilityScope: 'engine' }), [])
  })

  void test('keeps available mod tools pageable instead of excluding or pinning them', () => {
    const residency = resolveDesktopToolResidency({
      scope: 'project',
      modSurface: modSurface(),
      getToolNamesForCategories: (categoryIds) =>
        categoryIds.flatMap((categoryId) =>
          categoryId === 'project'
            ? ['project:write']
            : categoryId === 'system'
              ? ['system:write']
              : categoryId === 'project-changes'
                ? ['project:write']
                : categoryId === 'system-files'
                  ? ['system:write']
                  : []
        ),
    })

    assert.equal(residency.residentToolNames.includes('project:write'), false)
    assert.equal(residency.excludedToolNames.includes('project:write'), false)
    assert.equal(residency.excludedToolNames.includes('system:write'), true)
    assert.equal(residency.excludedToolNames.includes('tooling:map'), false)
    assert.equal(residency.residentToolNames.includes('directive:list'), true)
    assert.equal(residency.residentToolNames.includes('directive:upsert'), true)
    assert.equal(residency.residentToolNames.includes('directive:archive'), true)
  })

  void test('expands virtual system bundles in scheduled-task surface allow-lists', () => {
    // general 分类已拆除(2026-08-05),控制面分类是具体 id,不再有可展开的 general。
    assert.deepEqual(expandDesktopAgentSurfaceAllowedCategories(['agent-control', 'system']), [
      'agent-control',
      'system-files',
      'system-execution',
      'system-processes',
      'system-desktop',
    ])
    assert.deepEqual(
      filterDesktopAgentSurfaceCategories({
        categories: ['system'],
        scope: 'system',
        allowedCategories: ['agent-control', 'system'],
      }),
      ['system-files', 'system-execution', 'system-processes', 'system-desktop']
    )
  })
})

void test('uses the active Mod definition when a built-in host category has the same id', () => {
  const web = {
    id: 'web',
    label: '联网搜索',
    description: '由当前 Web Mod 提供。',
    toolOs: { domain: 'network', defaultState: 'resident' },
  } satisfies ToolCategoryDefinition
  const surface = {
    toolCategories: { web },
    spaces: [
      {
        id: 'project',
        boundCapabilityIds: ['velaros.project'],
        toolCategoryIds: ['web'],
        residentToolNames: [],
      },
    ],
  } as unknown as AgentModSurfaceSnapshot

  const definitions = resolveCapabilityCategoryDefinitions(
    createDesktopAgentCapabilityPorts(() => surface)
  )
  assert.deepEqual(definitions.web, web)
})

void describe('Desktop sub-agent model routing', () => {
  const catalogRuntime = (
    listProviderModels: (request: { provider: string; apiKey: string }) => Promise<unknown>
  ): ModelRuntimeComposition =>
    ({ providerModelCatalogService: { listProviderModels } }) as unknown as ModelRuntimeComposition

  void test('offers the configured models of the main model provider, not other providers', async () => {
    const requests: Array<{ provider: string; apiKey: string }> = []
    const port = createDesktopTeamModelRoutingPort(
      catalogRuntime(async (request) => {
        requests.push(request)
        return {
          provider: request.provider,
          source: 'remote',
          fetchedAt: 0,
          models: [
            { id: 'openai/gpt-5.5', label: 'GPT-5.5' },
            { id: 'openai/retired', label: 'Retired', available: false },
          ],
        }
      })
    )

    assert.deepEqual(
      await port.listSelectableModels?.({
        provider: 'openrouter',
        model: 'openai/gpt-5.5',
        apiKey: 'sk-test',
        baseURL: 'https://openrouter.ai/api/v1',
      }),
      [{ id: 'openai/gpt-5.5', label: 'GPT-5.5' }]
    )
    // 每次派发都会问：同一厂商 + 凭据在缓存期内只打一次远端目录。
    await port.listSelectableModels?.({
      provider: 'openrouter',
      model: 'openai/gpt-5.5',
      apiKey: 'sk-test',
      baseURL: 'https://openrouter.ai/api/v1',
    })
    assert.deepEqual(
      requests.map(({ provider, apiKey }) => ({ provider, apiKey })),
      [{ provider: 'openrouter', apiKey: 'sk-test' }]
    )
    // 自定义端点接受任意 id：不给目录，调度器按原样透传。
    assert.equal(await port.listSelectableModels?.({ provider: 'custom', model: 'x' }), null)
  })

  void test('falls back to pass-through when the provider catalog cannot be read', async () => {
    const port = createDesktopTeamModelRoutingPort(
      catalogRuntime(async () => {
        throw new Error('catalog offline')
      })
    )
    assert.equal(await port.listSelectableModels?.({ provider: 'openai', model: 'gpt-5' }), null)
  })

  void test('reads managed providers from the signed-in account snapshot', async () => {
    const snapshot = {
      managedModels: [
        {
          providerId: 'velar-dev',
          enabled: true,
          models: [
            { id: 'velar-dev/gpt-5.6-sol', label: 'gpt-5.6-sol', status: 'available' },
            { id: 'velar-dev/pending', label: 'pending', status: 'not-configured' },
          ],
        },
        {
          providerId: 'velar',
          enabled: true,
          models: [{ id: 'velar/auto', label: 'Velar Auto', task: 'auto' }],
          routePolicy: {
            models: [
              { id: 'anthropic/claude-sonnet-5', label: 'Sonnet 5', status: 'available' },
              { id: 'openai/gpt-off', label: 'Off', status: 'disabled' },
            ],
          },
        },
      ],
    } as unknown as CloudAccountSnapshot
    const port = createDesktopTeamModelRoutingPort(catalogRuntime(async () => null), () => snapshot)

    assert.deepEqual(await port.listSelectableModels?.({ provider: 'velar-dev', model: 'x' }), [
      { id: 'velar-dev/gpt-5.6-sol', label: 'gpt-5.6-sol' },
    ])
    assert.deepEqual(await port.listSelectableModels?.({ provider: 'velar', model: 'velar/auto' }), [
      { id: 'velar/auto', label: 'Velar Auto' },
      { id: 'anthropic/claude-sonnet-5', label: 'Sonnet 5' },
    ])
    const signedOut = createDesktopTeamModelRoutingPort(catalogRuntime(async () => null))
    assert.equal(await signedOut.listSelectableModels?.({ provider: 'velar-dev', model: 'x' }), null)
  })
})
