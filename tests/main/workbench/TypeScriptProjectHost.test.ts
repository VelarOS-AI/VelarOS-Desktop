import '../../setup/bunExtensions'

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, test } from 'bun:test'
import * as ts from 'typescript'

import {
  acquireTypeScriptLanguageService,
  clearTypeScriptProjectCache,
} from '../../../src/main/workspace/workbench/TypeScriptProjectHost'

describe('TypeScript workbench project host', () => {
  afterEach(() => {
    clearTypeScriptProjectCache()
  })

  test('uses the referenced tsconfig that owns a TSX file', () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'velaros-ts-project-'))
    const sourceDirectory = join(projectRoot, 'src')
    const appPath = join(sourceDirectory, 'App.tsx')
    const buttonPath = join(sourceDirectory, 'Button.tsx')
    mkdirSync(sourceDirectory)

    writeFileSync(
      join(projectRoot, 'tsconfig.json'),
      JSON.stringify({ files: [], references: [{ path: './tsconfig.web.json' }] })
    )
    writeFileSync(
      join(projectRoot, 'tsconfig.web.json'),
      JSON.stringify({
        compilerOptions: {
          composite: true,
          jsx: 'react-jsx',
          module: 'ESNext',
          moduleResolution: 'Bundler',
        },
        include: ['src/**/*.tsx'],
      })
    )
    writeFileSync(
      appPath,
      "import { Button } from './Button'\nexport const App = () => <Button />\n"
    )
    writeFileSync(buttonPath, 'export const Button = () => <button />\n')

    const { compilerOptions, service } = acquireTypeScriptLanguageService(
      projectRoot,
      appPath,
      [appPath, buttonPath],
      new Map()
    )

    expect(compilerOptions.jsx).toBe(ts.JsxEmit.ReactJSX)
    expect(
      service.getSemanticDiagnostics(appPath).some((diagnostic) => diagnostic.code === 6142)
    ).toBe(false)
  })

  test('preserves already-synced open-file overlays for viewport-only requests', () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'velaros-ts-overlay-'))
    const firstPath = join(projectRoot, 'first.ts')
    const secondPath = join(projectRoot, 'second.ts')
    writeFileSync(firstPath, 'export const first = 1\n')
    writeFileSync(secondPath, 'export const second = 2\n')

    acquireTypeScriptLanguageService(
      projectRoot,
      firstPath,
      [firstPath, secondPath],
      new Map([
        [firstPath, 'export const first = 10\n'],
        [secondPath, 'export const second = 20\n'],
      ])
    )
    const { files } = acquireTypeScriptLanguageService(
      projectRoot,
      firstPath,
      [firstPath],
      new Map([[firstPath, 'export const first = 11\n']]),
      true
    )

    expect(files.get(firstPath)).toBe('export const first = 11\n')
    expect(files.get(secondPath)).toBe('export const second = 20\n')
  })
})
