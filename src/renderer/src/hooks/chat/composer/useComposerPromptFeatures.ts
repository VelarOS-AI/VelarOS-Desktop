import { useCallback, useMemo } from 'react'

import type { ChatPromptFeatureId } from '@velaros/core/types'

import type { ChatInputPromptFeatureGroupOption } from '@components/chat/composer/chatInputTypes'
import {
  ChatPromptFeatureOrder,
  isOfficePromptFeature,
  OfficePromptFeatureIds,
} from '@components/chat/composer/chatInputUtils'

import {
  applyPromptFeatureGroupSelection,
  buildActivePluginOptions,
  buildAvailablePluginOptions,
} from './useComposerPromptFeatures.pure'

interface UseComposerPromptFeaturesArgs {
  promptFeatures: ChatPromptFeatureId[]
  lockedPromptFeatures?: ChatPromptFeatureId[]
  onPromptFeaturesChange?: (features: ChatPromptFeatureId[]) => void
}

interface UseComposerPromptFeaturesResult {
  selectedPromptFeatures: ReadonlySet<ChatPromptFeatureId>
  pluginOptions: ChatInputPromptFeatureGroupOption[]
  activePluginOptions: ChatInputPromptFeatureGroupOption[]
  hasOfficeFeatureSelected: boolean
  updatePromptFeature: (feature: ChatPromptFeatureId, enabled: boolean) => void
  updateExclusivePromptFeature: (
    feature: ChatPromptFeatureId,
    excludedFeatures: readonly ChatPromptFeatureId[],
    enabled: boolean
  ) => void
  updatePromptFeatureGroup: (
    option: ChatInputPromptFeatureGroupOption,
    enabled: boolean
  ) => void
}

const EmptyLockedPromptFeatures: ChatPromptFeatureId[] = []

function emitOrderedFeatures(nextFeatures: Set<ChatPromptFeatureId>): ChatPromptFeatureId[] {
  return ChatPromptFeatureOrder.filter((candidate) => nextFeatures.has(candidate))
}

function buildPromptFeatureSet(
  promptFeatures: readonly ChatPromptFeatureId[],
  lockedPromptFeatures: readonly ChatPromptFeatureId[]
): Set<ChatPromptFeatureId> {
  const nextFeatures = new Set<ChatPromptFeatureId>()
  promptFeatures.forEach((feature) => nextFeatures.add(feature))
  lockedPromptFeatures.forEach((feature) => nextFeatures.add(feature))
  return nextFeatures
}

export function useComposerPromptFeatures({
  promptFeatures,
  lockedPromptFeatures = EmptyLockedPromptFeatures,
  onPromptFeaturesChange,
}: UseComposerPromptFeaturesArgs): UseComposerPromptFeaturesResult {
  const lockedPromptFeatureSet = useMemo(
    () => new Set<ChatPromptFeatureId>(lockedPromptFeatures),
    [lockedPromptFeatures]
  )
  const selectedPromptFeatures = useMemo(
    () => buildPromptFeatureSet(promptFeatures, lockedPromptFeatures),
    [lockedPromptFeatures, promptFeatures]
  )

  const activePluginOptions = useMemo(
    () => buildActivePluginOptions(selectedPromptFeatures),
    [selectedPromptFeatures]
  )
  const pluginOptions = useMemo(() => buildAvailablePluginOptions(), [])

  const hasOfficeFeatureSelected = useMemo(
    () =>
      selectedPromptFeatures.has('office') ||
      OfficePromptFeatureIds.some((feature) => selectedPromptFeatures.has(feature)),
    [selectedPromptFeatures],
  )

  const updatePromptFeature = useCallback(
    (feature: ChatPromptFeatureId, enabled: boolean): void => {
      if (!onPromptFeaturesChange) return

      if (!enabled && lockedPromptFeatureSet.has(feature)) return

      const nextFeatures = buildPromptFeatureSet(promptFeatures, lockedPromptFeatures)

      if (feature === 'office') {
        if (enabled) {
          OfficePromptFeatureIds.forEach((officeFeature) => nextFeatures.delete(officeFeature))
          nextFeatures.add('office')
        } else {
          nextFeatures.delete('office')
          OfficePromptFeatureIds.forEach((officeFeature) => nextFeatures.delete(officeFeature))
        }
      } else if (isOfficePromptFeature(feature)) {
        const hadFullOffice = nextFeatures.has('office')
        nextFeatures.delete('office')

        if (enabled) {
          if (hadFullOffice) {
            OfficePromptFeatureIds.forEach((officeFeature) => nextFeatures.delete(officeFeature))
          }
          nextFeatures.add(feature)
        } else {
          nextFeatures.delete(feature)
        }
      } else if (enabled) {
        nextFeatures.add(feature)
      } else {
        nextFeatures.delete(feature)
      }

      lockedPromptFeatureSet.forEach((lockedFeature) => nextFeatures.add(lockedFeature))
      onPromptFeaturesChange(emitOrderedFeatures(nextFeatures))
    },
    [lockedPromptFeatureSet, lockedPromptFeatures, onPromptFeaturesChange, promptFeatures]
  )

  const updatePromptFeatureGroup = useCallback(
    (option: ChatInputPromptFeatureGroupOption, enabled: boolean): void => {
      if (!onPromptFeaturesChange) return

      onPromptFeaturesChange(
        applyPromptFeatureGroupSelection({
          promptFeatures,
          lockedPromptFeatures,
          option,
          enabled,
        })
      )
    },
    [lockedPromptFeatures, onPromptFeaturesChange, promptFeatures]
  )

  const updateExclusivePromptFeature = useCallback(
    (
      feature: ChatPromptFeatureId,
      excludedFeatures: readonly ChatPromptFeatureId[],
      enabled: boolean
    ): void => {
      if (!onPromptFeaturesChange) return

      const nextFeatures = buildPromptFeatureSet(promptFeatures, lockedPromptFeatures)
      if (enabled) {
        excludedFeatures.forEach((excluded) => {
          if (!lockedPromptFeatureSet.has(excluded)) nextFeatures.delete(excluded)
        })
        nextFeatures.add(feature)
      } else if (!lockedPromptFeatureSet.has(feature)) {
        nextFeatures.delete(feature)
      }
      lockedPromptFeatureSet.forEach((lockedFeature) => nextFeatures.add(lockedFeature))
      onPromptFeaturesChange(emitOrderedFeatures(nextFeatures))
    },
    [lockedPromptFeatureSet, lockedPromptFeatures, onPromptFeaturesChange, promptFeatures]
  )

  return {
    selectedPromptFeatures,
    pluginOptions,
    activePluginOptions,
    hasOfficeFeatureSelected,
    updatePromptFeature,
    updateExclusivePromptFeature,
    updatePromptFeatureGroup,
  }
}
