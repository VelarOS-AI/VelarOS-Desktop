import { join, normalize, sep } from 'node:path'

import {
  codeGraphBinaryResolver,
  type CodeGraphLaunchSpec,
} from '@mods/project/main/code/codegraph/CodeGraphBinaryResolver'
import { type ComputerHelperLaunchSpec, computerHelperResolver } from '@velaros-ai/computer/runtime'
import { isBlank, isPresent, optionalWhen } from '@velaros-ai/core'
import { markItDownBinaryResolver, type MarkItDownLaunchSpec } from '@velaros-ai/office/runtime'

import type { AppResourcePluginCapability } from '@velaros/ipc'
import {
  type AppResourcePluginCatalog,
  type AppResourcePluginCategory,
  type AppResourcePluginId,
  type AppResourcePluginInstallSource,
  type AppResourcePluginInstallState,
  type AppResourcePluginRecord,
  type AppResourcePluginRuntime,
  type AppResourcePluginSystemPermission,
} from '@velaros/ipc'

import { storagePathService } from '../storage/core/PathService'
import {
  whisperRuntimeResolver,
  type WhisperRuntimeSpec,
} from '../storage/speech/WhisperRuntimeResolver'

import { appResourceRuntime } from './AppResourceRuntime'
import {
  chatGptPluginResolver,
  type ChatGptPluginRuntimeSpec,
  claudeAgentPluginResolver,
  codexAgentPluginResolver,
  lanceDbPluginResolver,
  type ModulePluginRuntimeSpec,
} from '../storage/resources/HeavyResourcePluginResolvers'

interface AppResourceResolver<T> {
  resolve(): Nullable<T>
  /** 物理安装视图：真实 resolver 提供；测试注入的 mock 可以省略。 */
  resolveIgnoringDisabled?(): Nullable<T>
}

interface AppResourcePluginServiceDependencies {
  codeGraphResolver?: AppResourceResolver<CodeGraphLaunchSpec>
  markItDownResolver?: AppResourceResolver<MarkItDownLaunchSpec>
  computerUseResolver?: AppResourceResolver<ComputerHelperLaunchSpec>
  whisperResolver?: AppResourceResolver<WhisperRuntimeSpec>
  lanceDbResolver?: AppResourceResolver<ModulePluginRuntimeSpec>
  claudeAgentResolver?: AppResourceResolver<ModulePluginRuntimeSpec>
  codexAgentResolver?: AppResourceResolver<ModulePluginRuntimeSpec>
  chatGptResolver?: AppResourceResolver<ChatGptPluginRuntimeSpec>
  /** 用户停用集（来源：持久化配置）。 */
  disabledPlugins?: () => readonly AppResourcePluginId[]
  /** 安装进行中/失败状态（来源：AppResourcePluginInstaller）。 */
  installState?: (id: AppResourcePluginId) => Nullable<AppResourcePluginInstallState>
  /** 用户安装根，用于把 installSource 标成 user-data。 */
  userInstallRoot?: () => string
  now?: () => number
  /** 启停唯一持久化写路径：落盘启停位并返回最新停用集（由 ConfigService 提供）。 */
  persistPluginEnabled: (
    id: AppResourcePluginId,
    enabled: boolean
  ) => readonly AppResourcePluginId[]
  /** 启停后重新同步依赖该插件的内存运行时（fire-and-forget，失败落 installer failed 态）。 */
  synchronizePluginRuntime: (id: AppResourcePluginId) => Promise<void>
  /** 目录变化推送到全部窗口（renderer IPC 面与 headless hook 面共用）。 */
  broadcastCatalogChanged: (catalog: AppResourcePluginCatalog) => void
}

/** 每个插件的静态目录描述：能力矩阵 + 兜底语义 + 上游项目。 */
interface AppResourcePluginDescriptor {
  id: AppResourcePluginId
  category: AppResourcePluginCategory
  upstreamUrl: string
  publisher: string
  /** 安装并启用后点亮的增强能力。 */
  enhancedCapabilities: string[]
  /** 缺失/停用时顶上的兜底能力；没有则功能整体禁用。 */
  fallbackCapability?: string
  fallbackReason?: string
  missingReason: string
  /** 插件启用后才注册；设置页按 id 合并重复权限。 */
  systemPermissions?: readonly AppResourcePluginSystemPermission[]
}

