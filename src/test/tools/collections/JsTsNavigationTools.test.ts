/**
 * @test-meta
 * title: 脚本类型脚本导航工具
 * summary: 工具 · 集合工具集合：脚本类型脚本导航工具的模式定义、执行与返回格式。
 * area: tools
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { test } from 'bun:test'

import { createWorkspace, type WorkspaceKernel } from '@velaros/workspace'

import {
  codeIntelligenceWorkspaceTools,
  workspaceInspectTools,
} from '../../../main/tools/collections/workspace/Collection'
import type { ToolContext } from '../../../main/tools/ToolTypes'

function createToolContext(
  rootPath: string,
  kernel: WorkspaceKernel,
  systemOverrides: Record<string, unknown> = {}
): ToolContext {
  return {
    abortSignal: new AbortController().signal,
    codingSession: {
      getSnapshot: () => ({
        modifiedPaths: [],
        hasWorkspaceEdits: false,
        hasWorkspaceInspection: false,
        needsChangeInspection: false,
        needsVerificationCommand: false,
        reminderIssuedForCurrentEdits: false,
        latestVerificationStatus: null,
        activeVerificationFailure: null,
      }),
    },
    workspace: {
      getRootPath: () => rootPath,
      runInDirectory: async (_path: string, action: () => Promise<unknown>) => action(),
      kernel: async () => kernel,
      getProjectInfo: async () => ({
        name: 'demo',
        version: '0.0.0',
        packageManager: 'bun',
        framework: 'react',
        language: 'typescript',
        scripts: ['test'],
        hasTests: true,
        hasBuild: false,
        hasLint: false,
        hasTypeCheck: false,
      }),
    },
    system: {
      listWorkspaceRoots: () => [],
      canStartBackgroundCommands: () => false,
      ...systemOverrides,
    },
    execution: null,
    getCurrentVisibleToolNames: () => [],
    setCurrentVisibleToolNames: () => undefined,
    getCurrentVisibleToolSurfaceProfile: () => null,
    setCurrentVisibleToolSurfaceProfiles: () => undefined,
  } as any
}

test('workspace search converts missing command requirements into install suggestions', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'velaros-search-tools-'))
  try {
    const kernel = {
      search: async () => ({
        query: 'needle',
        hits: [],
        backend: 'adapters',
        toolRequirements: [{
          kind: 'missing-command',
          command: 'rg',
          reason: 'rg 当前不在 shell PATH 中。',
          sourceCommand: 'rg --json -- needle .',
        }],
      }),
    } as any
    const ctx = createToolContext(root, kernel, {
      createSystemToolInstallSuggestion: ({ command, reason, scope }: {
        command: string
        reason: string
        scope: 'workspace' | 'system'
      }) => ({
        id: 'system-tool:ripgrep',
        toolId: 'ripgrep',
        label: 'ripgrep (rg)',
        command,
        packageName: 'ripgrep',
        reason,
        installCommand: 'brew install ripgrep',
        installAvailable: true,
        detectedAt: 1,
        triggeredBy: {
          scope,
          command: reason,
        },
      }),
    })

    const result = (await workspaceInspectTools.ws_search.execute(
      { query: 'needle' },
      ctx
    )) as { systemToolSuggestion?: { command: string; installCommand: string } }

    assert.equal(result.systemToolSuggestion?.command, 'rg')
    assert.equal(result.systemToolSuggestion?.installCommand, 'brew install ripgrep')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('language navigation tools auto-activate JS/TS and Python built-in services', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'velaros-jsts-tools-'))
  try {
    await mkdir(path.join(root, 'src'), { recursive: true })
    await writeFile(
      path.join(root, 'src', 'Button.tsx'),
      [
        'export interface ButtonProps { label: string }',
        'export function Button(props: ButtonProps) {',
        '  return props.label',
        '}',
        'export const helper = () => "ok"',
        'const internal = 1',
        '',
      ].join('\n')
    )
    await writeFile(
      path.join(root, 'src', 'App.tsx'),
      [
        'import { Button, type ButtonProps } from "./Button"',
        'export { Button as ReExportedButton } from "./Button"',
        'export function renderApp(props: ButtonProps) {',
        '  return Button(props)',
        '}',
        '',
      ].join('\n')
    )
    await writeFile(
      path.join(root, 'src', 'Broken.ts'),
      [
        'export const shouldBeNumber: number = "not a number"',
        '',
      ].join('\n')
    )
    await writeFile(
      path.join(root, 'src', 'service.py'),
      [
        '__all__ = ["PyService", "make_value"]',
        'class PyService:',
        '    def run(self):',
        '        return make_value()',
        '',
        'def make_value():',
        '    return "ok"',
        '',
      ].join('\n')
    )
    await writeFile(
      path.join(root, 'src', 'use_service.py'),
      [
        'from .service import PyService, make_value',
        '',
        'def call_service():',
        '    return PyService().run()',
        '',
      ].join('\n')
    )

    const kernel = await createWorkspace({ root })
    const ctx = createToolContext(root, kernel)

    const codeGraph = codeIntelligenceWorkspaceTools.code_graph

    const symbols = (await codeGraph.execute(
      {
        action: 'find_symbols',
        path: 'src',
        query: 'Button',
        exact: true,
        exportedOnly: true,
        limit: 20,
      },
      ctx
    )) as {
      source: 'language-service'
      symbols: Array<{ path: string; name: string; exported: boolean }>
    }
    assert.equal(symbols.source, 'language-service')
    assert.deepEqual(
      symbols.symbols.map((symbol) => [symbol.path, symbol.name, symbol.exported]),
      [['src/Button.tsx', 'Button', true]]
    )

    const exportsResult = (await codeGraph.execute(
      { action: 'list_exports', path: 'src/Button.tsx', limit: 20 },
      ctx
    )) as { exports: Array<{ name: string }> }
    assert.ok(exportsResult.exports.some((record) => record.name === 'ButtonProps'))
    assert.ok(exportsResult.exports.some((record) => record.name === 'Button'))
    assert.ok(exportsResult.exports.some((record) => record.name === 'helper'))

    const imports = (await codeGraph.execute(
      { action: 'find_imports', path: 'src/App.tsx', limit: 20 },
      ctx
    )) as { imports: Array<{ specifier: string; importedNames: string[] }> }
    assert.equal(imports.imports[0]?.specifier, './Button')
    assert.ok(imports.imports[0]?.importedNames.includes('Button'))

    const importers = (await codeGraph.execute(
      { action: 'find_importers', targetPath: 'src/Button.tsx', path: 'src', limit: 20 },
      ctx
    )) as { importers: Array<{ path: string; resolvedPath?: LooseOptional<string> }> }
    assert.ok(
      importers.importers.some(
        (record) => record.path === 'src/App.tsx' && record.resolvedPath === 'src/Button.tsx'
      )
    )

    const impact = (await codeGraph.execute(
      { action: 'analyze_symbol_impact', symbol: 'Button', path: 'src', limit: 20 },
      ctx
    )) as { definitionCount: number; referenceCount: number; importerCount: number }
    assert.equal(impact.definitionCount, 1)
    assert.ok(impact.referenceCount >= 3)
    assert.ok(impact.importerCount >= 1)

    const diagnostics = (await codeGraph.execute(
      { action: 'language_diagnostics', path: 'src/Broken.ts', limit: 20 },
      ctx
    )) as {
      source: 'language-service'
      diagnostics: Array<{ path: string; severity: string; message: string; code?: number }>
    }
    assert.equal(diagnostics.source, 'language-service')
    assert.equal(diagnostics.diagnostics[0]?.path, 'src/Broken.ts')
    assert.equal(diagnostics.diagnostics[0]?.severity, 'error')
    assert.equal(diagnostics.diagnostics[0]?.code, 2322)
    assert.match(diagnostics.diagnostics[0]?.message ?? '', /not assignable/u)

    const pythonSymbols = (await codeGraph.execute(
      {
        action: 'find_symbols',
        path: 'src',
        query: 'PyService',
        exact: true,
        language: 'python',
        limit: 20,
      },
      ctx
    )) as {
      services: Array<{ id: string }>
      symbols: Array<{ path: string; name: string; language: string }>
    }
    assert.deepEqual(
      pythonSymbols.services.map((service) => service.id),
      ['python']
    )
    assert.deepEqual(
      pythonSymbols.symbols.map((symbol) => [symbol.path, symbol.name, symbol.language]),
      [['src/service.py', 'PyService', 'python']]
    )

    const pythonExports = (await codeGraph.execute(
      { action: 'list_exports', path: 'src/service.py', language: 'python', limit: 20 },
      ctx
    )) as { exports: Array<{ name: string; language: string }> }
    assert.ok(
      pythonExports.exports.some(
        (record) => record.name === 'PyService' && record.language === 'python'
      )
    )
    assert.ok(
      pythonExports.exports.some(
        (record) => record.name === 'make_value' && record.language === 'python'
      )
    )

    const pythonImporters = (await codeGraph.execute(
      {
        action: 'find_importers',
        targetPath: 'src/service.py',
        path: 'src',
        language: 'python',
        limit: 20,
      },
      ctx
    )) as { importers: Array<{ path: string; resolvedPath?: LooseOptional<string> }> }
    assert.ok(
      pythonImporters.importers.some(
        (record) => record.path === 'src/use_service.py' && record.resolvedPath === 'src/service.py'
      )
    )

    const mixedSymbols = (await codeGraph.execute(
      { action: 'find_symbols', path: 'src', query: 'Service', limit: 20 },
      ctx
    )) as { services: Array<{ id: string }>; symbols: Array<{ language: string }> }
    assert.deepEqual(mixedSymbols.services.map((service) => service.id).sort(), ['jsts', 'python'])
    assert.ok(mixedSymbols.symbols.some((symbol) => symbol.language === 'python'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
