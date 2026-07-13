import { describe, expect, test } from 'bun:test'

import { isPathInsideRoot, isSensitiveSystemMutationPath } from '../src/atomic/WorkspaceBoundary'

describe('cross-platform workspace boundary', () => {
  test('compares Windows paths case-insensitively', () => {
    expect(isPathInsideRoot('c:\\Repo\\src\\index.ts', 'C:\\REPO', 'win32')).toBe(true)
    expect(isPathInsideRoot('C:\\Repository', 'C:\\Repo', 'win32')).toBe(false)
  })

  test('recognizes Windows system and startup paths as sensitive', () => {
    const options = {
      platform: 'win32' as const,
      homeDir: 'C:\\Users\\alice',
      tempDir: 'C:\\Users\\alice\\AppData\\Local\\Temp',
      env: {
        SystemDrive: 'C:',
        SystemRoot: 'C:\\Windows',
        ProgramFiles: 'C:\\Program Files',
        ProgramData: 'C:\\ProgramData',
      },
    }

    expect(
      isSensitiveSystemMutationPath('c:\\windows\\System32\\drivers\\etc\\hosts', options)
    ).toBe(true)
    expect(isSensitiveSystemMutationPath('C:\\Program Files\\VelarOS\\app.exe', options)).toBe(true)
    expect(
      isSensitiveSystemMutationPath(
        'C:\\Users\\alice\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\agent.cmd',
        options
      )
    ).toBe(true)
    expect(
      isSensitiveSystemMutationPath('C:\\Users\\alice\\AppData\\Local\\Temp\\scratch.txt', options)
    ).toBe(false)
  })
})