// 闭集目录：键类型即 id 闭集，少一条编译红、多一条也编译红——`PluginDescriptors[id]` 因此
// 永远拿得到 descriptor，describePlugin 不必再对 undefined 设防。
const PluginDescriptors: Record<AppResourcePluginId, AppResourcePluginDescriptor> = {
  codegraph: {
    id: 'codegraph',
    category: 'development-code',
    upstreamUrl: 'https://github.com/colbymchenry/codegraph',
    publisher: 'CodeGraph',
    enhancedCapabilities: ['workbench-code-graph', 'project-codegraph-actions'],
    fallbackCapability: 'language-service-fallback',
    fallbackReason: 'built-in-language-services',
    missingReason: 'codegraph-resource-missing',
  },
  markitdown: {
    id: 'markitdown',
    category: 'document',
    upstreamUrl: 'https://github.com/microsoft/markitdown',
    publisher: 'Microsoft',
    enhancedCapabilities: ['convert-document-to-markdown'],
    missingReason: 'markitdown-resource-missing',
  },
  computeruse: {
    id: 'computeruse',
    category: 'desktop-control',
    upstreamUrl: 'https://github.com/asweigart/pyautogui',
    publisher: 'PyAutoGUI',
    enhancedCapabilities: ['desktop-control'],
    systemPermissions: ['screenRecording', 'accessibility'],
    // 无兜底：未安装 = 桌面控制整体不可用（由权限网关引导安装）。
    missingReason: 'computeruse-resource-missing',
  },
  whisper: {
    id: 'whisper',
    category: 'speech',
    upstreamUrl: 'https://github.com/ggml-org/whisper.cpp',
    publisher: 'whisper.cpp',
    enhancedCapabilities: ['local-speech-to-text'],
    systemPermissions: ['microphone'],
    fallbackCapability: 'chromium-web-speech',
    fallbackReason: 'chromium-web-speech',
    missingReason: 'whisper-resource-missing',
  },
  lancedb: {
    id: 'lancedb',
    category: 'memory',
    upstreamUrl: 'https://github.com/lancedb/lancedb',
    publisher: 'LanceDB',
    enhancedCapabilities: ['knowledge-vector-search'],
    fallbackCapability: 'knowledge-text-search',
    fallbackReason: 'sqlite-fts',
    missingReason: 'lancedb-resource-missing',
  },
  'claude-agent': {
    id: 'claude-agent',
    category: 'external-agent',
    upstreamUrl: 'https://github.com/anthropics/claude-agent-sdk-typescript',
    publisher: 'Anthropic',
    enhancedCapabilities: ['claude-agent-runtime'],
    missingReason: 'claude-agent-resource-missing',
  },
  'codex-agent': {
    id: 'codex-agent',
    category: 'external-agent',
    upstreamUrl: 'https://github.com/openai/codex',
    publisher: 'OpenAI',
    enhancedCapabilities: ['codex-agent-runtime'],
    missingReason: 'codex-agent-resource-missing',
  },
  chatgpt: {
    id: 'chatgpt',
    category: 'external-agent',
    upstreamUrl: 'https://chatgpt.com',
    publisher: 'OpenAI',
    enhancedCapabilities: ['chatgpt-web-session-bridge'],
    missingReason: 'chatgpt-resource-missing',
  },
}

/**
 * 应用托管资源插件目录服务。
 *
 * 把「物理安装状态（resolver）+ 用户启停（config）+ 安装进度（installer）」
 * 合成一份完整的受支持插件目录：未安装资源仍发布 missing 记录供市场展示/下载；
 * 已安装资源可随时停用。
 * Chromium Web Speech、前台 WebView 等内建能力独立存在，不伪装成缺失插件的 fallback 条目。
 */
