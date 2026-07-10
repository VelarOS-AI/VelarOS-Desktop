import '../../setup/bunExtensions'

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { BundledSkillProvider } from '../../../src/main/agent/skills/BundledSkillProvider'
import { getSystemSkillCatalog } from '../../../src/main/agent/skills/SystemSkillRegistry'

const SkillIpcPath = resolve(import.meta.dir, '../../../src/main/agent/skills/Ipc.ts')

describe('system skill catalog classification', () => {
  test('classifies optional enhancements separately from system-bound skills', () => {
    const catalog = new Map(getSystemSkillCatalog().map((skill) => [skill.id, skill]))

    expect(catalog.get('project-bug-debugging')?.systemKind).toBe('optional-enhancement')
    expect(catalog.get('project-workspace-changes')?.systemKind).toBe('optional-enhancement')
    expect(catalog.get('office-file-handling')?.systemKind).toBe('system-bound')
    expect(catalog.get('computer-use-desktop-control')?.systemKind).toBe('system-bound')
    expect(catalog.get('html-artifact-output')?.systemKind).toBe('system-bound')
    expect(catalog.get('project-bug-debugging')?.workspaceSpaces).toEqual([
      WorkspaceSpaceKind.Project,
    ])
    expect(catalog.get('project-workspace-changes')?.workspaceSpaces).toEqual([
      WorkspaceSpaceKind.Project,
    ])
  })

  test('keeps system-bound skills enabled while optional enhancements respect disabled state', () => {
    const provider = new BundledSkillProvider({
      isSkillEnabled: (id) => id !== 'office-file-handling' && id !== 'project-bug-debugging',
      version: () => 'test-disabled-state',
    })
    const skills = new Map(provider.listSkills().map((skill) => [skill.id, skill]))

    expect(skills.get('office-file-handling')?.enabled).toBe(true)
    expect(skills.get('project-bug-debugging')?.enabled).toBe(false)
  })

  test('exposes bundled workspace scope in skill summaries', () => {
    const source = readFileSync(SkillIpcPath, 'utf8')

    expect(source).toContain(
      'workspaceSpaces: entry.workspaceSpaces ? [...entry.workspaceSpaces] : []'
    )
  })
})
