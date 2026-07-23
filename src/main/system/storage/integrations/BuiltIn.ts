import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'

import { shell } from 'electron'

import { Log, optionalWhenLazy } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import type {
  SystemIntegrationDescriptor,
  SystemOpenApplicationOptions,
  SystemOpenApplicationResult,
  SystemOpenPathOptions,
  SystemOpenPathResult,
  SystemRevealPathResult,
} from '@velaros/core/types'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'

import {
  getSystemDefaultEditorDefinition,
  SystemDefaultEditorLightId,
  SystemDefaultEditorSystemId,
} from '@shared/constants/defaultEditor'

import { shellEnvService } from '../../../storage/core/ShellEnv'
import type { SystemPaths } from '../Path'

import type { SystemIntegration } from './Registry'

const log = Log.tag('BuiltInIntegration')

interface BuiltInIntegrationOptions {
  openLightPath?: (path: string) => Promise<void>
}

/**
 * 内建系统集成。
 *
 * 提供跨平台的打开路径、定位路径、打开应用能力。
 * 具体命令由 platformCompatibility 生成，路径解析由 SystemPaths 处理。
 */
class BuiltInIntegration implements SystemIntegration {
  readonly descriptor: SystemIntegrationDescriptor = {
    id: 'builtin-system',
    label: '内建系统集成',
    description: '基于系统 shell 和 Electron Shell 的路径打开、定位与应用启动能力。',
    capabilities: ['open-path', 'reveal-path', 'open-application'],
  }

  constructor(
    private readonly systemPaths: SystemPaths,
    private readonly options: BuiltInIntegrationOptions = {}
  ) {}

  /**
   * 打开路径。
   *
   * editor 为 system 时走 Electron shell.openPath；否则使用配置里的编辑器命令/应用打开。
   */
  public async openPath(path: string, options: SystemOpenPathOptions = {}): Promise<SystemOpenPathResult> {
    const resolvedPath = this.systemPaths.resolvePath(path)
    const editor = options.editor ?? SystemDefaultEditorSystemId

    if (editor === SystemDefaultEditorLightId) {
      if (!(await this.isFile(resolvedPath))) return this.openPathWithSystemDefault(resolvedPath)

      if (!this.options.openLightPath) {
        throw new AppError('PLATFORM', '当前没有可用的 Light 文件窗口。')
      }

      await this.options.openLightPath(resolvedPath)

      return {
        path: resolvedPath,
        opened: true,
        editor,
        application: 'VelarOS Light',
      }
    }

    if (editor !== SystemDefaultEditorSystemId) {
      const definition = getSystemDefaultEditorDefinition(editor)

      await this.openPathWithEditor(resolvedPath, definition)

      return {
        path: resolvedPath,
        opened: true,
        editor,
        application: definition.label,
      }
    }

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
      editor: SystemDefaultEditorSystemId,
      application: null,
    }
  }

  private async isFile(path: string): Promise<boolean> {
    try {
      const stats = await stat(path)
      return stats.isFile()
    } catch (error) {
      log.debug('检测路径文件类型失败，按非文件路径处理', {
        path,
        error: String(error),
      })
      return false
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
    const targetPath = optionalWhenLazy(options.targetPath, () => this.systemPaths.resolvePath(options.targetPath!))
    const args = options.args ?? []
    const commandSpec = platformCompatibility.getOpenApplicationCommandSpec(
      application,
      args,
      targetPath,
      process.env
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
    const shellEnv = await shellEnvService.getShellEnv()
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

  /** 使用指定编辑器打开路径。 */
  private async openPathWithEditor(
    path: string,
    editor: { label: string; darwinApplication?: string; command?: string }
  ): Promise<void> {
    const commandSpec = platformCompatibility.getOpenPathWithEditorCommandSpec(path, editor)
    if (commandSpec) {
      await this.spawnCommand(commandSpec.file, commandSpec.args)
      return
    }

    throw new AppError('PLATFORM', `当前平台不支持使用 ${editor.label} 打开路径。`)
  }
}

export { BuiltInIntegration, BuiltInIntegration as BuiltInSystemIntegration }
