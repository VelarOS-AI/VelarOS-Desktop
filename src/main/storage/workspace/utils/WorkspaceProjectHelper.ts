import type {
  WorkspacePackageManager,
  WorkspaceProjectKind,
  WorkspaceProjectInfo,
  WorkspaceProjectMarker,
  WorkspaceProjectScript,
  WorkspaceSuggestVerificationOptions,
  WorkspaceVerificationGoal,
  WorkspaceVerificationKind,
  WorkspaceVerificationPlan,
  WorkspaceVerificationSuggestion,
} from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

/**
 * 项目信息和验证计划辅助器。
 *
 * WorkspaceProjectStore 负责探测文件；这里负责把探测结果整理成项目画像，
 * 并根据变更路径和 package scripts 推荐验证命令。
 */
class WorkspaceProjectHelper {
  /** 创建稳定排序的项目信息对象，便于 UI 展示和测试断言。 */
  createProjectInfo(
    rootPath: string,
    projectKinds: WorkspaceProjectKind[],
    markers: WorkspaceProjectMarker[],
    packageManager: WorkspacePackageManager,
    packageName: string | undefined,
    scripts: WorkspaceProjectScript[]
  ): WorkspaceProjectInfo {
    return {
      rootPath,
      projectKinds: [...projectKinds].sort((left, right) => left.localeCompare(right, 'en')),
      markers: [...markers].sort((left, right) => left.path.localeCompare(right.path, 'en')),
      packageManager,
      packageName,
      scripts: [...scripts].sort((left, right) => left.name.localeCompare(right.name, 'en')),
    }
  }

  /**
   * 根据项目脚本和变更范围生成验证计划。
   *
   * 计划不是直接执行命令，而是返回建议列表和说明，由 WorkspaceVerificationService 决定执行多少条。
   */
  createVerificationPlan(
    project: WorkspaceProjectInfo,
    options: WorkspaceSuggestVerificationOptions = {}
  ): WorkspaceVerificationPlan {
    const goal = options.goal ?? 'standard'
    const changedPaths = (options.changedPaths ?? []).map((path) => this.normalizePath(path))
    const scriptsByName = new Map(project.scripts.map((script) => [script.name, script]))
    const notes: string[] = []
    const suggestions: WorkspaceVerificationSuggestion[] = []
    const coverage = new Set<WorkspaceVerificationKind>()
    const profile = this.profileChangedPaths(changedPaths)

    if (!changedPaths.length) {
      notes.push('No changed paths were provided, so suggestions are based on project defaults.')
    }

    if (project.projectKinds.length) {
      notes.push(`Detected project kinds: ${project.projectKinds.join(', ')}.`)
    } else if (project.markers.length) {
      notes.push(
        `Detected workspace markers: ${project.markers.map((marker) => marker.label).join(', ')}.`
      )
    } else {
      notes.push('No common project markers were detected in the current workspace root.')
    }

    if (profile.onlyDocs) {
      notes.push(
        'Only documentation-style paths were detected, so code verification may be optional.'
      )
    }

    // 小工具函数：脚本存在且该验证类型未被覆盖时，才加入建议列表。
    const addScriptSuggestion = (
      scriptName: string,
      kind: WorkspaceVerificationKind,
      priority: number,
      reason: string
    ): void => {
      const script = scriptsByName.get(scriptName)
      if (!script) {
        return
      }

      if (coverage.has(kind)) {
        return
      }

      suggestions.push({
        command: this.createRunScriptCommand(project.packageManager, scriptName),
        scriptName,
        kind,
        priority,
        reason,
      })

      // 一个脚本可能覆盖多个验证类型，例如 check 同时跑 lint 和 typecheck。
      for (const coveredKind of this.getScriptCoverage(scriptName, script.command, kind)) {
        coverage.add(coveredKind)
      }
    }

    // 文档变更默认不推荐全量代码检查，减少无必要的验证成本。
    if (!profile.onlyDocs) {
      addScriptSuggestion(
        'check',
        'unknown',
        100,
        'Project-level check script usually gives the fastest broad signal for code changes.'
      )
    }

    if (profile.hasTypeRelevantChanges || goal === 'thorough') {
      addScriptSuggestion(
        'typecheck',
        'typecheck',
        profile.hasTypeRelevantChanges ? 90 : 60,
        'Type-related changes were detected, so a type check is recommended.'
      )
    }

    if (profile.hasRuntimeChanges || goal !== 'quick') {
      addScriptSuggestion(
        'build',
        'build',
        profile.hasRuntimeChanges ? 80 : 50,
        'A dev helps catch integration issues after source changes.'
      )
    }

    if (goal === 'thorough' || profile.hasTestChanges) {
      addScriptSuggestion(
        'test',
        'test',
        profile.hasTestChanges ? 85 : 55,
        'Tests were touched or a thorough validation was requested.'
      )
    }

    if (goal !== 'quick' || profile.hasConfigChanges) {
      addScriptSuggestion(
        'lint',
        'lint',
        profile.hasConfigChanges ? 70 : 45,
        'Lint can catch style and static issues that type checking misses.'
      )
    }

    if (!suggestions.length) {
      notes.push(
        project.scripts.length
          ? 'No matching verification scripts were found among the detected workspace tasks.'
          : 'No standardized verification tasks were detected automatically; inspect project files or run explicit commands when needed.'
      )
    }

    return {
      changedPaths,
      goal,
      notes,
      project,
      suggestions: suggestions.sort((left, right) => right.priority - left.priority),
    }
  }

