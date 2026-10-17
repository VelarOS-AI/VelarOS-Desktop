import { expect, test } from 'bun:test'

import {
  BuiltinSkillNames,
  skillComposition,
  type SkillRecord,
} from '@velaros-ai/velaros/skills/contracts'

import { resolveSkillSelection } from '../../../../../src/renderer/src/features/skills/skillSelection.utils'
import { spaceRegistry } from '../../../../../src/shared/capabilities/DesktopCapabilityScopeDescriptors'

const names = [BuiltinSkillNames.browser, BuiltinSkillNames.jsts]
const installed: SkillRecord[] = names.map((name, index) => ({
  manifest: {
    name,
    version: '1.0.0',
    description: 'fixture',
    dependencies: {},
    contribution: {
      packages: [],
      capabilities: [],
      hostCapabilities: [index === 0 ? 'velaros:browser' : 'project:language:jsts'],
    },
  },
  generation: `00000000-0000-4000-8000-00000000000${index}`,
  directory: '/fixture',
  installedAt: '2026-10-07T00:00:00Z',
  builtin: true,
}))

test('工作区切换重新组合默认 Skill，专项选择携带宿主授权', () => {
  const jsts = resolveSkillSelection(installed, [], [installed[1]!.generation])
  expect(jsts[0]!.grants).toEqual(['project:language:jsts'])
  const project = skillComposition.select(
    installed,
    jsts,
    spaceRegistry.resolve('project')!.defaultSkills
  )
  expect(project.map((item) => item.name)).toEqual([BuiltinSkillNames.jsts])
  expect(
    skillComposition.select(installed, [], spaceRegistry.resolve('project')!.defaultSkills)
  ).toEqual([])
  const browser = skillComposition.select(
    installed,
    [],
    spaceRegistry.resolve('browser')!.defaultSkills
  )
  expect(browser.map((item) => item.name)).toEqual([BuiltinSkillNames.browser])
  expect(
    skillComposition.select(installed, [], spaceRegistry.resolve('system')!.defaultSkills)
  ).toEqual(browser)
  expect(jsts.map((item) => item.name)).toEqual([BuiltinSkillNames.jsts])
})

test('刷新安装列表保留显式旧版本，新勾选才选择新版本', () => {
  const old = {
    name: BuiltinSkillNames.jsts,
    generation: 'old-version',
    grants: ['project:language:jsts'],
  }
  expect(resolveSkillSelection(installed, [old], ['old-version'])).toEqual([old])
  expect(resolveSkillSelection(installed, [old], [installed[1]!.generation])[0]!.generation).toBe(
    installed[1]!.generation
  )
})

test('browser Skill 的显式选择可随日常、项目和浏览器工作区组合', () => {
  const selected = resolveSkillSelection(installed, [], [installed[0]!.generation])
  for (const space of ['system', 'project', 'browser']) {
    const composed = skillComposition.select(
      installed,
      selected,
      spaceRegistry.resolve(space)!.defaultSkills
    )
    expect(composed).toEqual(selected)
  }
})
