import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { AgentModSurfaceSnapshot } from '@velaros-ai/agent'

import {
  expandDesktopAgentSurfaceAllowedCategories,
  filterDesktopAgentSurfaceCategories,
} from '../../../../../apps/desktop/src/main/agent/DesktopAgentSurfaceCategories'
import { resolveDesktopToolResidency } from '../../../../../apps/desktop/src/main/agent/DesktopToolResidency'
import { resolveUnattendedRunToolPolicy } from '../../../../../apps/desktop/src/main/agent/unattended/UnattendedTaskToolPolicy'
import { DesktopWorkspacePromptContributor } from '../../../../../apps/desktop/src/main/agent/DesktopWorkspacePromptContributor'
import { DesktopWorkspaceIntentClassifier } from '../../../../../apps/desktop/src/main/agent/DesktopWorkspaceIntentClassifier'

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
      goalMode: false,
    })

    assert.deepEqual(policy.promptFeatures, [])
    assert.equal(policy.tools.includes('artifact:produce'), false)
  })

  void test('classifies actionable tasks in the active workspace and requires fresh evidence', () => {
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
          minimumActionIds: ['system:write', 'system:read', 'system:run'],
        },
      ]
    )
    assert.deepEqual(
      classifier.classify('请解释一下为什么日志会被截断。', { scopeId: 'system' }),
      []
    )
    assert.deepEqual(
      classifier.classify('修改源码并运行测试确认修复。', { scopeId: 'project' }),
      [
        {
          domainId: 'project',
          categoryIds: ['project-changes', 'project-execution', 'development-code'],
          requiresDiscovery: true,
          requiresEvidence: true,
          requiresMutation: true,
          requiresValidation: true,
          minimumActionIds: ['project:run', 'project:edit'],
        },
      ]
    )
    assert.deepEqual(
      classifier.classify('检查页面按钮并点击提交。', { scopeId: 'browser' }),
      [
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
          minimumActionIds: [],
        },
      ]
    )
    assert.deepEqual(
      classifier.classify('运行测试。', { scopeId: 'engine' }),
      []
    )
    assert.deepEqual(
      classifier.classify('修改游戏源码并运行测试。', { scopeId: 'game' })[0],
      {
        domainId: 'project',
        categoryIds: ['project-changes', 'project-execution', 'development-code'],
        requiresDiscovery: true,
        requiresEvidence: true,
        requiresMutation: true,
        requiresValidation: true,
        minimumActionIds: ['project:run', 'project:edit'],
      }
    )
    assert.deepEqual(
      classifier.classify('读取 input/a.txt 写入 output/b.txt，不要运行任何命令。', {
        scopeId: 'system',
      })[0]?.minimumActionIds,
      ['system:read', 'system:write']
    )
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
        minimumActionIds: [],
      }
    )
    assert.deepEqual(
      classifier.classify('创建 reports/result.txt 写明诊断结论。', { scopeId: 'project' })[0]
        ?.minimumActionIds,
      ['project:write']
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
        minimumActionIds: ['system:write'],
      }
    )
    assert.deepEqual(
      classifier.classify('根据 input/budget.csv 创建 output/budget.xlsx。', { scopeId: 'system' })[0]
        ?.minimumActionIds,
      ['system:read', 'office:create_spreadsheet']
    )
    assert.deepEqual(
      classifier.classify('把 input/source.docx 转换为 output/source.pdf。', { scopeId: 'system' })[0]
        ?.minimumActionIds,
      ['office:convert_word_to_pdf']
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
      isGameModActive: false,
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
        isGameModActive: false,
      }),
      ['system-files', 'system-execution', 'system-processes', 'system-desktop']
    )
  })
})
