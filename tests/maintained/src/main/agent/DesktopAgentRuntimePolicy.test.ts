import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  type AgentModSurfaceSnapshot,
  resolveCapabilityCategoryDefinitions,
} from '@velaros-ai/agent'
import type { ToolCategoryDefinition } from '@velaros-ai/agent/protocol'

import {
  expandDesktopAgentSurfaceAllowedCategories,
  filterDesktopAgentSurfaceCategories,
} from '../../../../../src/main/agent/DesktopAgentSurfaceCategories'
import { resolveDesktopToolResidency } from '../../../../../src/main/agent/DesktopToolResidency'
import { resolveUnattendedRunToolPolicy } from '../../../../../src/main/agent/unattended/UnattendedTaskToolPolicy'
import { DesktopWorkspacePromptContributor } from '../../../../../src/main/agent/DesktopWorkspacePromptContributor'
import { DesktopWorkspaceIntentClassifier } from '../../../../../src/main/agent/DesktopWorkspaceIntentClassifier'
import { createDesktopAgentCapabilityPorts } from '../../../../../src/main/agent/DesktopAgentRuntimePolicy'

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
