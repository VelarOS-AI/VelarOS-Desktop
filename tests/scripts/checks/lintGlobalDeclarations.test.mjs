// 用途：用真实小项目和 typed 规则验证 lint 全局根，不让模板、注释或模块私有声明污染其他组。
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import tsPlugin from '@typescript-eslint/eslint-plugin'
import tsParser from '@typescript-eslint/parser'
import { ESLint } from 'eslint'
import ts from 'typescript'

import { collectLintGlobalDeclarations } from '../../../scripts/checks/lintGlobalDeclarations.mjs'

test('real global declarations retain typed rules without rooting templates or private declarations', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lint-global-declarations-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const sources = {
    'ambient.d.ts': 'declare const lintDeclaration: { version: string }\n',
    'module-types.d.ts': 'export interface ModulePrivateType { value: number }\n',
    'global.ts': `export {}
declare global {
  interface LintWorld { value: number }
  function readLintWorld(): Promise<LintWorld>
}
`,
    'template.ts': `export const declarations = \`declare global { interface TemplateLeak {} }\`
`,
    'comment.ts': '// declare global { interface CommentLeak {} }\nexport {}\n',
    'private.ts': `export {}
declare function privateRead(): Promise<void>
declare interface PrivateInterface { value: string }
declare namespace PrivateNamespace { interface PrivateState { value: number } }
`,
    'consumer.ts': `const version: string = lintDeclaration.version
export async function readVersion(): Promise<string> {
  const world: LintWorld = await readLintWorld()
  return version + world.value
}
readLintWorld()
`,
  }
  await Promise.all(
    Object.entries(sources).map(([name, source]) => writeFile(join(root, name), source))
  )
  const files = Object.keys(sources).map((name) => join(root, name))
  const declarations = collectLintGlobalDeclarations(files)
  assert.deepEqual(
    declarations,
    ['ambient.d.ts', 'module-types.d.ts', 'global.ts'].map((name) => join(root, name))
  )
  const consumer = join(root, 'consumer.ts')
  const program = ts.createProgram([consumer, ...declarations], {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    moduleDetection: ts.ModuleDetectionKind.Auto,
    target: ts.ScriptTarget.ES2022,
    types: [],
  })
  assert.deepEqual(
    program
      .getSemanticDiagnostics()
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
    [],
    'the consumer must still see actual global types'
  )
  for (const name of ['template.ts', 'comment.ts', 'private.ts'])
    assert.equal(program.getSourceFile(join(root, name)), undefined, `${name} is not a shared root`)
  const engine = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ['**/*.ts'],
        languageOptions: {
          parser: tsParser,
          parserOptions: { project: false, programs: [program], tsconfigRootDir: root },
        },
        plugins: { '@typescript-eslint': tsPlugin },
        rules: {
          '@typescript-eslint/no-floating-promises': [
            'error',
            { ignoreIIFE: true, ignoreVoid: true },
          ],
        },
      },
    ],
  })
  const [result] = await engine.lintFiles([consumer])
  assert.deepEqual(
    result.messages.map((message) => message.ruleId),
    ['@typescript-eslint/no-floating-promises']
  )
  assert.equal(
    result.messages[0].line,
    sources['consumer.ts'].split('\n').indexOf('readLintWorld()') + 1
  )
  assert.throws(() => collectLintGlobalDeclarations([join(root, 'missing.ts')]), { code: 'ENOENT' })
})
