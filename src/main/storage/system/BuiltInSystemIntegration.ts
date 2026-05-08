import { spawn } from 'child_process'
import { constants } from 'fs'
import { access } from 'fs/promises'
import { shell } from 'electron'
import { AppError } from '@shared/error'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import {
  getSystemDefaultEditorDefinition,
  SystemDefaultEditorSystemId,
} from '@shared/constants/defaultEditor'
import type {
  SystemIntegrationDescriptor,
  SystemOpenPathOptions,
  SystemOpenApplicationOptions,
  SystemOpenApplicationResult,
  SystemOpenPathResult,
  SystemRevealPathResult,
} from '@shared/types'
import { shellEnvironmentService } from '../core/ShellEnvironmentService'
import type { SystemPathHelper } from './SystemPathHelper'
import type { SystemIntegration } from './SystemIntegrationRegistry'

/**
 * 内建系统集成。
 *
 * 提供跨平台的打开路径、定位路径、打开应用能力。
 * 具体命令由 platformCompatibility 生成，路径解析由 SystemPathHelper 处理。
 */
class BuiltInSystemIntegration implements SystemIntegration {
  readonly descriptor: SystemIntegrationDescriptor = {
    id: 'builtin-system',
    label: '内建系统集成',
    description: '基于系统 shell 和 Electron Shell 的路径打开、定位与应用启动能力。',
    capabilities: ['open-path', 'reveal-path', 'open-application'],
  }

  constructor(private readonly systemPathHelper: SystemPathHelper) {}

  /**
   * 打开路径。
   *
   * editor 为 system 时走 Electron shell.openPath；否则使用配置里的编辑器命令/应用打开。
   */
  async openPath(path: string, options: SystemOpenPathOptions = {}): Promise<SystemOpenPathResult> {
    const resolvedPath = this.systemPathHelper.resolvePath(path)
    const editor = options.editor ?? SystemDefaultEditorSystemId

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

  /** 在系统文件管理器中定位路径，定位前先确认路径存在。 */
  async revealPath(path: string): Promise<SystemRevealPathResult> {
    const resolvedPath = this.systemPathHelper.resolvePath(path)
    await access(resolvedPath, constants.F_OK)
    shell.showItemInFolder(resolvedPath)
    return {
      path: resolvedPath,
      revealed: true,
    }
  }

  /** 启动系统应用，可附带 targetPath 和额外参数。 */
  async openApplication(
    application: string,
    options: SystemOpenApplicationOptions = {}
  ): Promise<SystemOpenApplicationResult> {
    const targetPath = options.targetPath
      ? this.systemPathHelper.resolvePath(options.targetPath)
      : undefined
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

export { BuiltInSystemIntegration }
