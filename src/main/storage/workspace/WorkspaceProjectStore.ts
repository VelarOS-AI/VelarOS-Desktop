import { stat } from 'fs/promises'
import type {
  WorkspacePackageManager,
  WorkspaceProjectKind,
  WorkspaceProjectInfo,
  WorkspaceProjectMarker,
  WorkspaceProjectScript,
  WorkspaceSuggestVerificationOptions,
  WorkspaceVerificationPlan,
} from '@shared/types'
import { AppError } from '@shared/error'
import type { WorkspaceFileStore } from './WorkspaceFileStore'
import type { WorkspacePathHelper } from './utils/WorkspacePathHelper'
import type { WorkspaceProjectHelper } from './utils/WorkspaceProjectHelper'

/**
 * 工作区项目识别服务。
 *
 * 通过根目录标记文件、package.json、锁文件和脚本列表判断项目类型，
 * 并基于这些信息生成推荐验证命令。
 */
class WorkspaceProjectStore {
  constructor(
    private readonly workspaceFileStore: WorkspaceFileStore,
    private readonly workspacePathHelper: WorkspacePathHelper,
    private readonly workspaceProjectHelper: WorkspaceProjectHelper
  ) {}

  /** 汇总项目类型、包管理器、包名和脚本，供工具选择验证方式。 */
  async getProjectInfo(): Promise<WorkspaceProjectInfo> {
    const rootPath = this.workspacePathHelper.getRootPath()
    const markers = await this.detectProjectMarkers()
    const projectKinds = this.extractProjectKinds(markers)
    const manifest = await this.tryReadPackageManifest()
    const scripts = this.extractScripts(manifest?.scripts)
    const packageManager = manifest ? await this.detectPackageManager(manifest) : 'unknown'

    return this.workspaceProjectHelper.createProjectInfo(
      rootPath,
      projectKinds,
      markers,
      packageManager,
      typeof manifest?.name === 'string' ? manifest.name : undefined,
      scripts
    )
  }

  /** 根据项目画像和调用方偏好生成验证计划，例如 test/typecheck/build。 */
  async suggestVerification(
    options: WorkspaceSuggestVerificationOptions = {}
  ): Promise<WorkspaceVerificationPlan> {
    const project = await this.getProjectInfo()
    return this.workspaceProjectHelper.createVerificationPlan(project, options)
  }

  /** 尝试读取 package.json；不存在返回 null，存在但解析失败则显式报错。 */
  private async tryReadPackageManifest(): Promise<Record<string, unknown> | null> {
    if (!(await this.pathExists('package.json'))) {
      return null
    }

    try {
      const file = await this.workspaceFileStore.readFile('package.json')
      const parsed = JSON.parse(file.content)
      if (!parsed || typeof parsed !== 'object') {
        throw new AppError('VALIDATION', 'package.json 不是有效对象')
      }
      return parsed as Record<string, unknown>
    } catch (error) {
      throw new AppError('VALIDATION', '工作区中的 package.json 无法解析', error)
    }
  }

