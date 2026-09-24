import { currentPlatform as platformCompatibility } from '@velaros-ai/core/platform'
import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access } from 'node:fs/promises'

import { optionalWhenLazy } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  type SystemOpenApplicationOptions,
  type SystemOpenApplicationResult,
  type SystemOpenPathResult,
  type SystemRevealPathResult,
} from '@velaros-ai/system'
import { shell } from 'electron'

import type { DesktopIntegrationDescriptor } from '@velaros/ipc'

import { shellEnvironment } from '../../../../../main/platform/bootstrap/assembly/SharedResources'
import type { SystemPaths } from '../Path'

import type { SystemIntegration } from './Registry'

/**
 * 内建系统集成。
 *
 * 提供跨平台的打开路径、定位路径、打开应用能力。
 * 具体命令由 platformCompatibility 生成，路径解析由 SystemPaths 处理。
 */
class BuiltInIntegration implements SystemIntegration {
  readonly descriptor: DesktopIntegrationDescriptor = {
    id: 'builtin-system',
    label: '内建系统集成',
    description: '基于系统 shell 和 Electron Shell 的路径打开、定位与应用启动能力。',
    capabilities: ['open-path', 'reveal-path', 'open-application'],
  }

  constructor(private readonly systemPaths: SystemPaths) {}

  /**
   * 打开路径。
   *
   * 使用 Electron shell.openPath 交给系统处理。
   */
  public async openPath(path: string): Promise<SystemOpenPathResult> {
    const resolvedPath = this.systemPaths.resolvePath(path)
    return this.openPathWithSystemDefault(resolvedPath)
  }

  private async openPathWithSystemDefault(resolvedPath: string): Promise<SystemOpenPathResult> {
    const errorMessage = await shell.openPath(resolvedPath)
    if (errorMessage) {
      throw new AppError('PLATFORM', `打开路径失败：${errorMessage}`)
    }

    return {
      path: resolvedPath,
      opened: true,
      editor: 'system',
      application: undefined,
    }
  }

  /** 在系统文件管理器中定位路径，定位前先确认路径存在。 */
  public async revealPath(path: string): Promise<SystemRevealPathResult> {
    const resolvedPath = this.systemPaths.resolvePath(path)
    await access(resolvedPath, constants.F_OK)
    shell.showItemInFolder(resolvedPath)
    return {
      path: resolvedPath,
      revealed: true,
    }
  }

  /** 启动系统应用，可附带 targetPath 和额外参数。 */
  public async openApplication(
    application: string,
    options: SystemOpenApplicationOptions = {}
  ): Promise<SystemOpenApplicationResult> {
    const targetPath = optionalWhenLazy(options.targetPath, () =>
      this.systemPaths.resolvePath(options.targetPath!)
    )
    const args = options.args ?? []
    const commandSpec = platformCompatibility.getOpenApplicationCommandSpec(
      application,
      args,
      targetPath
    )

    await this.spawnCommand(commandSpec.file, commandSpec.args)

    return {
      application,
      args,
      targetPath,
      opened: true,
    }
  }

  /** 执行平台命令；非零退出码会转成 AppError。 */
  private async spawnCommand(file: string, args: string[]): Promise<void> {
    const shellEnv = await shellEnvironment.getEnvironment()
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

export { BuiltInIntegration }
