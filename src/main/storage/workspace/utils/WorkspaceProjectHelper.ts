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

class WorkspaceProjectHelper {
  createProjectInfo(
    rootPath: string,
    projectKinds: WorkspaceProjectKind[],
    markers: WorkspaceProjectMarker[],
    packageManager: WorkspacePackageManager,
    packageName: string | undefined,
    scripts: WorkspaceProjectScript[],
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

  createVerificationPlan(
    project: WorkspaceProjectInfo,
    options: WorkspaceSuggestVerificationOptions = {},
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
      notes.push(`Detected workspace markers: ${project.markers.map((marker) => marker.label).join(', ')}.`)
    } else {
      notes.push('No common project markers were detected in the current workspace root.')
    }

    if (profile.onlyDocs) {
      notes.push('Only documentation-style paths were detected, so code verification may be optional.')
    }

    const addScriptSuggestion = (
      scriptName: string,
      kind: WorkspaceVerificationKind,
      priority: number,
      reason: string,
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

      for (const coveredKind of this.getScriptCoverage(scriptName, script.command, kind)) {
        coverage.add(coveredKind)
      }
    }

    if (!profile.onlyDocs) {
      addScriptSuggestion(
        'check',
        'unknown',
        100,
        'Project-level check script usually gives the fastest broad signal for code changes.',
      )
    }

    if (profile.hasTypeRelevantChanges || goal === 'thorough') {
      addScriptSuggestion(
        'typecheck',
        'typecheck',
        profile.hasTypeRelevantChanges ? 90 : 60,
        'Type-related changes were detected, so a type check is recommended.',
      )
    }

    if (profile.hasRuntimeChanges || goal !== 'quick') {
      addScriptSuggestion(
        'build',
        'build',
        profile.hasRuntimeChanges ? 80 : 50,
        'A dev helps catch integration issues after source changes.',
      )
    }

    if (goal === 'thorough' || profile.hasTestChanges) {
      addScriptSuggestion(
        'test',
        'test',
        profile.hasTestChanges ? 85 : 55,
        'Tests were touched or a thorough validation was requested.',
      )
    }

    if (goal !== 'quick' || profile.hasConfigChanges) {
      addScriptSuggestion(
        'lint',
        'lint',
        profile.hasConfigChanges ? 70 : 45,
        'Lint can catch style and static issues that type checking misses.',
      )
    }

    if (!suggestions.length) {
      notes.push(
        project.scripts.length
          ? 'No matching verification scripts were found among the detected workspace tasks.'
          : 'No standardized verification tasks were detected automatically; inspect project files or run explicit commands when needed.',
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

  private createRunScriptCommand(
    packageManager: WorkspacePackageManager,
    scriptName: string,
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

  private getScriptCoverage(
    scriptName: string,
    scriptCommand: string,
    defaultKind: WorkspaceVerificationKind,
  ): WorkspaceVerificationKind[] {
    const coverage = new Set<WorkspaceVerificationKind>([defaultKind])
    const normalized = `${scriptName} ${scriptCommand}`.toLowerCase()

    if (normalized.includes('typecheck') || normalized.includes('tsc')) {
      coverage.add('typecheck')
    }

    if (normalized.includes('lint') || normalized.includes('eslint') || normalized.includes('biome')) {
      coverage.add('lint')
    }

    if (
      normalized.includes(' test')
      || normalized.includes('vitest')
      || normalized.includes('jest')
      || normalized.includes('playwright')
      || normalized.includes('cypress')
    ) {
      coverage.add('test')
    }

    if (normalized.includes(' dev') || normalized.includes('vite dev') || normalized.includes('next dev')) {
      coverage.add('build')
    }

    return Array.from(coverage)
  }

  private normalizePath(path: string): string {
    return platformCompatibility.toPortablePathText(path)
  }

  private profileChangedPaths(paths: string[]): {
    hasConfigChanges: boolean
    hasRuntimeChanges: boolean
    hasTestChanges: boolean
    hasTypeRelevantChanges: boolean
    onlyDocs: boolean
  } {
    const loweredPaths = paths.map((path) => path.toLowerCase())
    const hasConfigChanges = loweredPaths.some((path) =>
      path.endsWith('package.json')
      || path.endsWith('package-lock.json')
      || path.includes('tsconfig')
      || path.includes('vite.config')
      || path.includes('tailwind.config')
      || path.startsWith('scripts/'),
    )
    const hasRuntimeChanges = loweredPaths.some((path) =>
      /\.(ts|tsx|js|jsx|mts|cts|mjs|cjs|json)$/.test(path)
      && !path.endsWith('.test.ts')
      && !path.endsWith('.spec.ts')
      && !path.endsWith('.test.tsx')
      && !path.endsWith('.spec.tsx'),
    )
    const hasTestChanges = loweredPaths.some((path) =>
      path.includes('/test/')
      || path.includes('/tests/')
      || path.includes('__tests__')
      || /\.test\.(ts|tsx|js|jsx)$/.test(path)
      || /\.spec\.(ts|tsx|js|jsx)$/.test(path),
    )
    const hasTypeRelevantChanges = loweredPaths.some((path) =>
      /\.(ts|tsx|mts|cts)$/.test(path) || path.includes('types/'),
    )
    const onlyDocs = !!paths.length && loweredPaths.every((path) =>
      path.startsWith('docs/')
      || path.endsWith('.md')
      || path.endsWith('.mdx')
      || path.endsWith('.txt'),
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
