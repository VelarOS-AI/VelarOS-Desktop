import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

const WorkbenchStylePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/features/workbench/WorkbenchPage.module.css'
)
const ProjectManagerPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/features/workbench/components/project/ProjectManager.tsx'
)

describe('workbench project manager scrolling', () => {
  test('constrains the project list and gives it vertical scrolling', () => {
    const source = readFileSync(WorkbenchStylePath, 'utf8')
    const projectGrid = /\.projectGrid\s*\{([^}]*)\}/.exec(source)?.[1] ?? ''

    expect(projectGrid).toContain('min-h-0')
    expect(projectGrid).toContain('flex-1')
    expect(projectGrid).toContain('flex-col')
    expect(projectGrid).toContain('overflow-y-auto')
    expect(projectGrid).toContain('scrollbar-gutter: stable')
    expect(projectGrid).not.toContain('border')
  })

  test('keeps project paths inline without hover bubbles', () => {
    const source = readFileSync(ProjectManagerPath, 'utf8')
    const styles = readFileSync(WorkbenchStylePath, 'utf8')

    expect(source).not.toContain('BubbleTooltip')
    expect(source).toContain('{project.rootPath}')
    expect(source).toContain('className={styles.projectRemoveButton}')
    expect(styles).toContain('.projectCard:hover,\n.projectCard:focus-within')
  })
})
