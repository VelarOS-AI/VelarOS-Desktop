import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'

import { isPathInsideRoot } from '@velaros/core/utils/PathContainmentHelper'
import { isRecord } from '@velaros/core/utils/unknownJsonRecord'

import { normalizePromptFeatures, PluginPromptFeatures } from '@velaros/core/constants/promptFeatures'
import { AppError } from '@shared/error'
import type {
  ChatPromptFeatureId,
  SelfIterationTaskPluginProfile,
  SelfIterationTaskRunnerDispatch,
} from '@shared/types'

const BuiltinPluginProfiles: Record<string, SelfIterationTaskPluginProfile> = {
  'builtin:none': {
    enabledPluginIds: [],
    disabledPluginIds: [],
  },
  'builtin:self-iteration': {
    enabledPluginIds: ['browser'],
  },
  'builtin:self-iteration-debug': {
    enabledPluginIds: ['browser'],
  },
  'builtin:browser': {
    enabledPluginIds: ['browser'],
  },
  'builtin:office': {
    enabledPluginIds: ['office'],
  },
  'builtin:office-documents': {
    enabledPluginIds: ['office-document'],
  },
  'builtin:widget': {
    enabledPluginIds: ['widget'],
  },
}

const PluginPromptFeatureIds = new Set<string>(PluginPromptFeatures)
const SafePluginProfileIdPattern = /^[\w.-]+$/

function isPluginPromptFeatureId(value: string): value is ChatPromptFeatureId {
  return PluginPromptFeatureIds.has(value)
}

function normalizeStringList(value: unknown, fallback: string[] = []): string[] {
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

function normalizePluginIds(value: unknown): ChatPromptFeatureId[] {
  return normalizePromptFeatures(normalizeStringList(value).filter(isPluginPromptFeatureId))
}

function stripUndefinedFields<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entryValue]) => !isUndefined(entryValue))
  ) as T
}

function parsePluginProfileConfig(value: unknown): SelfIterationTaskPluginProfile {
  if (!isRecord(value)) {
    throw new AppError('VALIDATION', 'Plugin profile config must be a JSON object.')
  }

  const enabledSource =
    value.enabledPluginIds ?? value.enabledPlugins ?? value.promptFeatures ?? value.features
  const disabledSource = value.disabledPluginIds ?? value.disabledPlugins

  return stripUndefinedFields({
    enabledPluginIds: normalizePluginIds(enabledSource),
    disabledPluginIds: normalizePluginIds(disabledSource),
    allowInactivePluginSuggestions: isBoolean(value.allowInactivePluginSuggestions)
      ? value.allowInactivePluginSuggestions
      : undefined,
  })
}

function readPluginProfileConfigFile(filePath: string): SelfIterationTaskPluginProfile {
  if (!existsSync(filePath)) {
    throw new AppError('NOT_FOUND', `Plugin profile config does not exist: ${filePath}`)
  }

  try {
    return parsePluginProfileConfig(JSON.parse(readFileSync(filePath, 'utf-8')))
  } catch (error) {
    if (error instanceof AppError) {
      throw error
    }

    throw new AppError('VALIDATION', `Plugin profile config is invalid: ${filePath}`)
  }
}

function resolvePluginProfileFilePath(workspaceRoot: string, pluginConfigRef: string): string {
  const filePrefix = 'file:'
  const explicitPath = pluginConfigRef.startsWith(filePrefix)
    ? pluginConfigRef.slice(filePrefix.length).trim()
    : ''
  const candidatePath = explicitPath
    ? isAbsolute(explicitPath)
      ? resolve(explicitPath)
      : resolve(workspaceRoot, explicitPath)
    : resolve(workspaceRoot, '.velaros', 'self-iteration', 'plugin-profiles', `${pluginConfigRef}.json`)

  if (!isPathInsideRoot(workspaceRoot, candidatePath)) {
    throw new AppError('PERMISSION', 'Plugin profile config must be inside the task workspace.')
  }

  return candidatePath
}

function resolvePluginConfigRef(
  workspaceRoot: string,
  pluginConfigRef: string
): SelfIterationTaskPluginProfile {
  if (pluginConfigRef.startsWith('builtin:')) {
    const builtin = BuiltinPluginProfiles[pluginConfigRef]
    if (!builtin) {
      throw new AppError('VALIDATION', `Unknown builtin plugin profile: ${pluginConfigRef}`)
    }

    return builtin
  }

  if (!pluginConfigRef.startsWith('file:') && !SafePluginProfileIdPattern.test(pluginConfigRef)) {
    throw new AppError(
      'VALIDATION',
      'Plugin profile ref must be builtin:<id>, file:<path>, or a safe profile id.'
    )
  }

  return readPluginProfileConfigFile(
    resolvePluginProfileFilePath(workspaceRoot, pluginConfigRef)
  )
}

function applyPluginProfile(
  enabled: Set<ChatPromptFeatureId>,
  disabled: Set<ChatPromptFeatureId>,
  profile: SelfIterationTaskPluginProfile
): void {
  normalizePluginIds(profile.enabledPluginIds).forEach((pluginId) => {
    disabled.delete(pluginId)
    enabled.add(pluginId)
  })

  normalizePluginIds(profile.disabledPluginIds).forEach((pluginId) => {
    enabled.delete(pluginId)
    disabled.add(pluginId)
  })
}

function resolvePluginPromptFeatures(
  dispatch: SelfIterationTaskRunnerDispatch
): ChatPromptFeatureId[] {
  return resolvePluginPromptFeaturesForProfile(dispatch.workspaceRoot, dispatch.pluginProfile)
}

function resolvePluginPromptFeaturesForProfile(
  workspaceRoot: string,
  profile: LooseOptional<SelfIterationTaskPluginProfile>
): ChatPromptFeatureId[] {
  if (!profile) {
    return []
  }

  const enabled = new Set<ChatPromptFeatureId>()
  const disabled = new Set<ChatPromptFeatureId>()

  normalizeStringList(profile.pluginConfigRefs).forEach((pluginConfigRef) => {
    applyPluginProfile(enabled, disabled, resolvePluginConfigRef(workspaceRoot, pluginConfigRef))
  })
  applyPluginProfile(enabled, disabled, profile)

  return normalizePromptFeatures([...enabled].filter((pluginId) => !disabled.has(pluginId)))
}

export {
  parsePluginProfileConfig,
  resolvePluginPromptFeatures,
  resolvePluginPromptFeaturesForProfile,
}
