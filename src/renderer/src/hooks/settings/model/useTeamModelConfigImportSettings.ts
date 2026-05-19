import { useCallback, useMemo, useState } from 'react'
import { isRecord } from '@utils'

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
import type { TeamModelMatrix, TeamWorkerType,ThinkingDepth } from '@shared/types'
import type {
  TeamModelConfigImportCardProps,
  TeamModelConfigImportFeedback,
} from '@components/business/model'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { downloadTextFile } from '@utils/dom/download.utils'
import { useI18n } from '@/i18n'

const TeamModelConfigTemplateVersion = 2
const TeamModelConfigTemplateFilename = 'velaros-openrouter-team-template.json'
const InvalidTeamConfigMessage = 'invalid-team-model-config'

type UnknownRecord = Record<string, unknown>

type OpenRouterTeamWorkerTemplate = {
  allowedModels: string[]
  maxSteps?: number
}

type OpenRouterTeamConfigTemplate = {
  version: typeof TeamModelConfigTemplateVersion
  comments: {
    'zh-CN': string[]
    'en-US': string[]
  }
  teamWorkerMaxSteps: number
  teamMaxSteps: number
  strategies: Record<ThinkingDepth, Record<TeamWorkerType, OpenRouterTeamWorkerTemplate>>
}

interface TeamStepConfig {
  teamWorkerMaxSteps: number
  teamMaxSteps: number
}

interface ParsedOpenRouterTeamConfig extends TeamStepConfig {
  teamModelMatrix: TeamModelMatrix
}

function normalizeStringList(value: unknown, fallback: string[]): string[] {
  const source =isArray(value)
    ? value
    :isString(value)
      ? value.split(/[\n,]+/)
      : fallback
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

function normalizeStepCount(value: unknown, fallback: number): number {
  if (isNumber(value)) {
    return normalizeTeamStepCount(value, fallback)
  }

  if (isNonBlankString(value)) {
    return normalizeTeamStepCount(+value, fallback)
  }

  return normalizeTeamStepCount(fallback, fallback)
}

function normalizeOptionalStepCount(value: unknown): number | undefined {
  if (isNumber(value)) {
    return normalizeTeamStepCount(value, DefaultTeamWorkerStepCount)
  }

  if (isNonBlankString(value)) {
    return normalizeTeamStepCount(+value, DefaultTeamWorkerStepCount)
  }

  return undefined
}

function buildOpenRouterTeamExport(
  matrix: TeamModelMatrix,
  stepConfig: TeamStepConfig
): OpenRouterTeamConfigTemplate {
  return {
    version: TeamModelConfigTemplateVersion,
    comments: {
      'zh-CN': [
        'teamWorkerMaxSteps 是每个子线程/worker 的默认最大步数；不需要在每个角色里重复配置。',
        'teamMaxSteps 是一次 Team 模式运行的总步数预算；所有子线程会共享这个预算。',
        'strategies.<depth>.<role>.maxSteps 是可选字段；填写后只覆盖该角色，否则使用 teamWorkerMaxSteps。',
      ],
      'en-US': [
        'teamWorkerMaxSteps is the default per-worker sub-thread step budget; you do not need to repeat it on every role.',
        'teamMaxSteps is the total step budget for one Team-mode run; all worker threads share it.',
        'strategies.<depth>.<role>.maxSteps is optional; when present it overrides only that role, otherwise teamWorkerMaxSteps is used.',
      ],
    },
    teamWorkerMaxSteps: stepConfig.teamWorkerMaxSteps,
    teamMaxSteps: stepConfig.teamMaxSteps,
    strategies: Object.fromEntries(
      ThinkingDepthOrder.map((strategy) => [
        strategy,
        Object.fromEntries(
          TeamWorkerOrder.map((workerType) => {
            const workerConfig = matrix[strategy][workerType]
            return [
              workerType,
              stripUndefinedFields({
                allowedModels: [...workerConfig.allowedModels],
                maxSteps: workerConfig.maxSteps,
              }),
            ]
          })
        ),
      ])
    ) as OpenRouterTeamConfigTemplate['strategies'],
  }
}

function createOpenRouterTeamConfigTemplate(): OpenRouterTeamConfigTemplate {
  return buildOpenRouterTeamExport(createDefaultTeamModelMatrix(), {
    teamWorkerMaxSteps: DefaultTeamWorkerStepCount,
    teamMaxSteps: DefaultTeamMaxStepCount,
  })
}

function stripUndefinedFields<T extends UnknownRecord>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entryValue]) => entryValue !== undefined)
  ) as T
}

function resolveStrategySource(value: unknown): UnknownRecord {
  if (!isRecord(value)) {
    throw new RendererError(InvalidTeamConfigMessage)
  }

  if (isRecord(value.strategies)) {
    return value.strategies
  }

  if (isRecord(value.teamModelMatrix)) {
    return value.teamModelMatrix
  }

  if (ThinkingDepthOrder.every((strategy) => isRecord(value[strategy]))) {
    return value
  }

  throw new RendererError(InvalidTeamConfigMessage)
}

