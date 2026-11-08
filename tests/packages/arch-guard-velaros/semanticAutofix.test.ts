import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test } from 'bun:test'
import { transformSync } from 'esbuild'

import * as core from '@velaros-ai/velaros/core'

import { canonicalUnknownJsonRecord } from '../../../packages/arch-guard-velaros/src/checks/code-style/canonicalUnknownJsonRecord'
import { forbidPrimitiveWrappers } from '../../../packages/arch-guard-velaros/src/checks/code-style/forbidPrimitiveWrappers'
import {
  type Check,
  definePlugin,
  runArchGuard,
} from '../../../packages/arch-guard-velaros/src/engine'
import {
  codeStyleChecks,
  createCodeStyleDefaults,
} from '../../../packages/arch-guard-velaros/src/engine/checks/code-style'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true }))
  )
})

async function rewrite(source: string, checks: readonly Check[] = codeStyleChecks) {
  const rootDir = await mkdtemp(join(tmpdir(), 'arch-guard-value-semantics-'))
  temporaryDirectories.push(rootDir)
  await mkdir(join(rootDir, 'src'))
  const file = join(rootDir, 'src/subject.tsx')
  await writeFile(file, source)
  const plugin = definePlugin({
    name: 'semantic-autofix',
    checks,
    defaults: createCodeStyleDefaults({ helpers: { assumeGlobals: true } }),
  })
  const result = await runArchGuard({
    config: { rootDir, plugins: [plugin], checks: [] },
    reporters: [],
    ignoreBaseline: true,
    warnStaleBaseline: false,
    fix: true,
  })
  return { source: await readFile(file, 'utf8'), violations: result.aggregate.allViolations }
}

function subject(source: string, bindings: Record<string, unknown> = {}) {
  const values = {
    isArray: core.isArray,
    isNumber: core.isNumber,
    isObject: core.isObject,
    isString: core.isString,
    optionalWhen: core.optionalWhen,
    toOptional: core.toOptional,
    createElement,
    ...bindings,
  }
  const code = transformSync(source, { loader: 'tsx', jsxFactory: 'createElement' }).code
  return runInNewContext(`${code}\nsubject`, values)
}

test('preserves actual falsy values and truthy absence instead of normalizing both to boolean/nullish', async () => {
  for (const expression of [
    'value ?? false',
    'value ? value : undefined',
    'toOptional(value ? value : undefined)',
  ]) {
    const original = `function subject(value) { return ${expression} }`
    const fixed = await rewrite(original)
    for (const value of [0, '', false, null, undefined, 'hello']) {
      expect(subject(fixed.source)(value)).toBe(subject(original)(value))
    }
  }
})

test('preserves numeric truthy guards, string results and repeated getter reads', async () => {
  for (const expression of [
    'value && isNumber(value) && Number.isFinite(value)',
    'isString(value) && value.trim()',
    'typeof value === "number" ? value : null',
  ]) {
    const original = `function subject(value) { return ${expression} }`
    const fixed = await rewrite(original)
    for (const value of [0, -1, NaN, Infinity, null, false, '', ' text ']) {
      expect(subject(fixed.source)(value)).toBe(subject(original)(value))
    }
  }

  const original =
    'function subject(value) { return typeof value.next === "number" ? value.next : null }'
  const fixed = await rewrite(original)
  for (const source of [original, fixed.source]) {
    let reads = 0
    const result = subject(source)({
      get next() {
        reads += 1
        return reads
      },
    })
    expect(result).toBe(2)
    expect(reads).toBe(2)
  }
})

test('keeps fallback calls lazy and source helper names with private semantics intact', async () => {
  const original =
    'function subject(value, fallback) { return optionalWhen(isString, value) ?? fallback() }'
  const fixed = await rewrite(original)
  for (const source of [original, fixed.source]) {
    let calls = 0
    expect(
      subject(source)('ready', () => {
        calls += 1
        throw new Error('unneeded fallback')
      })
    ).toBe('ready')
    expect(calls).toBe(0)
  }

  const privateGuard =
    'function subject(isNumber, value) { return isNumber(value) && Number.isFinite(value) }'
  const privateFixed = await rewrite(privateGuard)
  expect(subject(privateFixed.source)(() => false, 1)).toBe(false)
})

test('retains missing object keys and their effect on defaults', async () => {
  const original =
    'function subject(value) { return { ...(value === undefined ? {} : { value }) } }'
  const fixed = await rewrite(original)
  for (const source of [original, fixed.source]) {
    const missing = subject(source)(undefined)
    expect(Object.hasOwn(missing, 'value')).toBe(false)
    expect(Object.keys(missing)).toEqual([])
    expect({ value: 'default', ...missing }).toEqual({ value: 'default' })
    expect(subject(source)(0)).toEqual({ value: 0 })
  }
})

