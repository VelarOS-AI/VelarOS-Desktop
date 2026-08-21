import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { SkillFileRecord } from '@velaros-ai/agent'

import { scanBundledSkills } from '../../../../../apps/desktop/src/main/agent/skills/BundledSkillCatalog'
import {
  toBundledSkillSummary,
  toLocalSkillSummary,
  toModSkillSummary,
} from '../../../../../apps/desktop/src/main/agent/skills/SkillSummaryProjection'
import type { ModSkillCatalogEntry } from '../../../../../apps/desktop/src/main/agent/skills/ModSkillProvider'
import { buildUserSelectableSkillOptions } from '../../../../../apps/desktop/src/renderer/src/hooks/chat/composer/skillWorkspaceScope'

const BrowserOnlyBundledSkillIds = [
  'a11y-debugging',
  'browser-automation-recipes',
  'debug-optimize-lcp',
  'memory-leak-debugging',
] as const

const GameOnlyBundledSkillIds = ['game-behavior-scripts', 'game-scene-authoring'] as const

const repositoryRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../../..')

void describe('Skill 工作区作用域', () => {
  void test('每一份随包 Skill 都必须显式声明至少一个合法空间', () => {
    const skillsRoot = resolve(repositoryRoot, 'skills-market')
    const sourceFiles = readdirSync(skillsRoot).filter((file) => file.endsWith('.md'))
    const scan = scanBundledSkills(skillsRoot)

    assert.deepEqual(scan.defects, [])
    assert.equal(scan.records.length, sourceFiles.length)
    for (const record of scan.records) {
      assert.ok(record.spaces.length > 0, `${record.id} 的 spaces 不得为空`)
    }
  })

  void test('浏览器内置 Skill 只进入浏览器工作区选择器', () => {
    const scan = scanBundledSkills(resolve(repositoryRoot, 'skills-market'))
    assert.deepEqual(scan.defects, [])

    const recordsById = new Map(scan.records.map((record) => [record.id, record]))
    const summaries = BrowserOnlyBundledSkillIds.map((id) => {
      const record = recordsById.get(id)
      assert.ok(record, `缺少随包 Skill：${id}`)
      assert.deepEqual(record.spaces, ['browser'], `${id} 必须声明为 browser 空间`)
      return toBundledSkillSummary({ ...record, enabled: true })
    })

    assert.deepEqual(buildUserSelectableSkillOptions(summaries, 'system').availableSkillOptions, [])
    assert.deepEqual(
      buildUserSelectableSkillOptions(summaries, 'project').availableSkillOptions,
      []
    )
    assert.deepEqual(buildUserSelectableSkillOptions(summaries, 'browser').enabledSkillIds, [
      ...BrowserOnlyBundledSkillIds,
    ])
  })

  void test('本地与 Mod Skill 的空间声明也不能在 IPC 摘要投影时丢失', () => {
    const local = toLocalSkillSummary({
      id: 'local-project-skill',
      name: 'Local project skill',
      description: '',
      version: null,
      filePath: '/tmp/local-project-skill.md',
      updatedAt: 0,
      enabled: true,
      markdown: '# Local',
      spaces: ['project'],
      priority: null,
      argumentHint: null,
      allowedTools: [],
      baseDir: null,
      resourcePaths: [],
    } satisfies SkillFileRecord)
    const mod = toModSkillSummary({
      id: 'mod-browser-skill',
      name: 'Mod browser skill',
      description: '',
      capabilityScopes: ['browser'],
      modId: 'example.mod',
      enabled: true,
      userVisible: true,
    } satisfies ModSkillCatalogEntry)

    assert.deepEqual(local.capabilityScopes, ['project'])
    assert.deepEqual(mod.capabilityScopes, ['browser'])
    assert.deepEqual(
      buildUserSelectableSkillOptions([{ ...local, capabilityScopes: [] }], 'project'),
      {
        availableSkillOptions: [],
        enabledSkillIds: [],
      }
    )
  })

  void test('Game 内置 Skill 只进入 Game 工作区选择器', () => {
    const scan = scanBundledSkills(resolve(repositoryRoot, 'skills-market'))
    const recordsById = new Map(scan.records.map((record) => [record.id, record]))
    const summaries = GameOnlyBundledSkillIds.map((id) => {
      const record = recordsById.get(id)
      assert.ok(record, `缺少随包 Skill：${id}`)
      assert.deepEqual(record.spaces, ['game'], `${id} 必须声明为 game 空间`)
      return toBundledSkillSummary({ ...record, enabled: true })
    })

    assert.deepEqual(buildUserSelectableSkillOptions(summaries, 'system').availableSkillOptions, [])
    assert.deepEqual(buildUserSelectableSkillOptions(summaries, 'game').enabledSkillIds, [
      ...GameOnlyBundledSkillIds,
    ])
  })
})
