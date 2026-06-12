import type { ChatPromptFeatureId } from '@velaros/core/types'

import type { ChatInputPromptFeatureGroupOption } from '@components/chat/composer/chatInputTypes'
import {
  ChatPromptFeatureOptions,
  ChatPromptFeatureOrder,
  NonOfficePromptFeatureOptions,
  OfficePromptFeatureOptions,
} from '@components/chat/composer/chatInputUtils'

function clonePromptFeatureOption(
  option: ChatInputPromptFeatureGroupOption
): ChatInputPromptFeatureGroupOption {
  return {
    ...option,
    featureIds: [...option.featureIds],
  }
}

function getPromptFeatureRank(option: ChatInputPromptFeatureGroupOption): number {
  const candidateIds = !option.featureIds.isEmpty
    ? option.featureIds
    : [option.id as ChatPromptFeatureId]
  const ranks = candidateIds.map((id) => ChatPromptFeatureOrder.indexOf(id))
  const validRanks = ranks.filter((rank) => rank >= 0)

  return !validRanks.isEmpty ? Math.min(...validRanks) : 999_999
}

export function buildActivePluginOptions(
  selectedPromptFeatures: ReadonlySet<ChatPromptFeatureId>
): ChatInputPromptFeatureGroupOption[] {
  const options: ChatInputPromptFeatureGroupOption[] = []

  if (selectedPromptFeatures.has('office')) {
    const officeOption = ChatPromptFeatureOptions.find((option) => option.id === 'office')

    if (officeOption) {
      options.push({
        ...officeOption,
        featureIds: ['office'],
      })
    }
  } else {
    for (const option of OfficePromptFeatureOptions) {
      if (option.featureIds.some((featureId) => selectedPromptFeatures.has(featureId))) {
        options.push(clonePromptFeatureOption(option))
      }
    }
  }

  for (const option of NonOfficePromptFeatureOptions) {
    if (selectedPromptFeatures.has(option.id)) {
      options.push({
        ...option,
        featureIds: [option.id],
      })
    }
  }

  return options.sort((a, b) => getPromptFeatureRank(a) - getPromptFeatureRank(b))
}
