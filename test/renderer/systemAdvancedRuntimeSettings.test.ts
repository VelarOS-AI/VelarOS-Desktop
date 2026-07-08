import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

function extractAdvancedRuntimeSection(source: string): string {
  const start = source.indexOf('<SettingsSection title={settings.advancedRuntime.title}')
  const end = source.indexOf('<SettingsSection title={gitSettings.title}>')

  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)

  return source.slice(start, end)
}

test('advanced runtime controls render in one card with thinking translation last', () => {
  const source = readRepoFile('src/renderer/src/components/settings/sections/SystemSettingsSection.tsx')
  const section = extractAdvancedRuntimeSection(source)

  const autoMemoryIndex = section.indexOf('settings.advancedRuntime.autoMemoryEnabled.label')
  const sandboxIndex = section.indexOf('settings.advancedRuntime.workspaceSandboxEnabled.label')
  const translationIndex = section.indexOf('settings.advancedRuntime.autoTranslateThinking')

  expect(autoMemoryIndex).toBeGreaterThanOrEqual(0)
  expect(sandboxIndex).toBeGreaterThan(autoMemoryIndex)
  expect(translationIndex).toBeGreaterThan(sandboxIndex)
  expect(section).toContain('<SettingsCard aria-label={settings.advancedRuntime.title}>')
  expect(section).not.toContain('<ThinkingTranslationSettingsCard')
})
