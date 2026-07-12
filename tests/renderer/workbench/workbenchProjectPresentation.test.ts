import '../../setup/bunExtensions'

import { describe, expect, test } from 'bun:test'

import { createWorkbenchProjectTitleLabels } from '../../../src/renderer/src/features/workbench/models/project/workbenchProjectPresentation'
import type { WorkbenchProject } from '../../../src/renderer/src/features/workbench/models/project/workbenchProjects'

function project(id: string, name: string, rootPath: string): WorkbenchProject {
  return {
    id,
    name,
    rootPath,
    createdAt: 1,
    lastOpenedAt: null,
    pinned: false,
  }
}

describe('workbench project presentation', () => {
  test('keeps a unique project title unchanged', () => {
    const item = project('marathon', 'marathon-todo', '/Users/mac/VelarLab/marathon-todo')

    expect(createWorkbenchProjectTitleLabels([item]).get(item.id)).toBe(item.name)
  })

  test('uses the shortest unique path tail as the title for projects with the same name', () => {
    const first = project(
      'first',
      'workspace',
      '/repo/tools/agent-lab/runs/20260711-162744/01-project-edit-verify/workspace'
    )
    const second = project(
      'second',
      'workspace',
      '/repo/tools/agent-lab/runs/20260711-181448/08-multiturn-context-continuity/workspace'
    )
    const repeatedScenario = project(
      'repeated',
      'workspace',
      '/repo/tools/agent-lab/runs/20260712-090000/01-project-edit-verify/workspace'
    )
    const labels = createWorkbenchProjectTitleLabels([first, second, repeatedScenario])

    expect(labels.get(first.id)).toBe('20260711-162744/01-project-edit-verify/workspace')
    expect(labels.get(second.id)).toBe('08-multiturn-context-continuity/workspace')
    expect(labels.get(repeatedScenario.id)).toBe('20260712-090000/01-project-edit-verify/workspace')
  })
})