  /** 根据包管理器生成运行脚本命令。 */
  private createRunScriptCommand(
    packageManager: WorkspacePackageManager,
    scriptName: string
  ): string {
    switch (packageManager) {
      case 'bun':
        return `bun run ${scriptName}`
      case 'pnpm':
        return `pnpm run ${scriptName}`
      case 'yarn':
        return `yarn run ${scriptName}`
      case 'npm':
      case 'unknown':
      default:
        return `npm run ${scriptName}`
    }
  }

  /**
   * 推断脚本覆盖哪些验证类型。
   *
   * 通过脚本名和命令文本里的关键词判断，避免重复建议功能相同的脚本。
   */
  private getScriptCoverage(
    scriptName: string,
    scriptCommand: string,
    defaultKind: WorkspaceVerificationKind
  ): WorkspaceVerificationKind[] {
    const coverage = new Set<WorkspaceVerificationKind>([defaultKind])
    const normalized = `${scriptName} ${scriptCommand}`.toLowerCase()

    if (normalized.includes('typecheck') || normalized.includes('tsc')) {
      coverage.add('typecheck')
    }

    if (
      normalized.includes('lint') ||
      normalized.includes('eslint') ||
      normalized.includes('biome')
    ) {
      coverage.add('lint')
    }

    if (
      normalized.includes(' test') ||
      normalized.includes('vitest') ||
      normalized.includes('jest') ||
      normalized.includes('playwright') ||
      normalized.includes('cypress')
    ) {
      coverage.add('test')
    }

    if (
      normalized.includes(' dev') ||
      normalized.includes('vite dev') ||
      normalized.includes('next dev')
    ) {
      coverage.add('build')
    }

    return Array.from(coverage)
  }

  /** 变更路径统一成 portable path，后续匹配不受平台分隔符影响。 */
  private normalizePath(path: string): string {
    return platformCompatibility.toPortablePathText(path)
  }

  /**
   * 给变更路径打标签。
   *
   * 这些标签用于决定优先推荐 typecheck、build、test、lint，或者降低文档变更的检查强度。
   */
  private profileChangedPaths(paths: string[]): {
    hasConfigChanges: boolean
    hasRuntimeChanges: boolean
    hasTestChanges: boolean
    hasTypeRelevantChanges: boolean
    onlyDocs: boolean
  } {
    const loweredPaths = paths.map((path) => path.toLowerCase())
    const hasConfigChanges = loweredPaths.some(
      (path) =>
        path.endsWith('package.json') ||
        path.endsWith('package-lock.json') ||
        path.includes('tsconfig') ||
        path.includes('vite.config') ||
        path.includes('tailwind.config') ||
        path.startsWith('scripts/')
    )
    const hasRuntimeChanges = loweredPaths.some(
      (path) =>
        /\.(ts|tsx|js|jsx|mts|cts|mjs|cjs|json)$/.test(path) &&
        !path.endsWith('.test.ts') &&
        !path.endsWith('.spec.ts') &&
        !path.endsWith('.test.tsx') &&
        !path.endsWith('.spec.tsx')
    )
    const hasTestChanges = loweredPaths.some(
      (path) =>
        path.includes('/test/') ||
        path.includes('/tests/') ||
        path.includes('__tests__') ||
        /\.test\.(ts|tsx|js|jsx)$/.test(path) ||
        /\.spec\.(ts|tsx|js|jsx)$/.test(path)
    )
    const hasTypeRelevantChanges = loweredPaths.some(
      (path) => /\.(ts|tsx|mts|cts)$/.test(path) || path.includes('types/')
    )
    const onlyDocs =
      !!paths.length &&
      loweredPaths.every(
        (path) =>
          path.startsWith('docs/') ||
          path.endsWith('.md') ||
          path.endsWith('.mdx') ||
          path.endsWith('.txt')
      )

    return {
      hasConfigChanges,
      hasRuntimeChanges,
      hasTestChanges,
      hasTypeRelevantChanges,
      onlyDocs,
    }
  }
}

export { WorkspaceProjectHelper }
