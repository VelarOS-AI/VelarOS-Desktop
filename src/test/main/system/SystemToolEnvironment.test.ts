/**
 * @test-meta
 * title: 系统工具环境
 * summary: Main · System：验证缺失系统命令可生成模型可用的安装建议。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { PlatformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'

import { systemToolEnvironmentStore } from '../../../main/system/storage/commands/ToolEnv'

const GitHubCliInstallCommands: Partial<Record<NodeJS.Platform, Nullable<string>>> = {
  darwin: 'brew install gh',
  win32: 'winget install --id GitHub.cli --exact',
}

const PipeViewerInstallCommands: Partial<Record<NodeJS.Platform, Nullable<string>>> = {
  darwin: 'brew install pv',
}

test('system tool environment can suggest GitHub CLI installation', () => {
  const suggestion = systemToolEnvironmentStore.createSuggestionForCommand({
    command: 'gh',
    reason: 'GitHub 远端认证需要 GitHub CLI。',
    scope: 'system',
  })

  assert.ok(suggestion)
  assert.equal(suggestion.toolId, 'github-cli')
  assert.equal(suggestion.command, 'gh')
  assert.equal(suggestion.packageName, 'gh')
  assert.equal(suggestion.installCommand, GitHubCliInstallCommands[process.platform] ?? null)
})

test('system tool environment can suggest pipe viewer installation', () => {
  const suggestion = systemToolEnvironmentStore.createSuggestionForCommand({
    command: 'pv',
    reason: '需要监控长时间文件流进度。',
    scope: 'system',
  })

  assert.ok(suggestion)
  assert.equal(suggestion.toolId, 'pipe-viewer')
  assert.equal(suggestion.command, 'pv')
  assert.equal(suggestion.packageName, 'pv')
  assert.equal(suggestion.installCommand, PipeViewerInstallCommands[process.platform] ?? null)
})

test('system tool environment knows platform package managers', () => {
  const definitions = systemToolEnvironmentStore.getDefinitions()
  const toolIds = new Set(definitions.map((definition) => definition.id))
  const commands = new Set(systemToolEnvironmentStore.getKnownCommands())

  assert.equal(toolIds.has('homebrew'), true)
  assert.equal(toolIds.has('winget'), true)
  assert.equal(toolIds.has('chocolatey'), true)
  assert.equal(toolIds.has('scoop'), true)
  assert.equal(toolIds.has('apt'), true)
  assert.equal(toolIds.has('dnf'), true)
  assert.equal(toolIds.has('pacman'), true)
  assert.equal(commands.has('brew'), true)
  assert.equal(commands.has('winget'), true)
  assert.equal(commands.has('choco'), true)
  assert.equal(commands.has('scoop'), true)
  assert.equal(commands.has('apt'), true)
  assert.equal(commands.has('apt-get'), true)
  assert.equal(commands.has('dnf'), true)
  assert.equal(commands.has('pacman'), true)
})

test('system tool environment provides Linux install guidance for common tools', () => {
  const definitions = systemToolEnvironmentStore.getDefinitions()
  const byId = new Map(definitions.map((definition) => [definition.id, definition]))

  assert.match(byId.get('github-cli')?.installCommands.linux ?? '', /apt-get.*dnf.*pacman/)
  assert.match(byId.get('ripgrep')?.installCommands.linux ?? '', /apt-get.*dnf.*pacman/)
  assert.match(byId.get('python')?.installCommands.linux ?? '', /apt-get.*dnf.*pacman/)
  assert.match(byId.get('git')?.installCommands.linux ?? '', /apt-get.*dnf.*pacman/)
  assert.match(byId.get('node')?.installCommands.linux ?? '', /apt-get.*dnf.*pacman/)
})

test('default environment inspection includes auth and package manager commands', () => {
  const macCommands = new PlatformCompatibility({
    platform: 'darwin',
  }).getDefaultInspectableCommands()
  const windowsCommands = new PlatformCompatibility({
    platform: 'win32',
  }).getDefaultInspectableCommands()
  const linuxCommands = new PlatformCompatibility({
    platform: 'linux',
  }).getDefaultInspectableCommands()

  assert.equal(macCommands.includes('gh'), true)
  assert.equal(macCommands.includes('brew'), true)
  assert.equal(windowsCommands.includes('gh'), true)
  assert.equal(windowsCommands.includes('winget'), true)
  assert.equal(windowsCommands.includes('choco'), true)
  assert.equal(windowsCommands.includes('scoop'), true)
  assert.equal(linuxCommands.includes('gh'), true)
  assert.equal(linuxCommands.includes('apt'), true)
  assert.equal(linuxCommands.includes('apt-get'), true)
  assert.equal(linuxCommands.includes('dnf'), true)
  assert.equal(linuxCommands.includes('pacman'), true)
})

test('missing package manager command can be converted to install guidance', () => {
  const brewSuggestion = systemToolEnvironmentStore.createSuggestionFromCommandResult({
    command: 'brew install gh',
    stderr: 'zsh: command not found: brew',
    exitCode: 127,
    scope: 'system',
  })
  const wingetSuggestion = systemToolEnvironmentStore.createSuggestionFromCommandResult({
    command: 'winget install --id GitHub.cli --exact',
    stderr: "'winget' is not recognized as an internal or external command",
    exitCode: 127,
    scope: 'system',
  })

  assert.equal(brewSuggestion?.toolId, 'homebrew')
  assert.equal(brewSuggestion?.installCommand, null)
  assert.equal(wingetSuggestion?.toolId, 'winget')
  assert.equal(wingetSuggestion?.installCommand, null)
})
