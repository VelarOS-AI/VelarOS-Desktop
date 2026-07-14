import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, describe, test } from 'node:test'

import { buildTypeScriptCompletionItems } from './TypeScriptCompletions'
import {
  acquireTypeScriptLanguageService,
  clearTypeScriptProjectCache,
  synchronizeTypeScriptProjectFile,
} from './TypeScriptProjectHost'

const temporaryRoots: string[] = []

async function createProject(prefix: string): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), prefix)))
  temporaryRoots.push(root)
  return root
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`)
}

afterEach(async () => {
  clearTypeScriptProjectCache()
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true }))
  )
})

void describe('TypeScriptProjectHost JavaScript ecosystem', () => {
  void test('selects the owning jsconfig and resolves aliases for JS and JSX files', async () => {
    const root = await createProject('velaros-js-project-')
    await mkdir(join(root, 'server'), { recursive: true })
    await mkdir(join(root, 'web'), { recursive: true })
    await writeJson(join(root, 'package.json'), { private: true })
    await writeJson(join(root, 'tsconfig.json'), {
      compilerOptions: { checkJs: false },
      include: ['server/**/*.ts'],
    })
    await writeJson(join(root, 'jsconfig.json'), {
      compilerOptions: {
        allowJs: true,
        checkJs: true,
        baseUrl: '.',
        paths: { '@/*': ['web/*'] },
        jsx: 'react-jsx',
      },
      include: ['web/**/*.js', 'web/**/*.jsx'],
    })
    const utilityPath = join(root, 'web', 'utility.js')
    const appPath = join(root, 'web', 'app.js')
    const viewPath = join(root, 'web', 'View.jsx')
    const appContent = "import { answer } from '@/utility'\nanswer\n"
    const viewContent = 'export const View = () => <main>Workbench</main>\n'
    await writeFile(utilityPath, 'export const answer = 42\n')
    await writeFile(appPath, appContent)
    await writeFile(viewPath, viewContent)

    const appProject = acquireTypeScriptLanguageService(
      root,
      appPath,
      [appPath],
      new Map([[appPath, appContent]])
    )
    const definitionOffset = appContent.lastIndexOf('answer') + 1
    const definitions = appProject.service.getDefinitionAtPosition(appPath, definitionOffset) ?? []

    assert.equal(appProject.config.configPath, join(root, 'jsconfig.json'))
    assert.equal(appProject.compilerOptions.checkJs, true)
    assert.equal(definitions[0]?.fileName, utilityPath)

    const jsxProject = acquireTypeScriptLanguageService(
      root,
      viewPath,
      [viewPath],
      new Map([[viewPath, viewContent]])
    )
    assert.deepEqual(jsxProject.service.getSyntacticDiagnostics(viewPath), [])
  })

  void test('adds package type entrypoints to JavaScript auto-import completions', async () => {
    const root = await createProject('velaros-js-dependency-')
    const packageRoot = join(root, 'node_modules', 'widget-kit')
    await mkdir(packageRoot, { recursive: true })
    await mkdir(join(root, 'src'), { recursive: true })
    await writeJson(join(root, 'package.json'), {
      private: true,
      type: 'module',
      dependencies: { 'widget-kit': '1.0.0' },
    })
    await writeJson(join(packageRoot, 'package.json'), {
      name: 'widget-kit',
      version: '1.0.0',
      types: 'index.d.ts',
    })
    await writeFile(
      join(packageRoot, 'index.d.ts'),
      'export declare function createWidget(name: string): { name: string }\n'
    )
    const appPath = join(root, 'src', 'app.js')
    const appContent = 'createWid'
    await writeFile(appPath, appContent)

    const project = acquireTypeScriptLanguageService(
      root,
      appPath,
      [appPath],
      new Map([[appPath, appContent]])
    )
    const completions = buildTypeScriptCompletionItems({
      service: project.service,
      fileName: appPath,
      offset: appContent.length,
      files: project.files,
      toRelativePath: (absolutePath) => relative(root, absolutePath),
    })
    const createWidget = completions.find((completion) => completion.label === 'createWidget')

    assert.ok(createWidget)
    assert.ok(
      createWidget.additionalTextEdits?.some((edit) => edit.newText.includes("from 'widget-kit'"))
    )
  })

  void test('uses require edits for CommonJS dependency auto-imports', async () => {
    const root = await createProject('velaros-cjs-dependency-')
    const packageRoot = join(root, 'node_modules', 'widget-kit')
    await mkdir(packageRoot, { recursive: true })
    await mkdir(join(root, 'src'), { recursive: true })
    await writeJson(join(root, 'package.json'), {
      private: true,
      type: 'commonjs',
      dependencies: { 'widget-kit': '1.0.0' },
    })
    await writeJson(join(packageRoot, 'package.json'), {
      name: 'widget-kit',
      version: '1.0.0',
      types: 'index.d.ts',
    })
    await writeFile(packageRoot + '/index.d.ts', 'export declare function createWidget(): void\n')
    const appPath = join(root, 'src', 'app.cjs')
    const appContent = 'createWid'
    await writeFile(appPath, appContent)

    const project = acquireTypeScriptLanguageService(
      root,
      appPath,
      [appPath],
      new Map([[appPath, appContent]])
    )
    const createWidget = buildTypeScriptCompletionItems({
      service: project.service,
      fileName: appPath,
      offset: appContent.length,
      files: project.files,
      toRelativePath: (absolutePath) => relative(root, absolutePath),
    }).find((completion) => completion.label === 'createWidget')

    assert.ok(
      createWidget?.additionalTextEdits?.some((edit) =>
        edit.newText.includes("require('widget-kit')")
      )
    )
  })

  void test('scopes inferred projects to the nearest package and refreshes saved modules', async () => {
    const root = await createProject('velaros-js-monorepo-')
    const packageRoot = join(root, 'apps', 'web')
    const sourceRoot = join(packageRoot, 'src')
    await mkdir(sourceRoot, { recursive: true })
    await writeJson(join(root, 'package.json'), { private: true, workspaces: ['apps/*'] })
    await writeJson(join(packageRoot, 'package.json'), { name: '@example/web', private: true })
    const unrelatedPath = join(root, 'unrelated.js')
    const libraryPath = join(sourceRoot, 'library.js')
    const appPath = join(sourceRoot, 'app.js')
    const appContent = "import { value } from './library.js'\nvalue\n"
    await writeFile(unrelatedPath, 'export const unrelated = true\n')
    await writeFile(libraryPath, 'export const value = 42\n')
    await writeFile(appPath, appContent)

    const project = acquireTypeScriptLanguageService(
      root,
      appPath,
      [appPath],
      new Map([[appPath, appContent]])
    )
    const usageOffset = appContent.lastIndexOf('value') + 1
    const before = project.service.getQuickInfoAtPosition(appPath, usageOffset)

    assert.equal(project.config.projectDirectory, packageRoot)
    assert.equal(project.files.has(unrelatedPath), false)
    assert.match(before?.displayParts?.map((part) => part.text).join('') ?? '', /42/u)

    synchronizeTypeScriptProjectFile(root, libraryPath, "export const value = 'updated'\n")
    const after = project.service.getQuickInfoAtPosition(appPath, usageOffset)
    assert.equal(project.files.get(libraryPath), "export const value = 'updated'\n")
    assert.match(after?.displayParts?.map((part) => part.text).join('') ?? '', /updated|string/u)
  })
})
