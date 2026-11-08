// 用途：验证真实多轮 ESLint 修复更新类型源码，保留行为、类型规则与分组隔离。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

import tsPlugin from '@typescript-eslint/eslint-plugin'
import { ESLint } from 'eslint'
import simpleImportSort from 'eslint-plugin-simple-import-sort'
import unusedImports from 'eslint-plugin-unused-imports'
import ts from 'typescript'

import { createTypedLintParser } from '../../../scripts/checks/typedLintParser.mjs'

async function fixture(t, source) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-typed-lint-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'main.ts')
  await Promise.all([
    writeFile(join(root, 'package.json'), '{"type":"module"}\n'),
    writeFile(join(root, 'numbers.ts'), 'export const one = 1; export const two = 2;\n'),
    writeFile(join(root, 'unused.ts'), 'export function unusedHelperWithLongName() { return 9 }\n'),
    writeFile(join(root, 'excluded.ts'), 'export const excluded = true\n'),
    writeFile(path, source),
    writeFile(
      join(root, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          allowImportingTsExtensions: true,
          noEmit: true,
        },
        files: ['main.ts', 'excluded.ts'],
      })
    ),
  ])
  const parsed = ts.getParsedCommandLineOfConfigFile(
    join(root, 'tsconfig.json'),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) =>
        assert.fail(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
    }
  )
  assert.deepEqual(parsed.errors, [])
  return { root, path, options: parsed.options }
}

function behavior(path) {
  const source = `import {calculate,unsafe} from ${JSON.stringify(pathToFileURL(path).href)};process.stdout.write(JSON.stringify([calculate(4),unsafe]));`
  return JSON.parse(
    execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', source], {
      encoding: 'utf8',
    })
  )
}

test('actual multi-pass fixes keep current ranges, imported types and Node behavior', async (t) => {
  const original = `import { two } from './numbers.ts'
import { unusedHelperWithLongName } from './unused.ts'
import { one } from './numbers.ts'

export function calculate(input: number): number {
  var result = (input as number) + one + two
  return result
}
export const unsafe: string = JSON.parse('"observed"')
`
  const f = await fixture(t, original)
  const before = behavior(f.path)
  const typed = createTypedLintParser([f.path], f.options, f.root)
  const versions = new Set()
  let imported
  try {
    const parser = {
      ...typed.parser,
      parseForESLint(code, options) {
        const result = typed.parser.parseForESLint(code, options)
        const program = result.services.program
        assert.equal(program.getSourceFile(f.path).text, code)
        assert.deepEqual(program.getRootFileNames(), [f.path])
        assert.equal(program.getSourceFile(join(f.root, 'excluded.ts')), undefined)
        const numbers = program.getSourceFile(join(f.root, 'numbers.ts'))
        assert(numbers)
        if (imported) assert.equal(numbers, imported, 'unchanged imported source must be reused')
        imported = numbers
        versions.add(code)
        return result
      },
    }
    const engine = new ESLint({
      cwd: f.root,
      overrideConfigFile: true,
      fix: true,
      overrideConfig: [
        {
          files: ['**/*.ts'],
          languageOptions: { parser, parserOptions: { project: false, tsconfigRootDir: f.root } },
          plugins: {
            '@typescript-eslint': tsPlugin,
            'simple-import-sort': simpleImportSort,
            'unused-imports': unusedImports,
          },
          rules: {
            'no-var': 'error',
            'prefer-const': 'error',
            'simple-import-sort/imports': 'error',
            'unused-imports/no-unused-imports': 'error',
            '@typescript-eslint/no-unnecessary-type-assertion': 'error',
            '@typescript-eslint/no-unsafe-assignment': 'error',
          },
        },
      ],
    })
    const results = await engine.lintFiles([f.path])
    await ESLint.outputFixes(results)
    const fixed = await readFile(f.path, 'utf8')
    assert(versions.size >= 3, 'no-var then prefer-const must exercise multiple reparse rounds')
    assert.equal(
      ts.createSourceFile(f.path, fixed, ts.ScriptTarget.Latest, true).parseDiagnostics.length,
      0
    )
    assert.match(fixed, /const result/u)
    assert.doesNotMatch(fixed, /unusedHelperWithLongName|as number|\bvar\b/u)
    const errors = results[0].messages
    assert.deepEqual(
      errors.map((error) => error.ruleId),
      ['@typescript-eslint/no-unsafe-assignment']
    )
    assert.equal(
      errors[0].line,
      fixed.split('\n').findIndex((line) => line.includes('export const unsafe')) + 1
    )
    assert.deepEqual(behavior(f.path), before)
    assert.deepEqual(before, [7, 'observed'])
    assert.equal(imported.text, await readFile(join(f.root, 'numbers.ts'), 'utf8'))
  } finally {
    typed.dispose()
  }
})

test('two group owners keep snapshots and compiler settings independent', async (t) => {
  const original = 'export const version: number = 1\n'
  const f = await fixture(t, original)
  let first = createTypedLintParser([f.path], f.options, f.root)
  const second = createTypedLintParser([f.path], { ...f.options, strict: false }, f.root)
  const parse = (owner, code) =>
    owner.parser.parseForESLint(code, { filePath: f.path, sourceType: 'module' }).services.program
  try {
    const changed = parse(first, 'export const version: number = 2\n')
    assert.equal(changed.getCompilerOptions().strict, true)
    assert.equal(changed.getSourceFile(f.path).text, 'export const version: number = 2\n')
    const unchanged = parse(second, original)
    assert.equal(unchanged.getCompilerOptions().strict, false)
    assert.equal(unchanged.getSourceFile(f.path).text, original)
    assert.deepEqual(unchanged.getRootFileNames(), [f.path])
    first.dispose()
    first = null
    const current = parse(second, 'export const version = 3\n')
    const source = current.getSourceFile(f.path)
    assert.equal(source.text, 'export const version = 3\n')
    const value = source.statements[0].declarationList.declarations[0].initializer
    const checker = current.getTypeChecker()
    assert.equal(checker.typeToString(checker.getTypeAtLocation(value)), '3')
    assert.equal(
      await readFile(f.path, 'utf8'),
      original,
      'in-memory repairs must not read or publish another group snapshot'
    )
  } finally {
    first?.dispose()
    second.dispose()
  }
})
