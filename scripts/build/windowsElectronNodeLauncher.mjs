// 用途：编译 Windows Node 命令行入口，实际 JavaScript 由同一安装中的 Electron 执行。
import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export async function buildWindowsElectronNodeLauncher(repository, resources) {
  const windows = process.env.SystemRoot
  if (process.platform !== 'win32' || !windows || !isAbsolute(windows))
    throw new Error('Windows Node 启动器需要 Windows .NET Framework 工具链')
  const directory = join(resources, 'electron-node')
  await mkdir(directory, { recursive: true })
  const executable = resolve(directory, 'node.exe')
  await exec(
    join(windows, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    [
      '/nologo',
      '/target:exe',
      '/platform:x64',
      '/optimize+',
      `/out:${executable}`,
      join(repository, 'resources/runtime/windows-node-launcher.cs'),
    ],
    { windowsHide: true, timeout: 30_000 }
  )
  return executable
}
