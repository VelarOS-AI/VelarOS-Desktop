import assert from 'node:assert/strict'
import test from 'node:test'
import { codeEditTools } from '../../../main/tools/collections/CodeEditTools'

function createReadOnlyToolContext(content: string) {
  return {
    abortSignal: new AbortController().signal,
    workspace: {
      readFile: async () => ({ content }),
      runInDirectory: async <T>(_path: string, action: () => Promise<T>) => action(),
    },
  } as never
}

test('read_symbol keeps object return types separate from function bodies', async () => {
  const content = [
    'export function makeThing(): { ok: boolean; nested: { count: number } } {',
    '  if (Math.random() > 0.5) {',
    '    return { ok: true, nested: { count: 1 } }',
    '  }',
    '  return { ok: false, nested: { count: 0 } }',
    '}',
    '',
    'export function nextThing() {',
    '  return 1',
    '}',
  ].join('\n')

  const result = (await codeEditTools.read_symbol.execute(
    { path: 'sample.ts', symbol: 'makeThing' },
    createReadOnlyToolContext(content)
  )) as {
    startLine: number
    endLine: number
    content: string
  }

  assert.equal(result.startLine, 1)
  assert.equal(result.endLine, 6)
  assert.match(result.content, /return \{ ok: false/)
  assert.doesNotMatch(result.content, /nextThing/)
})

