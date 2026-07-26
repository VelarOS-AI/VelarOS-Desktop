import { isEmpty, isPresent, toNullable } from '@velaros-ai/core'
import type { SystemActiveProjectInference, SystemBackgroundTaskRecord, SystemCommandRunRecord, SystemDiscoveredProject, SystemOpenPortInfo, SystemProcessInfo, SystemProcessProjectAssociation, SystemRecentProjectEntry } from '@velaros-ai/system-tools'
import type { WorkspaceGitStatusResult } from '@velaros-ai/workspace'
import { isPathInsideWorkspaceRoot as isPathInsideRoot } from '@velaros-ai/workspace'

/** 创建最近项目条目时需要的系统信号。 */
interface CreateSystemRecentProjectEntryInput {
  project: SystemDiscoveredProject
  commandRuns: SystemCommandRunRecord[]
  backgroundTasks: SystemBackgroundTaskRecord[]
  workspaceRoots: string[]
  gitStatus: Nullable<WorkspaceGitStatusResult>
}

/** 将某个进程关联到项目时需要的上下文。 */
interface CreateSystemProcessProjectAssociationInput {
  processInfo: SystemProcessInfo
  projects: SystemDiscoveredProject[]
  ports: SystemOpenPortInfo[]
  backgroundTasks: SystemBackgroundTaskRecord[]
}

/**
 * 根据最近项目排序结果推断活跃项目。
 *
 * 第一名作为主项目，后几名作为 alternatives；置信度由 score 映射到 0-1。
 */
function createSystemActiveProjectInference(
  recentProjects: SystemRecentProjectEntry[]
): SystemActiveProjectInference {
  const project = toNullable(recentProjects[0])
  const alternativeProjects = recentProjects.slice(1, 4)
  const confidence = project
    ? Math.max(
        0.1,
        Math.min(
          0.98,
          project.score >= 80 ? 0.92 : project.score >= 55 ? 0.8 : project.score >= 30 ? 0.62 : 0.38
        )
      )
    : 0

  return {
    project,
    confidence,
    evidence: project?.evidence ?? [],
    alternatives: alternativeProjects,
  }
}

/**
 * 为发现到的项目计算“最近活跃”分数。
 *
 * 分数综合最近命令、后台任务、工作区 root、文件修改时间和 Git 脏状态；
 * evidence 用于 UI 展示为什么系统认为它活跃。
 */
function createSystemRecentProjectEntry(
  input: CreateSystemRecentProjectEntryInput
): SystemRecentProjectEntry {
  const { project, commandRuns, backgroundTasks, workspaceRoots, gitStatus } = input
  const evidence: string[] = []
  let score = 0
  let lastActiveAt = project.lastModifiedAt

  const matchedCommandRuns = commandRuns.filter((run) =>
    isSystemPathWithinProject(project.path, run.cwd)
  )
  const newestCommandAt = matchedCommandRuns.reduce<Nullable<number>>(
    (latest, run) => (!isPresent(latest) || run.startedAt > latest ? run.startedAt : latest),
    null
  )
  if (isPresent(newestCommandAt)) {
    lastActiveAt = !isPresent(lastActiveAt)
      ? newestCommandAt
      : Math.max(lastActiveAt, newestCommandAt)
    const ageMs = Date.now() - newestCommandAt
    if (ageMs <= 30 * 60 * 1000) {
      score += 40
    } else if (ageMs <= 2 * 60 * 60 * 1000) {
      score += 25
    } else if (ageMs <= 24 * 60 * 60 * 1000) {
      score += 10
    }
    evidence.push(`最近命令在该项目目录运行过 ${matchedCommandRuns.length} 次`)
  }

  const matchedTasks = backgroundTasks.filter((task) =>
    isSystemPathWithinProject(project.path, task.cwd)
  )
  const runningTaskCount = matchedTasks.filter((task) => task.status === 'running').length
  const latestTaskAt = matchedTasks.reduce<Nullable<number>>(
    (latest, task) => (!isPresent(latest) || task.startedAt > latest ? task.startedAt : latest),
    null
  )
  if (isPresent(latestTaskAt)) {
    lastActiveAt = !isPresent(lastActiveAt) ? latestTaskAt : Math.max(lastActiveAt, latestTaskAt)
  }
  if (runningTaskCount > 0) {
    score += 35 + Math.min((runningTaskCount - 1) * 5, 10)
    evidence.push(`有 ${runningTaskCount} 个后台任务仍在运行`)
  }

  const matchingWorkspaceRoots = workspaceRoots.filter((rootPath) =>
    isSystemPathWithinProject(project.path, rootPath)
  )
  if (!isEmpty(matchingWorkspaceRoots)) {
    score += 20
    evidence.push('当前工作区已关联到该项目')
  }

  if (isPresent(project.lastModifiedAt)) {
    const ageMs = Date.now() - project.lastModifiedAt
    if (ageMs <= 2 * 60 * 60 * 1000) {
      score += 15
    } else if (ageMs <= 24 * 60 * 60 * 1000) {
      score += 8
    } else if (ageMs <= 3 * 24 * 60 * 60 * 1000) {
      score += 3
    }
    evidence.push('项目文件最近有修改')
  }

  if (gitStatus && !gitStatus.isClean) {
    score += 20
    evidence.push(`Git 工作区有 ${gitStatus.changedFiles} 个改动文件`)
  }

  return {
    ...project,
    score,
    lastActiveAt,
    evidence,
    runningTaskCount,
    hasUncommittedChanges: !!gitStatus && !gitStatus.isClean,
    gitBranch: toNullable(gitStatus?.branch),
  }
}

