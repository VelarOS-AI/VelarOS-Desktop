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
})
