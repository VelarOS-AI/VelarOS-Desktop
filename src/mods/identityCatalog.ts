import { AgentEnginesModId } from './agent-engines/identity'
import { BrowserModId } from './browser/identity'
import { CliConnectorsModId } from './cli-connectors/identity'
import { ComputerUseModId } from './computer-use/identity'
import { DevelopmentModId } from './development/identity'
import { FeedbackModId } from './feedback/identity'
import { FlaggedTasksModId } from './flagged-tasks/identity'
import { ImageGenerationModId } from './image-generation/identity'
import { MemoryModId } from './memory/identity'
import { OfficeModId } from './office/identity'
import { ProjectModId } from './project/identity'
import { ScheduledTasksModId } from './scheduled-tasks/identity'
import { SystemModId } from './system/identity'
import { VideoGenerationModId } from './video-generation/identity'
import { WebAgentBridgeModId } from './web-agent-bridge/identity'
import { WebSearchModId } from './web-search/identity'

/**
 * renderer/main 都可读取的纯身份目录。
 *
 * 这里不得导入 manifest、bindings 或 main/renderer contribution；它存在就是为了让环境同构校验
 * 不把另一进程的运行时代码拖进当前构建。
 */
export const DesktopOfficialModIds = Object.freeze([
  SystemModId,
  ProjectModId,
  BrowserModId,
  CliConnectorsModId,
  DevelopmentModId,
  FlaggedTasksModId,
  FeedbackModId,
  MemoryModId,
  OfficeModId,
  ComputerUseModId,
  WebSearchModId,
  ImageGenerationModId,
  VideoGenerationModId,
  AgentEnginesModId,
  WebAgentBridgeModId,
  ScheduledTasksModId,
] as const)