/**
 * 为单个进程寻找最可能所属项目。
 *
 * 主要依据 cwd、后台任务 cwd、端口进程 cwd 和命令行文本中的项目路径/项目名。
 */
function createSystemProcessProjectAssociation(
  input: CreateSystemProcessProjectAssociationInput
): SystemProcessProjectAssociation {
  const { processInfo, projects, ports, backgroundTasks } = input
  let bestProject: Nullable<SystemDiscoveredProject> = null
  let bestConfidence = 0
  let bestEvidence: string[] = []

  for (const project of projects) {
    const evidence: string[] = []
    let score = 0

    if (isSystemPathWithinProject(project.path, processInfo.cwd)) {
      score += 60
      evidence.push('进程 cwd 位于项目目录中')
    }

    if (backgroundTasks.some((task) => isSystemPathWithinProject(project.path, task.cwd))) {
      score += 25
      evidence.push('后台任务记录与该项目匹配')
    }

    if (ports.some((port) => isSystemPathWithinProject(project.path, port.cwd))) {
      score += 20
      evidence.push('监听端口对应进程 cwd 位于项目目录中')
    }

    if (processInfo.command.includes(project.path)) {
      score += 18
      evidence.push('命令行中直接包含项目路径')
    } else {
      const projectName = project.name.toLowerCase()
      const commandText = processInfo.command.toLowerCase()
      if (projectName.length >= 4 && commandText.includes(projectName)) {
        score += 10
        evidence.push('命令行中包含项目目录名')
      }
    }

    const confidence = Math.min(0.98, score / 100)
    if (confidence > bestConfidence) {
      bestProject = project
      bestConfidence = confidence
      bestEvidence = evidence
    }
  }

  return {
    process: processInfo,
    project: bestProject,
    confidence: bestProject ? bestConfidence : 0,
    evidence: bestProject ? bestEvidence : [],
    ports,
  }
}

/** 判断候选路径是否在项目根内。 */
function isSystemPathWithinProject(projectPath: string, candidatePath: Nullable<string>): boolean {
  if (!candidatePath) return false

  return isPathInsideRoot(projectPath, candidatePath)
}

/** 最近项目排序：分数优先，其次最近活跃时间，最后路径稳定排序。 */
function sortSystemRecentProjects(
  recentProjects: SystemRecentProjectEntry[]
): SystemRecentProjectEntry[] {
  return recentProjects.sort(
    (left, right) =>
      right.score - left.score ||
      (right.lastActiveAt ?? 0) - (left.lastActiveAt ?? 0) ||
      left.path.localeCompare(right.path, 'en')
  )
}

/** 根据项目上下文给出下一步建议。 */
function suggestSystemProjectNextStep(
  gitStatus: Nullable<WorkspaceGitStatusResult>,
  runningTaskCount: number,
  openPortCount: number,
  failedCommandCount: number
): Nullable<string> {
  if (failedCommandCount > 0) return '最近有失败命令，建议先查看最近一次失败输出。'

  if (runningTaskCount > 0 && openPortCount > 0)
    return '项目服务正在运行，建议先查看端口和后台任务是否符合预期。'

  if (gitStatus && !gitStatus.isClean) return '工作区有未提交改动，建议先检查改动文件和当前分支。'

  if (openPortCount > 0) return '检测到项目相关端口，建议先确认服务是否已经正常启动。'

  return null
}

export {
  createSystemActiveProjectInference,
  createSystemProcessProjectAssociation,
  createSystemRecentProjectEntry,
  isSystemPathWithinProject,
  sortSystemRecentProjects,
  suggestSystemProjectNextStep,
}
