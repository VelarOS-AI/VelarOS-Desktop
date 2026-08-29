import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { isNumber, isPlainObject } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { createModelRuntimeComposition } from '@velaros-ai/model/node'

import { LatestConfigSchemaVersion } from '../main/config/migrations'
import { ConfigService } from '../main/config/Service'
import { ConfigStore } from '../main/config/Store'
import { readVelarOSDeploymentConfiguration } from '../main/EnvSchema'
import { ModelService } from '../main/model/Service'
import { ChatFolderRegistryStore } from '../main/storage/chat/FolderRegistryStore'
import { ChatStateStore } from '../main/storage/chat/StateStore'
import { storagePathService } from '../main/storage/core/PathService'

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

/** `settings.json` 的迁移游标字段名（与 `PersistedConfigStoreSchema` 同名）。 */
const ConfigSchemaVersionField = 'configSchemaVersion'
/** 迁移 002 需要「磁盘上有没有树记忆」这条事实；它的游标是 2。 */
const MemoryProbeRequiredFromVersion = 2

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
  assertConfigMigrationsAreSatisfiable()

  const modelRuntime = createModelRuntimeComposition()
  const { providerCollection } = modelRuntime
  const configStore = new ConfigStore(providerCollection, {
    hasLegacyMemoryTreeData: probeLegacyMemoryTreeData,
  })
  const configService = new ConfigService(configStore, providerCollection)

  return {
    chatExecution: composeSidecarChatExecution({ configService, modelRuntime }),
    chatStateStore: new ChatStateStore(),
    configService,
    folderRegistryStore: new ChatFolderRegistryStore(),
    // 部署快照全部有内置默认值（`VELAROS_WEBSITE_URL` 缺席即用内置站点），因此 sidecar
    // 不必新增一条环境变量契约；`ModelService` 只拿它拼「去哪里申请密钥」这类跳转 URL。
    modelService: new ModelService({
      modelAdapterRegistry: modelRuntime.modelAdapterRegistry,
      providerCollection,
      providerScriptRegistry: modelRuntime.providerScriptRegistry,
      websiteOrigin: readVelarOSDeploymentConfiguration().websiteOrigin,
    }),
    projectRead: composeSidecarProjectRead({ configService }),
  }
}

/**
 * 「这台机器上有没有树后端记忆数据」——sidecar 能诚实回答的那一半。
 *
 * 权威探针 `hasLegacyMemoryTreeData` 住在记忆 Mod 里，靠 `better-sqlite3` 开库看两张表；
 * 那是一个按 Electron ABI 重编的原生模块，在纯 Node 24 上装不进来，而记忆域也不在本波次的
 * 点亮清单里。于是这里只保留探针**第一行**那个不需要开库的判定：
 *
 *  - 库文件根本不存在 = 干净新装，答 `false`。与权威探针逐字同解，零风险；
 *  - 库文件在 = 只有开库才知道答案，**抛具名错**。绝不猜 `false`：那正是配置迁移 002
 *    存在的理由（存量用户被默认值翻走，记忆整体隐身），也正是 §3.7「永不静默丢」拦的那一档。
 *
 * 抛出的那条路径由 {@link assertConfigMigrationsAreSatisfiable} 在装配前挡掉，因此它不会
 * 落进 `ConfigStore` 读路径的损坏兜底（备份 + 重置默认值）——那会把一次「我不知道」变成
 * 一次用户配置重置。
 */
function probeLegacyMemoryTreeData(): boolean {
  if (!storagePathService.hasDatabaseFile()) return false

  throw new AppError(
    'PLATFORM',
    'sidecar-host 未组合记忆域，无法判定数据根里是否已有树后端记忆；' +
      '配置迁移 002 需要这条事实。请先用 Electron 产品启动一次完成 settings.json 迁移。',
    undefined,
    { databasePath: storagePathService.getDatabasePath() }
  )
}

/**
 * 装配前的前置判定：这个数据根上待跑的配置迁移，sidecar 有没有能力跑完。
 *
 * 只有一种组合跑不完——迁移游标落后于 002 **且**数据库文件已经在（存量安装）。新数据根
 * （游标缺席、无库文件）照常跑完全部迁移并落盘，与 Electron 侧同解同字节。
 *
 * 跑不完就整体拒绝启动而不是让 `config:get` 单条通道报错：配置是本波次两个域里更底层的
 * 那个，一个读不出配置的 sidecar 没有可服务的状态，让壳经 `watchServices()` 的 `failed`
 * 态渲染错误页比让它半开着更诚实（§2 boot 失败一行）。
 */
function assertConfigMigrationsAreSatisfiable(): void {
  if (!storagePathService.hasDatabaseFile()) return

  const cursor = readPersistedConfigSchemaVersion()
  if (cursor >= MemoryProbeRequiredFromVersion) return

  throw new AppError(
    'PLATFORM',
    `数据根的 settings.json 迁移游标为 ${cursor}（登记表最高 ${LatestConfigSchemaVersion}），` +
      '补跑迁移 002 需要读记忆库，而 sidecar-host 未组合记忆域。' +
      '请先用 Electron 产品启动一次完成迁移，再让 sidecar 接管这个数据根。',
    undefined,
    { cursor, latest: LatestConfigSchemaVersion }
  )
}

/**
 * 直读磁盘上的迁移游标。
 *
 * 刻意不经 `ConfigStore`：判定「能不能安全地读配置」的动作本身不能触发那次读——那正是
 * 要防的写回与重置路径。文件缺席 / 不可解析 / 没有这一格都按游标 0 处理（保守方向：
 * 认为迁移还没跑）。
 */
function readPersistedConfigSchemaVersion(): number {
  const settingsPath = join(storagePathService.getConfigDir(), 'settings.json')
  if (!existsSync(settingsPath)) return 0

  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(settingsPath, 'utf8'))
  } catch (error) {
    // 读不出来就当游标 0：保守方向指向「拒绝接管」，而不是「假装迁移跑过了」。
    void error
    return 0
  }

  if (!isPlainObject(parsed)) return 0
  const cursor = parsed[ConfigSchemaVersionField]
  return isNumber(cursor) && Number.isInteger(cursor) ? cursor : 0
}

export { composeSidecarDomains }
export type { SidecarDomains }
