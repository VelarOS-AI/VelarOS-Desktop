import { useCallback, useMemo, useState } from 'react'
import { isRecord } from '@utils'

import { isArray, isBlank, isString, stringifyPretty } from '@velaros/core'
import {
  createDefaultTeamModelMatrix,
  TeamWorkerOrder,
  ThinkingDepthOrder,
} from '@velaros/core/constants/team'
import type { TeamModelMatrix, TeamWorkerType,ThinkingDepth } from '@velaros/core/types'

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

type AnyRecord = Record<string, any>

type OpenRouterTeamWorkerTemplate = {
  allowedModels: string[]
}

type OpenRouterTeamConfigTemplate = {
  version: typeof TeamModelConfigTemplateVersion
  comments: {
    'zh-CN': string[]
    'en-US': string[]
  }
  strategies: Record<ThinkingDepth, Record<TeamWorkerType, OpenRouterTeamWorkerTemplate>>
}

interface ParsedOpenRouterTeamConfig {
  teamModelMatrix: TeamModelMatrix
}

function normalizeStringList(value: any, fallback: string[]): string[] {
  const source = isArray(value)
    ? value
    :isString(value)
      ? value.split(/[\n,]+/)
      : fallback
  const seen = new Set<string>()
  const normalized: string[] = []

  source.forEach((item) => {
    if (!isString(item)) return

    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) return

    seen.add(trimmed)
    normalized.push(trimmed)
  })

  return normalized
}

function buildOpenRouterTeamExport(matrix: TeamModelMatrix): OpenRouterTeamConfigTemplate {
  return {
    version: TeamModelConfigTemplateVersion,
    comments: {
      'zh-CN': [
        'strategies.<depth>.<role>.allowedModels 是该角色在对应运行策略下允许使用的模型列表。',
      ],
      'en-US': [
        'strategies.<depth>.<role>.allowedModels is the list of models that role may use at the matching run strategy.',
      ],
    },
    strategies: Object.fromEntries(
      ThinkingDepthOrder.map((strategy) => [
        strategy,
        Object.fromEntries(
          TeamWorkerOrder.map((workerType) => {
            const workerConfig = matrix[strategy][workerType]
            return [
              workerType,
              {
                allowedModels: [...workerConfig.allowedModels],
              },
            ]
          })
        ),
      ])
    ) as OpenRouterTeamConfigTemplate['strategies'],
  }
}

function createOpenRouterTeamConfigTemplate(): OpenRouterTeamConfigTemplate {
  return buildOpenRouterTeamExport(createDefaultTeamModelMatrix())
}

function resolveStrategySource(value: any): AnyRecord {
  if (!isRecord(value)) {
    throw new RendererError(InvalidTeamConfigMessage)
  }

  if (isRecord(value.strategies)) return value.strategies

  if (isRecord(value.teamModelMatrix)) return value.teamModelMatrix

  if (ThinkingDepthOrder.every((strategy) => isRecord(value[strategy]))) return value

  throw new RendererError(InvalidTeamConfigMessage)
}

function parseOpenRouterTeamConfig(value: any): ParsedOpenRouterTeamConfig {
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
      }
    })
  })

  return {
    teamModelMatrix: next,
  }
}

function getImportErrorMessage(error: any, fallback: string): string {
  if (
    error instanceof SyntaxError ||
    (error instanceof Error && error.message === InvalidTeamConfigMessage)
  ) return fallback

  if (error instanceof Error && !isBlank(error.message)) return error.message

  return fallback
}

export function useTeamModelConfigImportSettings(): TeamModelConfigImportCardProps {
  const { t } = useI18n()
  const { teamModel } = useSystemConfig()
  const { teamModelMatrix, setTeamModelMatrix } = teamModel
  const [feedback, setFeedback] = useState<Nullable<TeamModelConfigImportFeedback>>(null)

  const previewJsonText = useMemo(
    () => `${stringifyPretty(buildOpenRouterTeamExport(teamModelMatrix))}\n`,
    [teamModelMatrix]
  )

  const templateText = useMemo(
    () => `${stringifyPretty(createOpenRouterTeamConfigTemplate())}\n`,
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
  }, [setTeamModelMatrix, t])

  const handleImportFile = useCallback(
    (file: File): void => {
      void (async () => {
        try {
          const text = await file.text()
          const parsed = JSON.parse(text)
          const config = parseOpenRouterTeamConfig(parsed)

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
    [setTeamModelMatrix, t]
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
