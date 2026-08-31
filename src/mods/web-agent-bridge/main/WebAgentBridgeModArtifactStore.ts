import {
  ChatGptPluginResolver,
  type ChatGptPluginRuntimeSpec,
  chatGptPluginResolver,
} from '@main/storage/resources/HeavyResourcePluginResolvers'

/**
 * 网页会话桥的轻量宿主适配器。
 *
 * 扩展产物归 ChatGPT 资源插件；这里仅保留原有端口名称，避免网页桥领域代码感知插件目录布局。
 */
export class WebAgentBridgeModArtifactStore {
  private readonly resolver: Pick<ChatGptPluginResolver, 'resolve'>

  public constructor(roots?: () => readonly string[]) {
    this.resolver = roots ? new ChatGptPluginResolver(roots(), true) : chatGptPluginResolver
  }

  public resolve(): Nullable<ChatGptPluginRuntimeSpec> {
    return this.resolver.resolve()
  }
}

export const webAgentBridgeModArtifactStore = new WebAgentBridgeModArtifactStore()
export type { ChatGptPluginRuntimeSpec as WebAgentBridgeModRuntimeSpec }
