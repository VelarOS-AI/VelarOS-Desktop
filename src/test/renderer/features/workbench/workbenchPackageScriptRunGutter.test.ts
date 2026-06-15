/**
 * @test-meta
 * title: 工作台 package scripts 运行 gutter
 * summary: 渲染层 · 功能：验证 package.json scripts 行可以映射成可点击运行命令。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { inferWorkbenchPackageManagerForPackageJsonPath } from '../../../../renderer/src/features/workbench/models/commands/workbenchPackageScriptCommand'
import {
  buildWorkbenchPackageScriptRunActions,
  shouldShowWorkbenchPackageScriptRunGutter,
} from '../../../../renderer/src/features/workbench/models/editor/workbenchPackageScriptRunGutter'

const testDirectory = dirname(fileURLToPath(import.meta.url))
const packageJson = [
  '{',
  '  "name": "demo",',
  '  "scripts": {',
  '    "dev": "vite --host 0.0.0.0",',
  '    "check:types": "tsc --noEmit",',
  '    "bad": 42',
  '    "quoted name": "node scripts/run.js"',
  '  },',
  '  "dependencies": {}',
  '}',
].join('\n')

test('workbench package script run actions expose command and line for root package.json scripts', () => {
  const actions = buildWorkbenchPackageScriptRunActions({
    content: packageJson,
    packageManager: 'bun',
    path: 'package.json',
  })

  assert.deepEqual(actions, [
    {
      command: 'bun run dev',
      label: 'dev',
      line: 4,
    },
    {
      command: 'bun run check:types',
      label: 'check:types',
      line: 5,
    },
    {
      command: 'bun run "quoted name"',
      label: 'quoted name',
      line: 7,
    },
  ])
})

test('workbench package script run gutter supports nested package.json files', () => {
  assert.equal(shouldShowWorkbenchPackageScriptRunGutter('package.json'), true)
  assert.equal(shouldShowWorkbenchPackageScriptRunGutter('apps/web/package.json'), true)
  assert.equal(
    buildWorkbenchPackageScriptRunActions({
      content: packageJson,
      packageManager: 'bun',
      path: 'apps/web/package.json',
    })[0]?.command,
    'cd apps/web && bun run dev'
  )
})

test('workbench package script run actions infer package manager from package directory locks', () => {
  assert.equal(
    inferWorkbenchPackageManagerForPackageJsonPath(
      'apps/web/package.json',
      [
        { path: 'bun.lock', name: 'bun.lock' },
        { path: 'apps/web/package-lock.json', name: 'package-lock.json' },
      ],
      'bun'
    ),
    'npm'
  )
})

test('workbench editor wires package script run gutter into the existing run command flow', () => {
  const codeMirrorEditorSource = readFileSync(
    resolve(
      testDirectory,
      '../../../../renderer/src/features/workbench/components/editor/CodeMirrorEditor.tsx'
    ),
    'utf8'
  )
  const editorPanelSource = readFileSync(
    resolve(
      testDirectory,
      '../../../../renderer/src/features/workbench/components/editor/EditorPanel.tsx'
    ),
    'utf8'
  )
  const adapterSource = readFileSync(
    resolve(
      testDirectory,
      '../../../../renderer/src/features/workbench/components/embedded/workbenchEmbeddedKernelAdapter.ts'
    ),
    'utf8'
  )
  const standaloneModelSource = readFileSync(
    resolve(
      testDirectory,
      '../../../../renderer/src/features/workbench/hooks/useStandaloneWorkbenchPageModel.tsx'
    ),
    'utf8'
  )

  assert.match(codeMirrorEditorSource, /createWorkbenchPackageScriptRunGutterExtension/u)
  assert.match(codeMirrorEditorSource, /packageScriptRunCompartment/u)
  assert.match(codeMirrorEditorSource, /callbacksRef\.current\.onRunPackageScript/u)
  assert.match(editorPanelSource, /onRunPackageScript=\{onRunPackageScript\}/u)
  assert.match(adapterSource, /openBottomTool\('run'\)/u)
  assert.match(adapterSource, /runCommand\(command\)/u)
  assert.match(standaloneModelSource, /activePackageScriptRunConfigurations/u)
  assert.match(standaloneModelSource, /buildWorkbenchPackageScriptRunActions/u)
  assert.match(
    standaloneModelSource,
    /activePackageScriptRunConfigurations,[\s\S]*workbench\.runConfigurations/u
  )
})
