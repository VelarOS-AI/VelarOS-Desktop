import { AgentEnginesModId } from '@mods/agent-engines/identity'
import { BrowserModId } from '@mods/browser/identity'
import { CliConnectorsModId } from '@mods/cli-connectors/identity'
import { ComputerUseModId } from '@mods/computer-use/identity'
import { FeedbackModId } from '@mods/feedback/identity'
import { FlaggedTasksModId } from '@mods/flagged-tasks/identity'
import { DesktopOfficialModIds } from '@mods/identityCatalog'
import { ImageGenerationModId } from '@mods/image-generation/identity'
import { MemoryModId } from '@mods/memory/identity'
import { OfficeModId } from '@mods/office/identity'
import { ProjectModId } from '@mods/project/identity'
import { ScheduledTasksModId } from '@mods/scheduled-tasks/identity'
import { SystemModId } from '@mods/system/identity'
import { VideoGenerationModId } from '@mods/video-generation/identity'
import { WebAgentBridgeModId } from '@mods/web-agent-bridge/identity'
import { WebSearchModId } from '@mods/web-search/identity'

import type { MessageKey, TranslateParams } from '@/i18n'

type Translate = (key: MessageKey, params?: TranslateParams) => string
type DesktopOfficialModId = (typeof DesktopOfficialModIds)[number]

interface OfficialModPresentationKeys {
  readonly title: MessageKey
  readonly description: MessageKey
}

const OfficialModPresentationKeysById = Object.freeze({
  [SystemModId]: {
    title: 'modsPage.officialMods.system.title',
    description: 'modsPage.officialMods.system.description',
  },
  [ProjectModId]: {
    title: 'modsPage.officialMods.project.title',
    description: 'modsPage.officialMods.project.description',
  },
  [BrowserModId]: {
    title: 'modsPage.officialMods.browser.title',
    description: 'modsPage.officialMods.browser.description',
  },
  [CliConnectorsModId]: {
    title: 'modsPage.officialMods.cliConnectors.title',
    description: 'modsPage.officialMods.cliConnectors.description',
  },
  [FlaggedTasksModId]: {
    title: 'modsPage.officialMods.flaggedTasks.title',
    description: 'modsPage.officialMods.flaggedTasks.description',
  },
  [FeedbackModId]: {
    title: 'modsPage.officialMods.feedback.title',
    description: 'modsPage.officialMods.feedback.description',
  },
  [MemoryModId]: {
    title: 'modsPage.officialMods.memory.title',
    description: 'modsPage.officialMods.memory.description',
  },
  [OfficeModId]: {
    title: 'modsPage.officialMods.office.title',
    description: 'modsPage.officialMods.office.description',
  },
  [ComputerUseModId]: {
    title: 'modsPage.officialMods.computerUse.title',
    description: 'modsPage.officialMods.computerUse.description',
  },
  [WebSearchModId]: {
    title: 'modsPage.officialMods.webSearch.title',
    description: 'modsPage.officialMods.webSearch.description',
  },
  [ImageGenerationModId]: {
    title: 'modsPage.officialMods.imageGeneration.title',
    description: 'modsPage.officialMods.imageGeneration.description',
  },
  [VideoGenerationModId]: {
    title: 'modsPage.officialMods.videoGeneration.title',
    description: 'modsPage.officialMods.videoGeneration.description',
  },
  [AgentEnginesModId]: {
    title: 'modsPage.officialMods.agentEngines.title',
    description: 'modsPage.officialMods.agentEngines.description',
  },
  [WebAgentBridgeModId]: {
    title: 'modsPage.officialMods.webAgentBridge.title',
    description: 'modsPage.officialMods.webAgentBridge.description',
  },
  [ScheduledTasksModId]: {
    title: 'modsPage.officialMods.scheduledTasks.title',
    description: 'modsPage.officialMods.scheduledTasks.description',
  },
} as const satisfies Record<DesktopOfficialModId, OfficialModPresentationKeys>)

const DesktopOfficialModIdSet: ReadonlySet<string> = new Set(DesktopOfficialModIds)

function isDesktopOfficialModId(id: string): id is DesktopOfficialModId {
  return DesktopOfficialModIdSet.has(id)
}

export interface ModPresentation {
  readonly title: string
  readonly description: string | undefined
}

/** 官方 Mod 走宿主语言包；外部 Mod 保留其 manifest 原文。 */
export function resolveModPresentation(
  input: {
    readonly id: string
    readonly displayName: string
    readonly description: string
  },
  t: Translate
): ModPresentation {
  if (!isDesktopOfficialModId(input.id))
    return {
      title: input.displayName || input.id,
      description: input.description || undefined,
    }

  const keys = OfficialModPresentationKeysById[input.id]
  return {
    title: t(keys.title),
    description: t(keys.description),
  }
}