test('retains data attribute absence and coerces explicit string boolean branches without name guesses', async () => {
  const absent =
    'function subject(value) { return <div data-active={optionalWhen(value, "true")} /> }'
  const fixedAbsent = await rewrite(absent)
  expect(renderToStaticMarkup(subject(fixedAbsent.source)(false))).toBe('<div></div>')

  for (const branches of ['"true" : "false"', '"false" : "true"']) {
    const original = `function subject(isReady) { return <div data-active={isReady ? ${branches}} /> }`
    const fixed = await rewrite(original)
    for (const value of [0, 1, '', 'yes', false, true, null]) {
      expect(renderToStaticMarkup(subject(fixed.source)(value))).toBe(
        renderToStaticMarkup(subject(original)(value))
      )
    }
  }
})

test('conditional JSX still suppresses numeric zero even when its name looks boolean', async () => {
  const original = 'function subject(isReady) { return <div>{isReady ? <b>ready</b> : null}</div> }'
  const fixed = await rewrite(original)
  for (const value of [0, 1, '', 'yes', false, true]) {
    expect(renderToStaticMarkup(subject(fixed.source)(value))).toBe(
      renderToStaticMarkup(subject(original)(value))
    )
  }
})

test('native guards preserve null, unbound typeof probes and shadowed Array bindings', async () => {
  const objectProbe = 'function subject(value) { return typeof value === "object" }'
  const fixedObject = await rewrite(objectProbe)
  expect(subject(fixedObject.source)(null)).toBe(true)

  const unbound =
    'function unrelated() { const optionalRuntime = 1; return optionalRuntime } function subject() { return typeof (optionalRuntime) === "function" }'
  const fixedUnbound = await rewrite(unbound)
  expect(subject(fixedUnbound.source)()).toBe(false)

  const shadowed = 'function subject(Array, value) { return Array.isArray(value) }'
  const fixedShadowed = await rewrite(shadowed)
  expect(subject(fixedShadowed.source)({ isArray: () => 'private result' }, [])).toBe(
    'private result'
  )

  const native = await rewrite('function subject(value) { return Array.isArray(value) }')
  expect(subject(native.source)([])).toBe(true)
  expect(subject(native.source)({})).toBe(false)

  const localHelper = await rewrite(
    'function subject(value, isString) { return typeof value === "string" }'
  )
  expect(subject(localHelper.source)('text', () => false)).toBe(true)
})

test('does not turn array-like objects into array-only emptiness checks', async () => {
  const original = 'function subject(value) { return value.items.length === 0 }'
  const fixed = await rewrite(original)
  expect(subject(fixed.source)({ items: { length: 0 } })).toBe(true)
  expect(subject(fixed.source)({ items: { length: 1 } })).toBe(false)
})

test('numeric conversion keeps BigInt behavior and private constructors are not primitive wrappers', async () => {
  const original = 'function subject(value) { return Number(value) }'
  const fixed = await rewrite(original, [forbidPrimitiveWrappers])
  expect(fixed.violations).toEqual([])
  expect(subject(fixed.source)(1n)).toBe(1)
  const wrapper = await rewrite('function subject() { return new Boolean(false) }', [
    forbidPrimitiveWrappers,
  ])
  expect(wrapper.violations).toHaveLength(1)
  const privateConstructor = await rewrite('function subject(Number) { return new Number() }', [
    forbidPrimitiveWrappers,
  ])
  expect(privateConstructor.violations).toEqual([])
})

test('JSON string fallback retains lazy getters and calls', async () => {
  const header = 'import { readString } from "@velaros-ai/velaros/core/utils/unknownJsonRecord";\n'
  const body =
    'function subject(value, fallback) { return readString(value, "text") ?? readString(fallback(), "text") }'
  const fixed = await rewrite(header + body, [canonicalUnknownJsonRecord])
  expect(fixed.violations).toEqual([])
  const { readString } = await import('@velaros-ai/velaros/core/utils/unknownJsonRecord')
  let calls = 0
  const run = subject(fixed.source.slice(header.length), { readString })
  expect(
    run({ text: 'ready' }, () => {
      calls += 1
      return { text: 'fallback' }
    })
  ).toBe('ready')
  expect(calls).toBe(0)
})

test('only the retired Core import is directed to asRecord, not a private readRecord function', async () => {
  const privateHelper = await rewrite('function readRecord(file) { return file }', [
    canonicalUnknownJsonRecord,
  ])
  expect(privateHelper.violations).toEqual([])
  const retiredImport = await rewrite(
    'import { readRecord as parseRecord } from "@velaros-ai/velaros/core/utils/unknownJsonRecord"',
    [canonicalUnknownJsonRecord]
  )
  expect(retiredImport.violations).toHaveLength(1)
  expect(retiredImport.violations[0]?.suggestion).toContain('asRecord')
})
