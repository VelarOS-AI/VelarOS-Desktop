import { useCallback, useMemo, useState } from 'react'

import { normalizeExecutionStepCount } from '@shared/constants/steps'
import {
  createDefaultTeamModelMatrix,
  TeamStrategyOrder,
  TeamWorkerOrder,
} from '@shared/constants/team'
import type { TeamModelMatrix, TeamStrategy, TeamWorkerType } from '@shared/types'
import type {
  TeamModelConfigImportCardProps,
  TeamModelConfigImportFeedback,
} from '@components/business/model'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { downloadTextFile } from '@utils/dom/download.utils'
import { useI18n } from '@/i18n'

const TeamModelConfigTemplateVersion = 1
const TeamModelConfigTemplateFilename = 'velaros-openrouter-team-template.json'
const InvalidTeamConfigMessage = 'invalid-team-model-config'

type UnknownRecord = Record<string, unknown>

type OpenRouterTeamWorkerTemplate = {
  allowedModels: string[]
  maxSteps: number
}

type OpenRouterTeamConfigTemplate = {
  version: typeof TeamModelConfigTemplateVersion
  strategies: Record<TeamStrategy, Record<TeamWorkerType, OpenRouterTeamWorkerTemplate>>
}

function isRecord(value: unknown): value is UnknownRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function normalizeStringList(value: unknown, fallback: string[]): string[] {
  const source = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[\n,]+/)
      : fallback
  const seen = new Set<string>()
  const normalized: string[] = []

  source.forEach((item) => {
    if (typeof item !== 'string') {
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
  if (typeof value === 'number') {
    return normalizeExecutionStepCount(value, fallback)
  }

  if (typeof value === 'string' && !value.trim().isBlank) {
    return normalizeExecutionStepCount(+value, fallback)
  }

  return normalizeExecutionStepCount(fallback, fallback)
}

function createOpenRouterTeamConfigTemplate(): OpenRouterTeamConfigTemplate {
  const matrix = createDefaultTeamModelMatrix()

  return {
    version: TeamModelConfigTemplateVersion,
    strategies: Object.fromEntries(
      TeamStrategyOrder.map((strategy) => [
        strategy,
        Object.fromEntries(
          TeamWorkerOrder.map((workerType) => {
            const workerConfig = matrix[strategy][workerType]
            return [
              workerType,
              {
                allowedModels: [...workerConfig.allowedModels],
                maxSteps: workerConfig.maxSteps,
              },
            ]
          })
        ),
      ])
    ) as OpenRouterTeamConfigTemplate['strategies'],
  }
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

  if (TeamStrategyOrder.every((strategy) => isRecord(value[strategy]))) {
    return value
  }

  throw new RendererError(InvalidTeamConfigMessage)
}

function parseOpenRouterTeamConfig(value: unknown): TeamModelMatrix {
  const source = resolveStrategySource(value)
  const defaults = createDefaultTeamModelMatrix()
  const next = createDefaultTeamModelMatrix()

  TeamStrategyOrder.forEach((strategy) => {
    const strategySource = isRecord(source[strategy]) ? source[strategy] : {}

    TeamWorkerOrder.forEach((workerType) => {
      const workerSource = isRecord(strategySource[workerType]) ? strategySource[workerType] : {}
      const fallback = defaults[strategy][workerType]

      next[strategy][workerType] = {
        provider: 'chat-config',
        model: '',
        allowedModels: normalizeStringList(workerSource.allowedModels, fallback.allowedModels),
        maxSteps: normalizeStepCount(workerSource.maxSteps, fallback.maxSteps),
      }
    })
  })

  return next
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
  const { setTeamModelMatrix } = teamModel
  const [feedback, setFeedback] = useState<Nullable<TeamModelConfigImportFeedback>>(null)

  const templateText = useMemo(
    () => `${JSON.stringify(createOpenRouterTeamConfigTemplate(), null, 2)}\n`,
    []
  )

  const handleDownloadTemplate = useCallback((): void => {
    downloadTextFile(TeamModelConfigTemplateFilename, templateText, {
      mimeType: 'application/json;charset=utf-8',
    })
  }, [templateText])

  const handleImportFile = useCallback(
    (file: File): void => {
      void (async () => {
        try {
          const text = await file.text()
          const parsed = JSON.parse(text) as unknown
          const matrix = parseOpenRouterTeamConfig(parsed)
          const result = await setTeamModelMatrix(matrix)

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
    [setTeamModelMatrix, t]
  )

  return {
    copy: {
      title: t('settings.teamConfigImportTitle'),
      hint: t('settings.teamConfigImportHint'),
      downloadTemplateLabel: t('settings.teamConfigDownloadTemplate'),
      uploadLabel: t('settings.teamConfigUpload'),
      fileHint: t('settings.teamConfigUploadHint'),
    },
    feedback,
    onDownloadTemplate: handleDownloadTemplate,
    onImportFile: handleImportFile,
  }
}
