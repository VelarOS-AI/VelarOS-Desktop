import { AppError } from '@velaros-ai/core/error'

import { DesktopBuildTimeMainContributions } from '../composition/buildTimeMods/main'

import { AgentEnginesModMainContribution } from './agent-engines/main'
import { BrowserModMainContribution } from './browser/main'
import { CliConnectorsModMainContribution } from './cli-connectors/main'
import { ComputerUseModMainContribution } from './computer-use/main'
import { DevelopmentModMainContribution } from './development/main'
import { FeedbackModMainContribution } from './feedback/main'
import { FlaggedTasksModMainContribution } from './flagged-tasks/main'
import { ImageGenerationModMainContribution } from './image-generation/main'
import { MemoryModMainContribution } from './memory/main'
import { OfficeModMainContribution } from './office/main'
import { ProjectModMainContribution } from './project/main'
import { ScheduledTasksModMainContribution } from './scheduled-tasks/main'
import { SystemModMainContribution } from './system/main'
import { VideoGenerationModMainContribution } from './video-generation/main'
import { WebAgentBridgeModMainContribution } from './web-agent-bridge/main'
import { WebSearchModMainContribution } from './web-search/main'
import { DesktopBundledModCatalog } from './catalog'
import type { DesktopModMainContribution } from './mainRegistry'

/** 仅 main 进程可导入：把环境中立 catalog 身份映射到可执行官方贡献。 */
export const DesktopBundledModMainContributions: readonly DesktopModMainContribution[] =
  Object.freeze([
    SystemModMainContribution,
    ProjectModMainContribution,
    DevelopmentModMainContribution,
    FlaggedTasksModMainContribution,
    FeedbackModMainContribution,
    MemoryModMainContribution,
    OfficeModMainContribution,
    ComputerUseModMainContribution,
    CliConnectorsModMainContribution,
    WebSearchModMainContribution,
    ImageGenerationModMainContribution,
    VideoGenerationModMainContribution,
    AgentEnginesModMainContribution,
    WebAgentBridgeModMainContribution,
    BrowserModMainContribution,
    ScheduledTasksModMainContribution,
    ...DesktopBuildTimeMainContributions,
  ])

const MainContributionByModId = new Map(
  DesktopBundledModMainContributions.map((contribution) => [contribution.modId, contribution])
)

const catalogIds = DesktopBundledModCatalog.map(({ id }) => id)
if (
  catalogIds.length !== MainContributionByModId.size ||
  catalogIds.some((id) => !MainContributionByModId.has(id))
)
  throw new AppError(
    'VALIDATION',
    'Desktop 官方 Mod 的环境中立 catalog 与 main contribution catalog 不同构。'
  )

/** 按本次发行 selection 保序挑选；未交付的 Browser/Scheduled Tasks 不得借 main 轴回流。 */
export function selectDesktopBundledModMainContributions(
  bundledModIds: readonly string[]
): readonly DesktopModMainContribution[] {
  return bundledModIds.map((modId) => {
    const contribution = MainContributionByModId.get(modId)
    if (!contribution)
      throw new AppError('VALIDATION', `Desktop Mod ${modId} 缺少 main contribution。`)
    return contribution
  })
}