  /**
   * 扫描常见项目标记文件。
   *
   * marker 只在工作区根目录查找，目的是快速判断主项目类型，而不是做全仓库语言统计。
   */
  private async detectProjectMarkers(): Promise<WorkspaceProjectMarker[]> {
    const markerSpecs: Array<{
      path: string
      kind: WorkspaceProjectMarker['kind']
      label: string
    }> = [
      { path: 'package.json', kind: 'javascript', label: 'package.json' },
      { path: 'pyproject.toml', kind: 'python', label: 'pyproject.toml' },
      { path: 'requirements.txt', kind: 'python', label: 'requirements.txt' },
      { path: 'setup.py', kind: 'python', label: 'setup.py' },
      { path: 'Pipfile', kind: 'python', label: 'Pipfile' },
      { path: 'Cargo.toml', kind: 'rust', label: 'Cargo.toml' },
      { path: 'go.mod', kind: 'go', label: 'go.mod' },
      { path: 'pom.xml', kind: 'java', label: 'pom.xml' },
      { path: 'dev.gradle', kind: 'java', label: 'dev.gradle' },
      { path: 'dev.gradle.kts', kind: 'java', label: 'dev.gradle.kts' },
      { path: 'Gemfile', kind: 'ruby', label: 'Gemfile' },
      { path: 'composer.json', kind: 'php', label: 'composer.json' },
      { path: 'CMakeLists.txt', kind: 'cpp', label: 'CMakeLists.txt' },
      { path: 'Dockerfile', kind: 'container', label: 'Dockerfile' },
      { path: 'Makefile', kind: 'make', label: 'Makefile' },
      { path: 'makefile', kind: 'make', label: 'makefile' },
      { path: 'justfile', kind: 'task-runner', label: 'justfile' },
    ]
    const markers: WorkspaceProjectMarker[] = []

    for (const spec of markerSpecs) {
      if (!(await this.pathExists(spec.path))) {
        continue
      }

      markers.push({
        path: this.workspacePathHelper.toAbsolutePath(
          this.workspacePathHelper.resolveWithinRoot(spec.path)
        ),
        kind: spec.kind,
        label: spec.label,
      })
    }

    return markers
  }

  /** 从 marker 列表里提取可展示/可推断验证命令的项目类型。 */
  private extractProjectKinds(markers: WorkspaceProjectMarker[]): WorkspaceProjectKind[] {
    const kinds = new Set<WorkspaceProjectKind>()

    for (const marker of markers) {
      switch (marker.kind) {
        case 'javascript':
        case 'python':
        case 'rust':
        case 'go':
        case 'java':
        case 'ruby':
        case 'php':
        case 'cpp':
        case 'make':
          kinds.add(marker.kind)
          break
        default:
          break
      }
    }

    return [...kinds]
  }

  /** 从 package.json scripts 中提取字符串脚本，忽略非字符串值。 */
  private extractScripts(rawScripts: unknown): WorkspaceProjectScript[] {
    if (!rawScripts || typeof rawScripts !== 'object') {
      return []
    }

    return Object.entries(rawScripts)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      .map(([name, command]) => ({ name, command }))
  }

  /**
   * 判断 JavaScript 包管理器。
   *
   * packageManager 字段优先级最高；没有声明时再按常见锁文件推断。
   */
  private async detectPackageManager(
    manifest: Record<string, unknown>
  ): Promise<WorkspacePackageManager> {
    const declaredPackageManager = this.parseDeclaredPackageManager(manifest.packageManager)
    if (declaredPackageManager) {
      return declaredPackageManager
    }

    if (await this.pathExists('pnpm-lock.yaml')) {
      return 'pnpm'
    }

    if (await this.pathExists('yarn.lock')) {
      return 'yarn'
    }

    if ((await this.pathExists('bun.lock')) || (await this.pathExists('bun.lockb'))) {
      return 'bun'
    }

    if (await this.pathExists('package-lock.json')) {
      return 'npm'
    }

    return 'unknown'
  }

  /** 解析 packageManager 字段里的工具名前缀，例如 bun@1.2.0。 */
  private parseDeclaredPackageManager(value: unknown): WorkspacePackageManager | null {
    if (typeof value !== 'string') {
      return null
    }

    const normalized = value.trim().toLowerCase()
    if (normalized.startsWith('pnpm@')) {
      return 'pnpm'
    }

    if (normalized.startsWith('yarn@')) {
      return 'yarn'
    }

    if (normalized.startsWith('bun@')) {
      return 'bun'
    }

    if (normalized.startsWith('npm@')) {
      return 'npm'
    }

    return null
  }

  /** 根目录标记存在性检查；任何读取错误都按不存在处理。 */
  private async pathExists(path: string): Promise<boolean> {
    try {
      await stat(this.workspacePathHelper.resolveWithinRoot(path))
      return true
    } catch {
      return false
    }
  }
}

export { WorkspaceProjectStore }
