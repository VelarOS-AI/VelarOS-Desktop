import { spawn } from 'child_process'
import { constants } from 'fs'
import { access } from 'fs/promises'
import { shell } from 'electron'
import { AppError } from '@shared/error'
import type {
  SystemIntegrationDescriptor,
  SystemOpenApplicationOptions,
  SystemOpenApplicationResult,
  SystemOpenPathResult,
  SystemRevealPathResult,
} from '@shared/types'
import { shellEnvironmentService } from '../core/ShellEnvironmentService'
import type { SystemPathHelper } from './SystemPathHelper'
import type { SystemIntegration } from './SystemIntegrationRegistry'

class BuiltInSystemIntegration implements SystemIntegration {
  readonly descriptor: SystemIntegrationDescriptor = {
    id: 'builtin-system',
    label: '内建系统集成',
    description: '基于系统 shell 和 Electron Shell 的路径打开、定位与应用启动能力。',
    capabilities: ['open-path', 'reveal-path', 'open-application'],
  }

  constructor(private readonly systemPathHelper: SystemPathHelper) {}

  async openPath(path: string): Promise<SystemOpenPathResult> {
    const resolvedPath = this.systemPathHelper.resolvePath(path)
    const errorMessage = await shell.openPath(resolvedPath)
    if (errorMessage) {
      throw new AppError('PLATFORM', `打开路径失败：${errorMessage}`)
    }

    return {
      path: resolvedPath,
      opened: true,
    }
  }

  async revealPath(path: string): Promise<SystemRevealPathResult> {
    const resolvedPath = this.systemPathHelper.resolvePath(path)
    await access(resolvedPath, constants.F_OK)
    shell.showItemInFolder(resolvedPath)
    return {
      path: resolvedPath,
      revealed: true,
    }
  }

  async openApplication(
    application: string,
    options: SystemOpenApplicationOptions = {}
  ): Promise<SystemOpenApplicationResult> {
    const targetPath = options.targetPath
      ? this.systemPathHelper.resolvePath(options.targetPath)
      : undefined
    const args = options.args ?? []

    if (process.platform === 'darwin') {
      await this.spawnCommand('open', [
        '-a',
        application,
        ...(targetPath ? [targetPath] : []),
        ...(args.length ? ['--args', ...args] : []),
      ])
    } else if (process.platform === 'win32') {
      await this.spawnCommand('cmd', ['/c', 'start', '', application, ...args])
    } else {
      await this.spawnCommand(application, args)
    }

    return {
      application,
      args,
      targetPath,
      opened: true,
    }
  }

  private async spawnCommand(file: string, args: string[]): Promise<void> {
    const shellEnv = await shellEnvironmentService.getShellEnv()
    await new Promise<void>((resolve, reject) => {
      const child = spawn(file, args, {
        env: shellEnv,
        stdio: 'ignore',
        detached: false,
      })

      child.on('error', (error) => {
        reject(new AppError('PLATFORM', `执行系统命令失败：${error.message}`, error))
      })

      child.on('close', (code) => {
        if (code && code !== 0) {
          reject(new AppError('PLATFORM', `执行系统命令失败，退出码：${code}`))
          return
        }
        resolve()
      })
    })
  }
}

export { BuiltInSystemIntegration }