function parseOpenRouterTeamConfig(
  value: unknown,
  fallbackStepConfig: TeamStepConfig
): ParsedOpenRouterTeamConfig {
  if (!isRecord(value)) {
    throw new RendererError(InvalidTeamConfigMessage)
  }

  const source = resolveStrategySource(value)
  const defaults = createDefaultTeamModelMatrix()
  const next = createDefaultTeamModelMatrix()

  ThinkingDepthOrder.forEach((strategy) => {
    const strategySource = isRecord(source[strategy]) ? source[strategy] : {}

    TeamWorkerOrder.forEach((workerType) => {
      const workerSource = isRecord(strategySource[workerType]) ? strategySource[workerType] : {}
      const fallback = defaults[strategy][workerType]

      next[strategy][workerType] = {
        provider: 'chat-config',
        model: '',
        allowedModels: normalizeStringList(workerSource.allowedModels, fallback.allowedModels),
        ...stripUndefinedFields({
          maxSteps: normalizeOptionalStepCount(workerSource.maxSteps),
        }),
      }
    })
  })

  return {
    teamModelMatrix: next,
    teamWorkerMaxSteps: normalizeStepCount(
      value.teamWorkerMaxSteps,
      fallbackStepConfig.teamWorkerMaxSteps
    ),
    teamMaxSteps: normalizeStepCount(value.teamMaxSteps, fallbackStepConfig.teamMaxSteps),
  }
}

function getImportErrorMessage(error: unknown, fallback: string): string {
  if (
    error instanceof SyntaxError ||
    (error instanceof Error && error.message === InvalidTeamConfigMessage)
  ) {
    return fallback
  }

  if (error instanceof Error && !error.message.isBlank) {
    return error.message
  }

  return fallback
}

export function useTeamModelConfigImportSettings(): TeamModelConfigImportCardProps {
  const { t } = useI18n()
  const { teamModel } = useSystemConfig()
  const {
    teamMaxSteps,
    teamModelMatrix,
    teamWorkerMaxSteps,
    setTeamModelMatrix,
    setTeamStepConfig,
  } = teamModel
  const [feedback, setFeedback] = useState<Nullable<TeamModelConfigImportFeedback>>(null)

  const previewJsonText = useMemo(
    () =>
      `${JSON.stringify(
        buildOpenRouterTeamExport(teamModelMatrix, { teamWorkerMaxSteps, teamMaxSteps }),
        null,
        2
      )}\n`,
    [teamMaxSteps, teamModelMatrix, teamWorkerMaxSteps]
  )

  const templateText = useMemo(
    () => `${JSON.stringify(createOpenRouterTeamConfigTemplate(), null, 2)}\n`,
    []
  )

  const handleDownloadTemplate = useCallback((): void => {
    downloadTextFile(TeamModelConfigTemplateFilename, templateText, {
      mimeType: 'application/json;charset=utf-8',
    })
  }, [templateText])

  const handleUseBuiltin = useCallback((): void => {
    void (async () => {
      try {
        const stepResult = await setTeamStepConfig({
          teamWorkerMaxSteps: DefaultTeamWorkerStepCount,
          teamMaxSteps: DefaultTeamMaxStepCount,
        })

        if (!stepResult.ok) {
          throw new RendererError(stepResult.error.message)
        }

        const result = await setTeamModelMatrix(createDefaultTeamModelMatrix())

        if (!result.ok) {
          throw new RendererError(result.error.message)
        }

        setFeedback({
          tone: 'success',
          message: t('settings.teamConfigBuiltinSuccess'),
        })
      } catch (error) {
        setFeedback({
          tone: 'error',
          message: error instanceof Error ? error.message : t('settings.teamConfigImportInvalid'),
        })
      }
    })()
  }, [setTeamModelMatrix, setTeamStepConfig, t])

  const handleImportFile = useCallback(
    (file: File): void => {
      void (async () => {
        try {
          const text = await file.text()
          const parsed = JSON.parse(text) as unknown
          const config = parseOpenRouterTeamConfig(parsed, {
            teamWorkerMaxSteps,
            teamMaxSteps,
          })
          const stepResult = await setTeamStepConfig({
            teamWorkerMaxSteps: config.teamWorkerMaxSteps,
            teamMaxSteps: config.teamMaxSteps,
          })

          if (!stepResult.ok) {
            throw new RendererError(stepResult.error.message)
          }

          const result = await setTeamModelMatrix(config.teamModelMatrix)

          if (!result.ok) {
            throw new RendererError(result.error.message)
          }

          setFeedback({
            tone: 'success',
            message: t('settings.teamConfigImportSuccess'),
          })
        } catch (error) {
          setFeedback({
            tone: 'error',
            message: getImportErrorMessage(error, t('settings.teamConfigImportInvalid')),
          })
        }
      })()
    },
    [setTeamModelMatrix, setTeamStepConfig, t, teamMaxSteps, teamWorkerMaxSteps]
  )

  return {
    copy: {
      title: t('settings.teamConfigImportTitle'),
      hint: t('settings.teamConfigImportHint'),
      useBuiltinLabel: t('settings.teamConfigUseBuiltin'),
      downloadTemplateLabel: t('settings.teamConfigDownloadTemplate'),
      uploadLabel: t('settings.teamConfigUpload'),
    },
    previewJsonText,
    feedback,
    onUseBuiltin: handleUseBuiltin,
    onDownloadTemplate: handleDownloadTemplate,
    onImportFile: handleImportFile,
  }
}