class AppResourcePluginService {
  private readonly codeGraphResolver: AppResourceResolver<CodeGraphLaunchSpec>
  private readonly markItDownResolver: AppResourceResolver<MarkItDownLaunchSpec>
  private readonly computerUseResolver: AppResourceResolver<ComputerHelperLaunchSpec>
  private readonly whisperResolver: AppResourceResolver<WhisperRuntimeSpec>
  private readonly lanceDbResolver: AppResourceResolver<ModulePluginRuntimeSpec>
  private readonly claudeAgentResolver: AppResourceResolver<ModulePluginRuntimeSpec>
  private readonly codexAgentResolver: AppResourceResolver<ModulePluginRuntimeSpec>
  private readonly chatGptResolver: AppResourceResolver<ChatGptPluginRuntimeSpec>
  private readonly disabledPlugins: () => readonly AppResourcePluginId[]
  private readonly installState: (
    id: AppResourcePluginId
  ) => Nullable<AppResourcePluginInstallState>
  private readonly userInstallRoot: () => string
  private readonly now: () => number
  private readonly persistPluginEnabled: AppResourcePluginServiceDependencies['persistPluginEnabled']
  private readonly synchronizePluginRuntime: AppResourcePluginServiceDependencies['synchronizePluginRuntime']
  private readonly broadcastCatalogChanged: AppResourcePluginServiceDependencies['broadcastCatalogChanged']

  constructor(dependencies: AppResourcePluginServiceDependencies) {
    this.codeGraphResolver = dependencies.codeGraphResolver ?? codeGraphBinaryResolver
    this.markItDownResolver = dependencies.markItDownResolver ?? markItDownBinaryResolver
    this.computerUseResolver = dependencies.computerUseResolver ?? computerHelperResolver
    this.whisperResolver = dependencies.whisperResolver ?? whisperRuntimeResolver
    this.lanceDbResolver = dependencies.lanceDbResolver ?? lanceDbPluginResolver
    this.claudeAgentResolver = dependencies.claudeAgentResolver ?? claudeAgentPluginResolver
    this.codexAgentResolver = dependencies.codexAgentResolver ?? codexAgentPluginResolver
    this.chatGptResolver = dependencies.chatGptResolver ?? chatGptPluginResolver
    this.disabledPlugins = dependencies.disabledPlugins ?? (() => [])
    this.installState = dependencies.installState ?? (() => null)
    this.userInstallRoot =
      dependencies.userInstallRoot ?? (() => storagePathService.getVelarOSSharedResourcesDir())
    this.now = dependencies.now ?? Date.now
    this.persistPluginEnabled = dependencies.persistPluginEnabled
    this.synchronizePluginRuntime = dependencies.synchronizePluginRuntime
    this.broadcastCatalogChanged = dependencies.broadcastCatalogChanged
  }

  /**
   * 启停唯一领域入口：config 落盘 → runtime 停用集 → 插件运行时重同步（后台）→ 目录广播。
   * renderer IPC（System_SetAppResourcePluginEnabled）与 hook plugin_op 两面都必须走这里，
   * UI 与 headless 状态不分叉（取代先前两处逐行镜像的副作用链）。
   */
  public setEnabled(id: AppResourcePluginId, enabled: boolean): AppResourcePluginCatalog {
    const disabled = this.persistPluginEnabled(id, enabled)
    appResourceRuntime.setDisabledPlugins(disabled)
    void this.synchronizePluginRuntime(id)
    const catalog = this.listCatalog()
    this.broadcastCatalogChanged(catalog)
    return catalog
  }

  public listCatalog(): AppResourcePluginCatalog {
    const plugins = [
      this.describePlugin('codegraph', this.resolvePhysical(this.codeGraphResolver), toRuntime),
      this.describePlugin('markitdown', this.resolvePhysical(this.markItDownResolver), toRuntime),
      this.describePlugin(
        'computeruse',
        this.resolvePhysical(this.computerUseResolver),
        toComputerUseRuntime
      ),
      this.describePlugin('whisper', this.resolvePhysical(this.whisperResolver), toWhisperRuntime),
      this.describePlugin('lancedb', this.resolvePhysical(this.lanceDbResolver), toModuleRuntime),
      this.describePlugin(
        'claude-agent',
        this.resolvePhysical(this.claudeAgentResolver),
        toModuleRuntime
      ),
      this.describePlugin(
        'codex-agent',
        this.resolvePhysical(this.codexAgentResolver),
        toModuleRuntime
      ),
      this.describePlugin('chatgpt', this.resolvePhysical(this.chatGptResolver), toChatGptRuntime),
    ]
    return {
      generatedAt: this.now(),
      // 市场展示受支持插件全集；物理安装状态只决定下载/启停操作。
      plugins,
    }
  }

