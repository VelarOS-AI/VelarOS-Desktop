import { useCallback, useMemo } from 'react'

import type { ChatPromptFeatureId } from '@shared/types'
import type { ChatInputPromptFeatureGroupOption } from '@components/chat/composer/chatInputTypes'
import {
  ChatPromptFeatureOptions,
  ChatPromptFeatureOrder,
  isOfficePromptFeature,
  NonOfficePromptFeatureOptions,
  OfficePromptFeatureIds,
} from '@components/chat/composer/chatInputUtils'

interface UseComposerPromptFeaturesArgs {
  promptFeatures: ChatPromptFeatureId[]
  lockedPromptFeatures?: ChatPromptFeatureId[]
  onPromptFeaturesChange?: (features: ChatPromptFeatureId[]) => void
}

interface UseComposerPromptFeaturesResult {
  selectedPromptFeatures: ReadonlySet<ChatPromptFeatureId>
  activePluginOptions: ChatInputPromptFeatureGroupOption[]
  hasOfficeFeatureSelected: boolean
  updatePromptFeature: (feature: ChatPromptFeatureId, enabled: boolean) => void
  updatePromptFeatureGroup: (
    option: ChatInputPromptFeatureGroupOption,
    enabled: boolean
  ) => void
}

function emitOrderedFeatures(nextFeatures: Set<ChatPromptFeatureId>): ChatPromptFeatureId[] {
  return ChatPromptFeatureOrder.filter((candidate) => nextFeatures.has(candidate))
}

export function useComposerPromptFeatures({
  promptFeatures,
  lockedPromptFeatures = [],
  onPromptFeaturesChange,
}: UseComposerPromptFeaturesArgs): UseComposerPromptFeaturesResult {
  const lockedPromptFeatureSet = useMemo(
    () => new Set<ChatPromptFeatureId>(lockedPromptFeatures),
    [lockedPromptFeatures]
  )
  const selectedPromptFeatures = useMemo(
    () => new Set<ChatPromptFeatureId>([...promptFeatures, ...lockedPromptFeatures]),
    [lockedPromptFeatures, promptFeatures]
  )

  const activePluginOptions = useMemo(() => {
    const options: ChatInputPromptFeatureGroupOption[] = []
    const selectedOfficeFeatures = OfficePromptFeatureIds.filter((featureId) =>
      selectedPromptFeatures.has(featureId),
    )

    if (selectedPromptFeatures.has('office') || !selectedOfficeFeatures.isEmpty) {
      const officeOption = ChatPromptFeatureOptions.find((option) => option.id === 'office')
      if (officeOption) {
        options.push({
          ...officeOption,
          featureIds: ['office', ...selectedOfficeFeatures],
        })
      }
    }

    options.push(
      ...NonOfficePromptFeatureOptions.filter((option) => selectedPromptFeatures.has(option.id)).map(
        (option) => ({
          ...option,
          featureIds: [option.id],
        }),
      ),
    )

    options.sort((a, b) => {
      const rank = (id: string): number => {
        const index = ChatPromptFeatureOrder.indexOf(id as ChatPromptFeatureId)
        return index === -1 ? 999_999 : index
      }

      return rank(a.id) - rank(b.id)
    })

    return options
  }, [selectedPromptFeatures])

  const hasOfficeFeatureSelected = useMemo(
    () =>
      selectedPromptFeatures.has('office') ||
      OfficePromptFeatureIds.some((feature) => selectedPromptFeatures.has(feature)),
    [selectedPromptFeatures],
  )

  const updatePromptFeature = useCallback(
    (feature: ChatPromptFeatureId, enabled: boolean): void => {
      if (!onPromptFeaturesChange) {
        return
      }

      if (!enabled && lockedPromptFeatureSet.has(feature)) {
        return
      }

      const nextFeatures = new Set([...promptFeatures, ...lockedPromptFeatures])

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
      if (!onPromptFeaturesChange) {
        return
      }

      const nextFeatures = new Set([...promptFeatures, ...lockedPromptFeatures])
      const touchesOffice = option.featureIds.some((feature: ChatPromptFeatureId) =>
        isOfficePromptFeature(feature),
      )

      if (touchesOffice) {
        nextFeatures.delete('office')
      }

      option.featureIds.forEach((feature: ChatPromptFeatureId) => {
        if (enabled) {
          nextFeatures.add(feature)
        } else if (!lockedPromptFeatureSet.has(feature)) {
          nextFeatures.delete(feature)
        }
      })

      lockedPromptFeatureSet.forEach((lockedFeature) => nextFeatures.add(lockedFeature))
      onPromptFeaturesChange(emitOrderedFeatures(nextFeatures))
    },
    [lockedPromptFeatureSet, lockedPromptFeatures, onPromptFeaturesChange, promptFeatures]
  )

  return {
    selectedPromptFeatures,
    activePluginOptions,
    hasOfficeFeatureSelected,
    updatePromptFeature,
    updatePromptFeatureGroup,
  }
}
