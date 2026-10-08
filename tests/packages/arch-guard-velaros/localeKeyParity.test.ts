import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, describe, expect, test } from 'bun:test'

import { readLocaleMessageLeaves } from '../../../packages/arch-guard-velaros/src/checks/generic/i18n/_locale'
import { localeKeyParity } from '../../../packages/arch-guard-velaros/src/checks/generic/i18n/localeKeyParity'
import { definePlugin, runArchGuard } from '../../../packages/arch-guard-velaros/src/engine'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true }))
  )
})

describe('locale message parser', () => {
  test('reads only host overrides from the controlled Platform conversation merge', async () => {
    const filePath = await createLocaleFile(
      'en-US.ts',
      [
        "import { conversationEnUSMessages, mergeConversationMessages } from '@velaros-ai/ui/conversation'",
        '',
        'export const enUSMessages = mergeConversationMessages(conversationEnUSMessages, {',
        "  desktop: { greeting: 'Hello {name}' },",
        '})',
        '',
      ].join('\n')
    )

    expect(Object.fromEntries(readLocaleMessageLeaves(filePath, /Messages$/u))).toEqual({
      'desktop.greeting': 'Hello {name}',
    })
  })

  test('keeps accepting a standalone exported object literal', async () => {
    const filePath = await createLocaleFile(
      'en-US.ts',
      "export const enUSMessages = { desktop: { greeting: 'Hello' } }\n"
    )

    expect(Object.fromEntries(readLocaleMessageLeaves(filePath, /Messages$/u))).toEqual({
      'desktop.greeting': 'Hello',
    })
  })

  test('rejects arbitrary message factory calls', async () => {
    const filePath = await createLocaleFile(
      'en-US.ts',
      "export const enUSMessages = createMessages({ desktop: { greeting: 'Hello' } })\n"
    )

    expect(() => readLocaleMessageLeaves(filePath, /Messages$/u)).toThrow(
      'only mergeConversationMessages(sharedBase, objectLiteralOverrides)'
    )
  })

  test('rejects a non-object override even with the controlled imports', async () => {
    const filePath = await createLocaleFile(
      'en-US.ts',
      [
        "import { conversationEnUSMessages, mergeConversationMessages } from '@velaros-ai/ui/conversation'",
        "const overrides = { desktop: { greeting: 'Hello' } }",
        'export const enUSMessages = mergeConversationMessages(conversationEnUSMessages, overrides)',
        '',
      ].join('\n')
    )

    expect(() => readLocaleMessageLeaves(filePath, /Messages$/u)).toThrow(
      'only mergeConversationMessages(sharedBase, objectLiteralOverrides)'
    )
  })

  test('rejects lookalike merge bindings from another module', async () => {
    const filePath = await createLocaleFile(
      'en-US.ts',
      [
        "import { conversationEnUSMessages, mergeConversationMessages } from './lookalike'",
        'export const enUSMessages = mergeConversationMessages(conversationEnUSMessages, {',
        "  desktop: { greeting: 'Hello' },",
        '})',
        '',
      ].join('\n')
    )

    expect(() => readLocaleMessageLeaves(filePath, /Messages$/u)).toThrow(
      'imported from @velaros-ai/ui/conversation'
    )
  })
})