  private resolvePhysical<T>(resolver: AppResourceResolver<T>): Nullable<T> {
    return resolver.resolveIgnoringDisabled
      ? resolver.resolveIgnoringDisabled()
      : resolver.resolve()
  }

  private describePlugin<T extends { packageRoot: string }>(
    id: AppResourcePluginId,
    spec: Nullable<T>,
    runtimeOf: (spec: T) => AppResourcePluginRuntime
  ): AppResourcePluginRecord {
    const descriptor = PluginDescriptors[id]
    const installed = isPresent(spec)
    const enabled = installed && !this.disabledPlugins().includes(id)
    const fallbackAvailable = isPresent(descriptor.fallbackCapability)

    const record: AppResourcePluginRecord = {
      id,
      category: descriptor.category,
      status: installed
        ? enabled
          ? 'available'
          : 'disabled'
        : fallbackAvailable
          ? 'fallback'
          : 'missing',
      installed,
      enabled,
      installSource: installed ? this.detectInstallSource(spec.packageRoot) : 'not-installed',
      canInstall: !installed,
      fallbackAvailable,
      publisher: descriptor.publisher,
      upstreamUrl: optionalWhen(!isBlank(descriptor.upstreamUrl), descriptor.upstreamUrl),
      capabilities: this.describeCapabilities(descriptor, { installed, enabled }),
      systemPermissions: enabled ? [...(descriptor.systemPermissions ?? [])] : [],
    }

    if (fallbackAvailable && descriptor.fallbackReason)
      record.fallbackReason = descriptor.fallbackReason
    if (!installed) record.missingReason = descriptor.missingReason
    if (installed) record.runtime = runtimeOf(spec)

    const install = this.installState(id)
    if (install) record.install = install

    return record
  }

  private describeCapabilities(
    descriptor: AppResourcePluginDescriptor,
    state: { installed: boolean; enabled: boolean }
  ): AppResourcePluginCapability[] {
    const enhanced = descriptor.enhancedCapabilities.map(
      (capabilityId): AppResourcePluginCapability => {
        if (state.enabled) return { id: capabilityId, status: 'available' }

        return {
          id: capabilityId,
          status: 'disabled',
          reason: state.installed ? 'disabled-by-user' : descriptor.missingReason,
        }
      }
    )

    if (!descriptor.fallbackCapability) return enhanced

    return [...enhanced, { id: descriptor.fallbackCapability, status: 'fallback' }]
  }

  private detectInstallSource(packageRoot: string): AppResourcePluginInstallSource {
    const normalized = normalize(packageRoot)
    const userInstallRoot = this.userInstallRoot().trim()
    if (userInstallRoot && normalized.startsWith(normalize(userInstallRoot))) return 'user-data'

    const resourceMarkers = [
      join('build', 'electron', 'resources'),
      `${sep}Resources${sep}`,
      `${sep}resources${sep}`,
      `${sep}app.asar.unpacked${sep}`,
    ]
    if (resourceMarkers.some((marker) => normalized.includes(marker))) return 'app-resource'

    return 'node-package'
  }
}

function toRuntime(spec: {
  packageRoot: string
  command?: string
  version?: string
}): AppResourcePluginRuntime {
  return {
    packageRoot: spec.packageRoot,
    command: spec.command,
    version: spec.version,
  }
}

function toComputerUseRuntime(spec: ComputerHelperLaunchSpec): AppResourcePluginRuntime {
  return {
    packageRoot: spec.packageRoot,
    command: spec.pythonCommand,
    version: spec.version,
  }
}

function toWhisperRuntime(spec: WhisperRuntimeSpec): AppResourcePluginRuntime {
  return {
    packageRoot: spec.packageRoot,
    command: spec.command,
    version: spec.version,
  }
}

function toModuleRuntime(spec: ModulePluginRuntimeSpec): AppResourcePluginRuntime {
  return {
    packageRoot: spec.packageRoot,
    ...(spec.command ? { command: spec.command } : {}),
    moduleEntry: spec.moduleEntry,
    version: spec.version,
  }
}

function toChatGptRuntime(spec: ChatGptPluginRuntimeSpec): AppResourcePluginRuntime {
  return {
    packageRoot: spec.packageRoot,
    moduleEntry: spec.extensionRoot,
    version: spec.version,
  }
}

export { AppResourcePluginService, type AppResourcePluginServiceDependencies }
