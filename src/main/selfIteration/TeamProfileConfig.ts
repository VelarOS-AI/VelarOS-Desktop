import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'

import { isPathInsideRoot } from '@velaros/core/utils/PathContainmentHelper'

import {
  DefaultTeamMaxStepCount,
  DefaultTeamWorkerStepCount,
  normalizeTeamStepCount,
} from '@shared/constants/steps'
import {
  createDefaultTeamModelMatrix,
  TeamWorkerOrder,
  ThinkingDepthOrder,
} from '@shared/constants/team'
import { AppError } from '@shared/error'
import type {
  AgentConfig,
  SelfIterationTaskRunnerDispatch,
  TeamModelMatrix,
  TeamWorkerModelConfig,
  TeamWorkerType,
} from '@shared/types'

type TeamProfileRuntimeConfig = Partial<
  Pick<AgentConfig, 'teamMaxSteps' | 'teamWorkerMaxSteps' | 'teamModelMatrix'>
>

const BuiltinTeamProfileIds = new Set(['builtin', 'builtin:openrouter'])
const SystemTeamProfileIds = new Set(['system', 'current'])
const SafeTeamProfileIdPattern = /^[\w.-]+$/

function normalizeStringList(value: any, fallback: string[]): string[] {
  const source = isArray(value) ? value : isString(value) ? value.split(/[\n,]+/) : fallback
  const seen = new Set<string>()
  const normalized: string[] = []

  source.forEach((item) => {
    if (!isString(item)) {
      return
    }

    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) {
      return
    }

    seen.add(trimmed)
    normalized.push(trimmed)
  })

  return normalized
}

function normalizeStepCount(value: any, fallback: number): number {
  return isNumber(value) || isNonBlankString(value)
    ? normalizeTeamStepCount(Number(value), fallback)
    : normalizeTeamStepCount(fallback, fallback)
}

function normalizeOptionalStepCount(value: any): number | undefined {
  return optionalWhen((isNumber(value) || isNonBlankString(value)), (normalizeTeamStepCount(Number(value), DefaultTeamWorkerStepCount)))
}

function stripUndefinedFields<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entryValue]) => !isUndefined(entryValue))
  ) as T
}

function isRecord(value: any): value is Record<string, any> {
  return isPlainObject(value)
}

function resolveStrategySource(value: Record<string, any>): Record<string, any> {
  if (isRecord(value.strategies)) {
    return value.strategies
  }

  if (isRecord(value.teamModelMatrix)) {
    return value.teamModelMatrix
  }

  if (ThinkingDepthOrder.every((strategy) => isRecord(value[strategy]))) {
    return value
  }

  throw new AppError('VALIDATION', 'Team profile config must include strategies or teamModelMatrix.')
}

function parseTeamModelMatrix(value: any): {
  teamModelMatrix: TeamModelMatrix
  teamWorkerMaxSteps: number
  teamMaxSteps: number
} {
  if (!isRecord(value)) {
    throw new AppError('VALIDATION', 'Team profile config must be a JSON object.')
  }

  const source = resolveStrategySource(value)
  const defaults = createDefaultTeamModelMatrix()
  const next = createDefaultTeamModelMatrix()

  ThinkingDepthOrder.forEach((strategy) => {
    const strategySource = isRecord(source[strategy]) ? source[strategy] : {}

    TeamWorkerOrder.forEach((workerType: TeamWorkerType) => {
      const workerSource = isRecord(strategySource[workerType]) ? strategySource[workerType] : {}
      const fallback = defaults[strategy][workerType]

      next[strategy][workerType] = {
        provider: 'chat-config',
        model: '',
        allowedModels: normalizeStringList(workerSource.allowedModels, fallback.allowedModels),
        ...stripUndefinedFields<Partial<TeamWorkerModelConfig>>({
          maxSteps: normalizeOptionalStepCount(workerSource.maxSteps),
        }),
      }
    })
  })

  return {
    teamModelMatrix: next,
    teamWorkerMaxSteps: normalizeStepCount(value.teamWorkerMaxSteps, DefaultTeamWorkerStepCount),
    teamMaxSteps: normalizeStepCount(value.teamMaxSteps, DefaultTeamMaxStepCount),
  }
}

function readTeamProfileConfigFile(filePath: string): TeamProfileRuntimeConfig {
  if (!existsSync(filePath)) {
    throw new AppError('NOT_FOUND', `Team profile config does not exist: ${filePath}`)
  }

  try {
    return parseTeamModelMatrix(JSON.parse(readFileSync(filePath, 'utf-8')))
  } catch (error) {
    if (error instanceof AppError) {
      throw error
    }

    throw new AppError('VALIDATION', `Team profile config is invalid: ${filePath}`)
  }
}

function resolveTeamProfileFilePath(workspaceRoot: string, teamProfileId: string): string {
  const filePrefix = 'file:'
  const explicitPath = teamProfileId.startsWith(filePrefix)
    ? teamProfileId.slice(filePrefix.length).trim()
    : ''
  const candidatePath = explicitPath
    ? isAbsolute(explicitPath)
      ? resolve(explicitPath)
      : resolve(workspaceRoot, explicitPath)
    : resolve(workspaceRoot, '.velaros', 'self-iteration', 'team-profiles', `${teamProfileId}.json`)

  if (!isPathInsideRoot(workspaceRoot, candidatePath)) {
    throw new AppError('PERMISSION', 'Team profile config must be inside the task workspace.')
  }

  return candidatePath
}

function resolveTeamProfileConfig(
  dispatch: SelfIterationTaskRunnerDispatch
): TeamProfileRuntimeConfig {
  const teamProfileId = dispatch.executionProfile?.teamProfileId?.trim()
  if (!teamProfileId || SystemTeamProfileIds.has(teamProfileId)) {
    return {}
  }

  if (BuiltinTeamProfileIds.has(teamProfileId)) {
    return {
      teamMaxSteps: DefaultTeamMaxStepCount,
      teamWorkerMaxSteps: DefaultTeamWorkerStepCount,
      teamModelMatrix: createDefaultTeamModelMatrix(),
    }
  }

  if (!teamProfileId.startsWith('file:') && !SafeTeamProfileIdPattern.test(teamProfileId)) {
    throw new AppError('VALIDATION', 'Team profile id must be builtin, system, file:<path>, or a safe profile id.')
  }

  return readTeamProfileConfigFile(
    resolveTeamProfileFilePath(dispatch.workspaceRoot, teamProfileId)
  )
}

export { parseTeamModelMatrix, resolveTeamProfileConfig }
