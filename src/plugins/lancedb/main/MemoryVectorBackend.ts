import type { ConfigStoreApi } from '@main/platform/application/state/ConfigStore'
import {
  createMemoryEmbeddingRequestFactory,
  resolveMemoryEmbeddingRuntime,
} from '@mods/memory/main/embedding'
import type { HttpClientApi } from '../../../main/platform/infrastructure/network/HttpClient'
import { storagePathService } from '../../../main/platform/bootstrap/assembly/SharedResources'
import { lanceDbPluginResolver } from '@main/platform/bootstrap/assembly/SharedResources'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { MemoryDerivedIndexBackend } from '@velaros-ai/memory/backend'
import { createNodeMemoryFilesIo, type MemoryFilesIo } from '@velaros-ai/memory/files'
import { EmbeddingApi, type KnowledgeEmbeddingRuntime } from '@velaros-ai/memory/knowledge'
import {
  createFileVectorIndexStore,
  createMemoryVectorBackend,
  type MemoryEmbedder,
  MemoryVectorBackendId,
} from '@velaros-ai/memory/vector'
import type { ModelAdapterRegistryApi, ModelProviderCollectionApi } from '@velaros-ai/model'

/**
 * LanceDB 插件注入的记忆语义索引装配。
 *
 * 包侧对 provider 一无所知（`MemoryEmbedder` 是纯注入端口：不认识任何 provider、不读一个 key、
 * 不发一次请求）。宿主在这里把它接到已有的 BYOK 嵌入面上：provider/model/凭据走
 * `resolveMemoryEmbeddingRuntime`（全应用一份），请求构造与响应归一走 `EmbeddingApi`
 * （与知识库同一条）——**不为记忆再写一份 embedding 客户端**。
 *
 * **未配置 = 后端缺席**：拿不到可用的 provider/model 时返回 `null`，派生层于是为空，
 * 叠加编排退化成纯权威层（逐字等价）。不造一个「装了但每次调用都抛」的空壳后端——那会把
 * 「没配好钥匙」表现成「记忆坏了」。
 */

const log = Log.tag('LanceDbMemoryVector')

/** 学到的维度落在索引目录里：它是派生物的一部分，跟着索引一起删。 */
const EmbedderStampFileName = 'embedder.json'

interface DesktopMemoryVectorBackendDeps {
  configStore: ConfigStoreApi
  providerCollection: ModelProviderCollectionApi
  modelAdapterRegistry: ModelAdapterRegistryApi
  httpClient: HttpClientApi
  isManagedModelAvailable?: () => boolean
}

export function createLanceDbMemoryVectorBackend(
  deps: DesktopMemoryVectorBackendDeps
): Nullable<MemoryDerivedIndexBackend> {
  if (!lanceDbPluginResolver.resolve()) return null
  const io = createNodeMemoryFilesIo()
  const directory = storagePathService.getMemoryDerivedIndexDir(MemoryVectorBackendId)
  const embedder = createDesktopMemoryEmbedder(deps, io, directory)
  if (!embedder) return null

  return createMemoryVectorBackend({
    embedder,
    store: createFileVectorIndexStore({ io, directory }),
  })
}

function createDesktopMemoryEmbedder(
  deps: DesktopMemoryVectorBackendDeps,
  io: MemoryFilesIo,
  directory: string
): Nullable<MemoryEmbedder> {
  // 先只确定向量空间身份；实际调用前会重新读取账号授权。这样登录态可以动态变化，
  // 未授权时不会发请求，派生索引按 best-effort 自动退回权威记忆层。
  const runtime = resolveMemoryEmbeddingRuntime(deps.configStore, deps.providerCollection, {
    isManagedModelAvailable: () => true,
  })
  if (!runtime.configured || runtime.model.trim().length === 0) return null

  const selection = `${runtime.provider}:${runtime.model}`
  const stampPath = io.join(directory, EmbedderStampFileName)
  const dimensions = readStampedDimensions(io, stampPath, selection)
  const embeddingApi = new EmbeddingApi(
    createMemoryEmbeddingRequestFactory(deps.modelAdapterRegistry)
  )

  return {
    // 版本戳必须能区分**每一个不可混算的向量空间**：换 provider、换模型、换维度都要作废索引，
    // 因此三段都在 identity 里（`MemoryDerivedIndexVersion.embedding`）。
    identity: `${selection}:${dimensions}`,
    dimensions,
    async embed(texts) {
      if (texts.length === 0) return []
      // 每次都重读配置：用户换了 provider 不必重启（与知识库同一条惯例）。
      const current = readEmbeddingRuntime(deps)
      if (!current) {
        throw new AppError(
          'VALIDATION',
          '嵌入未配置：记忆向量索引需要一个可用的向量 provider/model。'
        )
      }
      const request = embeddingApi.buildEmbeddingRequest(
        {
          provider: current.provider,
          apiKey: current.apiKey,
          baseURL: current.baseURL,
          model: current.model,
        },
        [...texts]
      )
      const payload = request.execute
        ? await request.execute()
        : await deps.httpClient.postJson<unknown>(request.url, {
            errorContext: 'Memory vector embedding',
            headers: request.headers,
            body: request.body,
          })
      const vectors = embeddingApi
        .parseEmbeddingResponse(payload)
        .data.map((item) => item.embedding)
      rememberDimensions(io, stampPath, selection, vectors[0]?.length ?? 0, dimensions)
      return vectors
    },
  }
}

function readEmbeddingRuntime(
  deps: DesktopMemoryVectorBackendDeps
): Nullable<KnowledgeEmbeddingRuntime> {
  const runtime = resolveMemoryEmbeddingRuntime(deps.configStore, deps.providerCollection, {
    isManagedModelAvailable: deps.isManagedModelAvailable,
  })
  if (!runtime.configured || runtime.model.trim().length === 0) {
    log.info('memory_vector_embedding_unconfigured', {
      provider: runtime.provider,
      model: runtime.model,
    })
    return null
  }
  return runtime
}

/**
 * 读回这份 provider/model 上一次**实测**的维度；没测过（或换了模型）返回 0。
 *
 * 为什么不查模型表：维度是 provider 的实现细节，写死一张表意味着每个新模型都要改代码，
 * 而猜错的代价是一个**看起来在工作**的索引。首轮以 0 建戳、第一次嵌入后学到真值，
 * 下次启动 identity 变化 → `isStale()` 为真 → 重建一次。自愈一轮，换来零硬编码。
 */
function readStampedDimensions(io: MemoryFilesIo, stampPath: string, selection: string): number {
  const raw = io.readTextFile(stampPath)
  if (!raw) return 0
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return 0
    const stamp = parsed as { selection?: unknown; dimensions?: unknown }
    if (stamp.selection !== selection) return 0
    return typeof stamp.dimensions === 'number' && stamp.dimensions > 0 ? stamp.dimensions : 0
  } catch {
    // arch-guard:silent-catch-ok 戳是纯派生物：读不动就当没测过，下一次嵌入会重新写。
    return 0
  }
}

function rememberDimensions(
  io: MemoryFilesIo,
  stampPath: string,
  selection: string,
  observed: number,
  stamped: number
): void {
  if (observed <= 0 || observed === stamped) return
  io.writeTextFile(stampPath, JSON.stringify({ selection, dimensions: observed }))
  log.info('memory_vector_dimensions_learned', { selection, dimensions: observed })
}
