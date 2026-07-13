import '../src/extensions'

import { describe, expect, test } from 'bun:test'

import {
  analyzeCommandExecution,
  isShellCommandLikelyMutating,
} from '../src/utils/CommandExecutionPolicy'
import { tokenizeShellCommand } from '../src/utils/CommandParsingHelper'
import { PlatformCompatibility } from '../src/utils/PlatformCompatibilityHelper'

describe('cross-platform command policy', () => {
  test('preserves Windows path separators while tokenizing', () => {
    expect(tokenizeShellCommand('copy "C:\\Program Files\\a.txt" D:\\target\\')).toEqual([
      'copy',
      'C:\\Program Files\\a.txt',
      'D:\\target\\',
    ])
  })

  test('recognizes cmd.exe and PowerShell filesystem mutations', () => {
    expect(isShellCommandLikelyMutating('copy source.txt target.txt')).toBe(true)
    expect(isShellCommandLikelyMutating('Remove-Item target -Recurse -Force')).toBe(true)
    expect(isShellCommandLikelyMutating('Set-Content target.txt value')).toBe(true)
  })

  test('requires high-risk confirmation for destructive Windows commands', () => {
    for (const command of [
      'rd /s /q C:\\workspace',
      'Remove-Item C:\\workspace -Recurse -Force',
      'format C:',
      'diskpart /s clean-disk.txt',
      'reg delete HKCU\\Software\\VelarOS /f',
    ]) {
      const plan = analyzeCommandExecution(command)
      expect(plan.isDangerous, command).toBe(true)
      expect(plan.shouldRequestConfirmation, command).toBe(true)
    }
  })

  test('builds taskkill specs for the full Windows process tree', () => {
    const windows = new PlatformCompatibility({ platform: 'win32' })

    expect(windows.getProcessTreeKillCommandSpec(42, 'SIGTERM')).toEqual({
      file: 'taskkill',
      args: ['/PID', '42', '/T'],
    })
    expect(windows.getProcessTreeKillCommandSpec(42, 'SIGKILL')).toEqual({
      file: 'taskkill',
      args: ['/PID', '42', '/T', '/F'],
    })
    expect(
      new PlatformCompatibility({ platform: 'linux' }).getProcessTreeKillCommandSpec(42, 'SIGTERM')
    ).toBeNull()
  })
})
