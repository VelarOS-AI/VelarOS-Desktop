import { createModelRuntimeComposition } from '@velaros-ai/model/node'

import { ConfigService } from '../main/config/Service'
import { ConfigStore } from '../main/config/Store'
import { readVelarOSDeploymentConfiguration } from '../main/EnvSchema'
import { ModelService } from '../main/model/Service'
import { ChatFolderRegistryStore } from '../main/storage/chat/FolderRegistryStore'
import { ChatStateStore } from '../main/storage/chat/StateStore'

import {
  composeSidecarChatExecution,
  type SidecarChatExecutionDomain,
} from './SidecarChatExecution'
import { composeSidecarProjectRead, type SidecarProjectReadDomain } from './SidecarProjectRead'

/**
 * sidecar-host 的组合根（分域点亮，见 0002 规格 §4）。
 *
 * 已点亮的域：
 *  - **storage/config**（P1-W2）：`ConfigStore` + `ConfigService`，读写同一份 `settings.json`；
 *  - **chat 只读**（P1-W2）：`ChatStateStore` + `ChatFolderRegistryStore`，读会话目录与 folders.json；
 *  - **chat 执行**（P2a-1，0003 裁决 1）：见 {@link composeSidecarChatExecution}；
 *  - **model provider 配置**（P2a-1）：`ModelService`，本地 API-key 形态的目录与校验面；
 *  - **project 只读**（P3a-1，0005 裁决 1）：见 {@link composeSidecarProjectRead}。
 *
 * 用的是 Electron 组合根用的**同一批类**，不是同形的第二实现——两套实现意味着两条会在
 * 下一次会话格式变更时分头漂移的读路径。`assembleChatStores` / `assembleConfigFoundation`
 * 这两个既有装配函数没有复用，是因为它们各自捎带了本波次不该点亮的东西
 * （检索服务与治理注册处；`BrowserWindow` / `Notification` 的系统通知服务），
 * 把它们拆开会改到正在发版的 Electron 路径——那是判决线另一侧的事。
 *
 * kernel mods、account 云、browser、记忆一概不在这里出现：它们要的 Electron 替身
 * 超出 §2 的 W2 集合，点亮它们的正确时机是补齐替身的那一波。
 */

interface SidecarDomains {
  readonly configService: ConfigService
  readonly chatStateStore: ChatStateStore
  readonly folderRegistryStore: ChatFolderRegistryStore
  readonly chatExecution: SidecarChatExecutionDomain
  readonly modelService: ModelService
  readonly projectRead: SidecarProjectReadDomain
}

/**
 * 装配本波次点亮的域。
 *
 * 必须在数据根锁与代际门之后调用：`ConfigStore` 的构造即读盘，读路径还会做归一化写回。
 *
 * 次序有一条硬约束：模型运行时 → 配置 → chat 执行 / project 只读。`ConfigStore` 的构造要
 * provider 目录才能归一化 provider 相关配置；chat 执行域要已归一化的 `ConfigService` 才能
 * 解析本轮模型，project 只读域要它才能读浏览器搜索引擎。
 */
function composeSidecarDomains(): SidecarDomains {
  const modelRuntime = createModelRuntimeComposition()
  const { providerCollection } = modelRuntime
  const configStore = new ConfigStore(providerCollection)
  const configService = new ConfigService(configStore, providerCollection)

  return {
    chatExecution: composeSidecarChatExecution({ configService, modelRuntime }),
    chatStateStore: new ChatStateStore(),
    configService,
    folderRegistryStore: new ChatFolderRegistryStore(),
    // 部署快照全部有内置默认值（`VELAROS_WEBSITE_URL` 缺席即用内置站点），因此 sidecar
    // 不必新增一条环境变量契约；`ModelService` 只拿它拼「去哪里申请密钥」这类跳转 URL。
    modelService: new ModelService({
      providerCollection,
      providerScriptRegistry: modelRuntime.providerScriptRegistry,
      websiteOrigin: readVelarOSDeploymentConfiguration().websiteOrigin,
    }),
    projectRead: composeSidecarProjectRead({ configService }),
  }
}

export { composeSidecarDomains }
export type { SidecarDomains }
