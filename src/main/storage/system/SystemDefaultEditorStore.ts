import { execFile } from 'child_process'
import { constants } from 'fs'
import { access } from 'fs/promises'
import { homedir } from 'os'
import { basename, isAbsolute, join } from 'path'
import { promisify } from 'util'
import { app } from 'electron'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import {
  SystemDefaultEditorDefinitions,
  SystemDefaultEditorSystemId,
  type SystemDefaultEditorDefinition,
} from '@shared/constants/defaultEditor'
import type { SystemDefaultEditorOption } from '@shared/types'
import type { ShellEnvironmentService } from '../core/ShellEnvironmentService'

const execFileAsync = promisify(execFile)
const DarwinApplicationSearchTimeoutMs = 2_500

class SystemDefaultEditorStore {
  private cachedOptions: Promise<SystemDefaultEditorOption[]> | null = null

  constructor(private readonly shellEnvironmentService: ShellEnvironmentService) {}

  async listDefaultEditors(): Promise<SystemDefaultEditorOption[]> {
    if (!this.cachedOptions) {
      this.cachedOptions = this.loadDefaultEditors()
    }

    return this.cachedOptions
  }

  private async loadDefaultEditors(): Promise<SystemDefaultEditorOption[]> {
    const shellEnv = await this.loadShellEnv()
    const options = await Promise.all(
      SystemDefaultEditorDefinitions.map((definition) =>
        this.inspectDefaultEditor(definition, shellEnv)
      )
    )

    return options.filter((option) => option.id === SystemDefaultEditorSystemId || option.available)
  }

  private async inspectDefaultEditor(
    definition: SystemDefaultEditorDefinition,
    shellEnv: NodeJS.ProcessEnv
  ): Promise<SystemDefaultEditorOption> {
    if (definition.id === SystemDefaultEditorSystemId) {
      return {
        id: definition.id,
        label: definition.label,
        available: true,
        applicationPath: null,
        commandPath: null,
        iconDataUrl: null,
      }
    }

    const applicationPath = definition.darwinApplication
      ? await this.findDarwinApplicationPath(definition.darwinApplication)
      : null
    const commandPath = definition.command
      ? await this.resolveCommandPath(definition.command, shellEnv)
      : null
    const iconPath = applicationPath ?? commandPath

    return {
      id: definition.id,
      label: definition.label,
      available: !!applicationPath || !!commandPath,
      applicationPath,
      commandPath,
      iconDataUrl: iconPath ? await this.loadIconDataUrl(iconPath) : null,
    }
  }

  private async loadShellEnv(): Promise<NodeJS.ProcessEnv> {
    try {
      return await this.shellEnvironmentService.getShellEnv()
    } catch {
      return { ...process.env }
    }
  }

  private async findDarwinApplicationPath(applicationName: string): Promise<string | null> {
    const bundleName = `${applicationName}.app`
    const candidatePaths = platformCompatibility.getDarwinApplicationSearchPaths(
      applicationName,
      homedir()
    )

    for (const candidatePath of candidatePaths) {
      if (await this.pathExists(candidatePath)) {
        return candidatePath
      }
    }

    return this.findDarwinApplicationWithMetadata(bundleName)
  }

  private async findDarwinApplicationWithMetadata(bundleName: string): Promise<string | null> {
    const commandSpec = platformCompatibility.getDarwinApplicationMetadataSearchSpec(bundleName)
    if (!commandSpec) {
      return null
    }

    try {
      const { stdout } = await execFileAsync(commandSpec.file, commandSpec.args, {
        maxBuffer: 96 * 1024,
        timeout: DarwinApplicationSearchTimeoutMs,
      })
      const candidates = stdout
        .toString()
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => basename(line) === bundleName)

      for (const candidate of candidates) {
        if (await this.pathExists(candidate)) {
          return candidate
        }
      }
    } catch {
      return null
    }

    return null
  }

  private async resolveCommandPath(
    command: string,
    env: NodeJS.ProcessEnv
  ): Promise<string | null> {
    if (isAbsolute(command) || platformCompatibility.isPathLikeCommand(command)) {
      return (await this.isExecutable(command)) ? command : null
    }

    const lookupEnv = {
      ...process.env,
      ...env,
      PATH: env.PATH ?? env.Path ?? process.env.PATH,
    }
    const pathEntries = platformCompatibility.getPathEntries(lookupEnv)
    const executableCandidates = platformCompatibility.buildExecutableCandidates(command, lookupEnv)

    for (const pathEntry of pathEntries) {
      for (const executableCandidate of executableCandidates) {
        const candidate = join(pathEntry, executableCandidate)
        if (await this.isExecutable(candidate)) {
          return candidate
        }
      }
    }

    return null
  }

  private async loadIconDataUrl(path: string): Promise<string | null> {
    try {
      const icon = await app.getFileIcon(path, { size: 'normal' })
      return icon.isEmpty() ? null : icon.toDataURL()
    } catch {
      return null
    }
  }

  private async pathExists(path: string): Promise<boolean> {
    try {
      await access(path, constants.F_OK)
      return true
    } catch {
      return false
    }
  }

  private async isExecutable(path: string): Promise<boolean> {
    try {
      await access(path, constants.X_OK)
      return true
    } catch {
      return false
    }
  }
}

export { SystemDefaultEditorStore }
