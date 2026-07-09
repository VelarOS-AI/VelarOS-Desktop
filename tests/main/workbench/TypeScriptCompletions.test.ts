import '../../setup/bunExtensions'

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

import { describe, expect, test } from 'bun:test'

import { buildTypeScriptCompletionItems } from '../../../src/main/workspace/workbench/TypeScriptCompletions'
import {
  acquireTypeScriptLanguageService,
  clearTypeScriptProjectCache,
} from '../../../src/main/workspace/workbench/TypeScriptProjectHost'

describe('TypeScript workbench completions', () => {
  test('returns top-level auto-import completions without failing detail resolution', () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'velaros-ts-completion-'))
    const mainPath = join(projectRoot, 'main.ts')
    const utilityPath = join(projectRoot, 'utility.ts')
    const content = 'use'

    writeFileSync(mainPath, content)
    writeFileSync(
      utilityPath,
      'export function useThing(): number { return 1 }\nexport const useValue = 1\n'
    )

    clearTypeScriptProjectCache(projectRoot)
    const { service, files } = acquireTypeScriptLanguageService(
      projectRoot,
      mainPath,
      [mainPath, utilityPath],
      new Map([[mainPath, content]])
    )

    const items = buildTypeScriptCompletionItems({
      service,
      fileName: mainPath,
      offset: content.length,
      files,
      toRelativePath: (absolutePath) => relative(projectRoot, absolutePath),
    })

    const useThing = items.find((item) => item.label === 'useThing')

    expect(useThing).toBeDefined()
    expect(
      useThing?.additionalTextEdits?.some(
        (edit) => edit.path === 'main.ts' && edit.newText.includes('useThing')
      )
    ).toBe(true)
  })
})
