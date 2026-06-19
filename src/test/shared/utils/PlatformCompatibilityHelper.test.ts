/**
 * @test-meta
 * title: 辅助逻辑
 * summary: 共享 · 工具函数：验证辅助逻辑的核心行为与回归场景。
 * area: shared
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { PlatformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'

const win32Platform = new PlatformCompatibility({ platform: 'win32', env: {} })
const darwinPlatform = new PlatformCompatibility({ platform: 'darwin', env: {} })
const linuxPlatform = new PlatformCompatibility({ platform: 'linux', env: {} })

test('PlatformCompatibility recognizes POSIX and Windows absolute path text', () => {
  assert.equal(linuxPlatform.isAbsolutePathText('/tmp/project'), true)
  assert.equal(linuxPlatform.isAbsolutePathText('C:\\work\\project'), true)
  assert.equal(linuxPlatform.isAbsolutePathText('\\\\server\\share\\project'), true)
  assert.equal(linuxPlatform.isAbsolutePathText('src/index.ts'), false)
})

test('PlatformCompatibility normalizes path text without losing Windows intent', () => {
  assert.equal(win32Platform.normalizePathTextForComparison('C:\\work\\project\\'), 'C:/work/project')
  assert.deepEqual(win32Platform.splitPathTextSegments('C:\\work\\project\\src'), [
    'C:',
    'work',
    'project',
    'src',
  ])
  assert.equal(win32Platform.getPathTextBaseName('C:\\work\\project\\'), 'project')
  assert.equal(
    win32Platform.joinPathText('C:\\work\\project\\', 'src/index.ts'),
    'C:\\work\\project\\src\\index.ts'
  )
})

test('PlatformCompatibility expands model path input consistently', () => {
  assert.equal(darwinPlatform.normalizeUserPathInput('@src/index.ts', '/Users/dev'), 'src/index.ts')
  assert.equal(darwinPlatform.normalizeUserPathInput('~/notes.txt', '/Users/dev'), '/Users/dev/notes.txt')
  assert.equal(
    win32Platform.normalizeUserPathInput('~\\notes.txt', 'C:\\Users\\dev'),
    'C:\\Users\\dev\\notes.txt'
  )
})

test('PlatformCompatibility centralizes Windows command lookup details', () => {
  assert.deepEqual(win32Platform.getPathEntries({ Path: 'C:\\bin;D:\\tools' }), [
    'C:\\bin',
    'D:\\tools',
  ])
  assert.deepEqual(
    win32Platform.buildExecutableCandidates('node', { PATHEXT: '.EXE;.CMD' }),
    ['node', 'node.EXE', 'node.CMD']
  )
  assert.deepEqual(win32Platform.buildExecutableCandidates('node.exe'), ['node.exe'])
})

test('PlatformCompatibility builds platform shell and open specs', () => {
  assert.equal(
    win32Platform.getPreferredShellPath({ COMSPEC: 'C:\\Windows\\System32\\cmd.exe' }),
    'C:\\Windows\\System32\\cmd.exe'
  )
  assert.equal(linuxPlatform.getPreferredShellPath({}), '/bin/sh')
  assert.deepEqual(win32Platform.getShellCommandSpec('echo hi', { env: { ComSpec: 'cmd' } }), {
    file: 'cmd',
    args: ['/d', '/s', '/c', 'echo hi'],
  })
  assert.deepEqual(darwinPlatform.getShellCommandSpec('echo hi', { shellPath: '/bin/zsh' }), {
    file: '/bin/zsh',
    args: ['-lc', 'echo hi'],
  })
  assert.deepEqual(win32Platform.getOpenExternalFallbackSpec('https://example.com'), {
    file: 'cmd.exe',
    args: ['/c', 'start', '', 'https://example.com'],
  })
  assert.deepEqual(
    darwinPlatform.getOpenApplicationCommandSpec('Code', ['--reuse-window'], '/tmp/project'),
    {
      file: 'open',
      args: ['-a', 'Code', '/tmp/project', '--args', '--reuse-window'],
    }
  )
})

test('PlatformCompatibility exposes platform policy values', () => {
  assert.equal(win32Platform.shouldUseDetachedProcessGroup(), false)
  assert.equal(darwinPlatform.shouldUseDetachedProcessGroup(), true)
  assert.equal(win32Platform.getProcessKillPid(123), 123)
  assert.equal(linuxPlatform.getProcessKillPid(123), -123)
  assert.equal(win32Platform.getDirectorySymlinkType(), 'junction')
  assert.equal(win32Platform.getElectronExecutableName(), 'electron.cmd')
})

test('PlatformCompatibility returns concrete commands instead of support flags', () => {
  assert.equal(
    win32Platform.getBackgroundShellLaunchCommand({
      command: 'npm run dev',
      shellPath: 'cmd.exe',
      logPath: 'C:\\Temp\\dev.log',
      pidMarker: '__PID__=',
    }),
    'npm run dev'
  )
  assert.equal(
    linuxPlatform.getBackgroundShellLaunchCommand({
      command: 'npm run dev',
      shellPath: '/bin/zsh',
      logPath: '/tmp/dev.log',
      pidMarker: '__PID__=',
    }),
    'nohup \'/bin/zsh\' -lc \'exec npm run dev\' >> \'/tmp/dev.log\' 2>&1 & printf "__PID__=%s\\n" "$!"'
  )
  const winPortSpec = win32Platform.getOpenPortInspectionCommandSpec()
  assert.equal(winPortSpec?.file, 'powershell.exe')
  assert.equal(winPortSpec?.args.includes('-Command'), true)
  assert.equal(winPortSpec?.args.at(-1)?.includes('Get-NetTCPConnection'), true)
  assert.deepEqual(linuxPlatform.getOpenPortInspectionCommandSpec(), {
    file: 'lsof',
    args: ['-nP', '-iTCP', '-sTCP:LISTEN', '-FpcnT'],
  })
  const winProcessSpec = win32Platform.getProcessListCommandSpec()
  assert.equal(winProcessSpec?.file, 'powershell.exe')
  assert.equal(winProcessSpec?.args.includes('-Command'), true)
  assert.equal(winProcessSpec?.args.at(-1)?.includes('Win32_Process'), true)
  assert.deepEqual(linuxPlatform.getProcessListCommandSpec(), {
    file: 'ps',
    args: ['-axo', 'pid=,ppid=,user=,lstart=,stat=,%cpu=,rss=,ucomm=,command='],
  })
  const winStartSpec = win32Platform.getProcessStartTimeCommandSpec(123)
  assert.equal(winStartSpec?.file, 'powershell.exe')
  assert.equal(winStartSpec?.args.at(-1)?.includes('Win32_Process'), true)
  assert.deepEqual(linuxPlatform.getProcessStartTimeCommandSpec(123), {
    file: 'ps',
    args: ['-p', '123', '-o', 'lstart='],
  })
  assert.equal(linuxPlatform.getProcessStartTimeCommandSpec(0), null)
  assert.equal(win32Platform.getTerminateCommand(123), 'taskkill /PID 123 /T')
  assert.equal(win32Platform.getTerminateCommand(123, true), 'taskkill /PID 123 /T /F')
  assert.deepEqual(linuxPlatform.getCpuUsageCommandSpec(), {
    file: 'cat',
    args: ['/proc/stat'],
  })
  assert.deepEqual(linuxPlatform.getSwapStatsCommandSpec(), {
    file: 'cat',
    args: ['/proc/meminfo'],
  })
  const winDiskSpec = win32Platform.getDiskStatsCommandSpec()
  assert.equal(winDiskSpec?.file, 'powershell.exe')
  assert.equal(winDiskSpec?.args.includes('-Command'), true)
  assert.equal(winDiskSpec?.args.at(-1)?.includes('Win32_LogicalDisk'), true)
})

test('PlatformCompatibility keeps app lifecycle and macOS app search behavior internal', () => {
  let closedCount = 0
  win32Platform.handleAllWindowsClosed(() => {
    closedCount += 1
  })
  darwinPlatform.handleAllWindowsClosed(() => {
    closedCount += 1
  })
  assert.equal(closedCount, 1)
  assert.deepEqual(
    darwinPlatform.getDarwinApplicationSearchPaths('Code', '/Users/dev'),
    [
      '/Applications/Code.app',
      '/Users/dev/Applications/Code.app',
      '/System/Applications/Code.app',
      '/System/Applications/Utilities/Code.app',
    ]
  )
  assert.deepEqual(darwinPlatform.getDarwinApplicationMetadataSearchSpec('Code.app'), {
    file: '/usr/bin/mdfind',
    args: ['-name', 'Code.app'],
  })
  assert.equal(win32Platform.getDarwinApplicationMetadataSearchSpec('Code.app'), null)
})

test('PlatformCompatibility resolves default app data paths and shell quotes', () => {
  assert.equal(
    win32Platform.getDefaultAppDataPath('VelarOS', {
      homeDir: 'C:\\Users\\dev',
      env: {},
    }),
    'C:\\Users\\dev\\AppData\\Roaming\\VelarOS'
  )
  assert.equal(
    darwinPlatform.getDefaultAppDataPath('VelarOS', { homeDir: '/Users/dev' }),
    '/Users/dev/Library/Application Support/VelarOS'
  )
  assert.equal(win32Platform.quoteShellArg('a "b"'), '"a ""b"""')
  assert.equal(linuxPlatform.quoteShellArg("a 'b'"), "'a '\\''b'\\'''")
})