describe('localeKeyParity', () => {
  test('accepts a shared canonical key overridden by only one locale', async () => {
    const repositoryRoot = await createRepositoryFixture({
      'messages/en-US.ts': controlledLocaleSource('conversationEnUSMessages', 'enUSMessages', [
        "chat: { placeholder: 'Ask VelarOS Desktop…' },",
        "desktop: { greeting: 'Hello {name}' },",
      ]),
      'messages/zh-CN.ts': controlledLocaleSource('conversationZhCNMessages', 'zhCNMessages', [
        "desktop: { greeting: '你好 {name}' },",
      ]),
    })

    expect(await runLocaleKeyParity(repositoryRoot)).toEqual([])
  })

  test('still reports a non-shared host key present in only one locale', async () => {
    const repositoryRoot = await createRepositoryFixture({
      'messages/en-US.ts': controlledLocaleSource('conversationEnUSMessages', 'enUSMessages', [
        "desktop: { greeting: 'Hello {name}', onlyEnglish: 'English only' },",
      ]),
      'messages/zh-CN.ts': controlledLocaleSource('conversationZhCNMessages', 'zhCNMessages', [
        "desktop: { greeting: '你好 {name}' },",
      ]),
    })

    expect(await runLocaleKeyParity(repositoryRoot)).toContainEqual(
      expect.stringContaining('desktop.onlyEnglish')
    )
  })

  test('reports an invalid merge shape as a parse error', async () => {
    const repositoryRoot = await createRepositoryFixture({
      'messages/en-US.ts': [
        "import { conversationEnUSMessages, mergeConversationMessages } from '@velaros-ai/ui/conversation'",
        "const overrides = { desktop: { greeting: 'Hello' } }",
        'export const enUSMessages = mergeConversationMessages(conversationEnUSMessages, overrides)',
        '',
      ].join('\n'),
      'messages/zh-CN.ts': controlledLocaleSource('conversationZhCNMessages', 'zhCNMessages', [
        "desktop: { greeting: '你好' },",
      ]),
    })

    expect(await runLocaleKeyParity(repositoryRoot)).toContainEqual(
      expect.stringContaining('only mergeConversationMessages(sharedBase, objectLiteralOverrides)')
    )
  })
})

function controlledLocaleSource(
  catalogName: 'conversationEnUSMessages' | 'conversationZhCNMessages',
  exportName: 'enUSMessages' | 'zhCNMessages',
  overrideLines: readonly string[]
): string {
  return [
    `import { ${catalogName}, mergeConversationMessages } from '@velaros-ai/ui/conversation'`,
    `export const ${exportName} = mergeConversationMessages(${catalogName}, {`,
    ...overrideLines.map((line) => `  ${line}`),
    '})',
    '',
  ].join('\n')
}

async function createLocaleFile(fileName: string, source: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-locale-parser-'))
  temporaryDirectories.push(directory)
  const filePath = join(directory, fileName)
  await writeFile(filePath, source, 'utf8')
  return filePath
}

async function createRepositoryFixture(files: Readonly<Record<string, string>>): Promise<string> {
  const repositoryRoot = await mkdtemp(join(tmpdir(), 'velaros-locale-parity-'))
  temporaryDirectories.push(repositoryRoot)
  const fixtureFiles = {
    'node_modules/@velaros-ai/ui/dist/conversation/i18n/conversationMessageCatalog.js': [
      'export const conversationZhCNMessages = {',
      "  chat: { placeholder: '输入任务…' },",
      '}',
      'export const conversationEnUSMessages = {',
      "  chat: { placeholder: 'Enter a task…' },",
      '}',
      '',
    ].join('\n'),
    ...files,
  }
  await Promise.all(
    Object.entries(fixtureFiles).map(async ([relativePath, source]) => {
      const filePath = join(repositoryRoot, relativePath)
      await mkdir(dirname(filePath), { recursive: true })
      await writeFile(filePath, source, 'utf8')
    })
  )
  return repositoryRoot
}

async function runLocaleKeyParity(repositoryRoot: string): Promise<string[]> {
  const plugin = definePlugin({
    name: 'locale-key-parity-test',
    checks: [localeKeyParity],
    defaults: {
      'i18n/locale-key-parity': {
        messagesDir: 'messages',
        canonicalLocale: 'zh-CN',
      },
    },
  })
  const result = await runArchGuard({
    config: { rootDir: repositoryRoot, plugins: [plugin], checks: [] },
    reporters: [{ name: 'silent', report() {} }],
    logLevel: 'error',
    ignoreBaseline: true,
    warnStaleBaseline: false,
    fix: false,
  })
  return result.aggregate.allViolations.map(({ message }) => message)
}
