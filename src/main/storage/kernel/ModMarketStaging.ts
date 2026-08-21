import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { parseFrontmatter, parseFrontmatterList } from '@velaros-ai/agent'
import { AgentModPackProvidesId, VelarosModManifestFileName } from '@velaros-ai/agent/protocol'
import { isEmpty, stringifyPretty, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import {
  type ModPackTextAssetAxis,
  ModPackTextAssetDirs,
  resolveModPackTextAssetPath,
} from './ModPackTextAssets'

/**
 * **市场产物 → mod pack 暂存目录**（唯一安装器的入口形态，蓝图 §8.4 收敛表）。
 *
 * 三个市场（技能 / 自定义 agent / 插件）收敛到一个安装器之后，「下载」这一跳仍归市场客户端，
 * 「落盘」这一跳归 `AgentModPackStore.installStagedPack`。中间缺的一块就是本模块：把市场那批
 * **裸 markdown 产物**合成成一份合法 pack（分节信封 + 按约定放正文），交给安装器走完
 * 签名门 → 版本化寻址 → 回滚窗口 → 两段式卸载的完整生命周期。
 *
 * 两条判决写在这里：
 * 1. **未签名产物走 `local-dev` 档，不冒充 `marketplace-signed`**。旧市场的裸 md 产物没有
 *    Ed25519 签名，硬给它盖 signed 会让签名门变成装饰。因此合成的信封声明 `local-dev`
 *    （免签名档的既有语义），市场卡与 mod 注册表页同时标「未签名来源」——门是真的，标注也是真的。
 * 2. **产物字节原样落盘**：正文按下载到的原文写入（含 frontmatter），不做任何改写。将来市场改发
 *    带签名的整包时，同一个安装器直接验签装载，不需要第二套通道。
 */

/** 合成 pack 的 manifest schema 版本（与上游 `AgentModManifestSchemaVersion` 同值）。 */
const StagedModManifestSchemaVersion = 1

/** 合成 pack 的 Kernel module API 版本（窄 module 节只需身份与寻址，取 v1）。 */
const StagedModModuleApiVersion = 1

/**
 * 合成 pack 恒声明的信任级。
 *
 * 裸 md 市场产物没有 Ed25519 签名，走免签名档（`local-dev` 的既有语义）而**不冒充签名级**；
 * 签名分发只能走「市场直接发一份完整 pack」那条通道（见文件头注释②），由安装器原样验签。
 */
const StagedModTrustLevel = 'local-dev'

const SemverVersionPattern = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/u

/**
 * 合成 pack 目录名的安全路径段（与 `AgentModPackStore.assertSafeSegment` 同一把尺）。
 *
 * 为什么这里必须自己再验一次：`modId` 会直接拼成暂存目录，而暂存的第一步是
 * **`rm(stagingDirectory, { recursive: true, force: true })`**。带 `../` 的 id 会让这条递归删除
 * 落在暂存根之外。当前唯一调用方把 `modId` 与 `entryKey` 从同一个市场 id 派生，所以
 * `entryKey` 的路径段校验**顺带**挡住了它——但那是调用方的巧合，不是本函数的契约。
 * 破坏性操作不能靠上游的巧合保底，所以在动盘之前显式挡一道。
 */
const SafeStagedModIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u

/**
 * 把市场 manifest 的版本号补齐成 `x.y.z`（上游 manifest schema 只认三段式）。
 *
 * 这是**形态层宽容**：`1` / `1.2` 是市场清单常见写法，补零即可；完全解析不出数字时回 `0.0.0`
 * （产物仍装得进，版本比较退化为「装了就是最新」）。语义层不宽容——版本仍是寻址与回滚的键。
 */
function normalizeStagedVersion(version: string): string {
  const match = SemverVersionPattern.exec(version.trim())
  if (!match) return '0.0.0'
  return `${Number(match[1])}.${Number(match[2] ?? 0)}.${Number(match[3] ?? 0)}`
}

interface ModMarketStagingInput {
  /** 暂存根目录（安装根下的点目录，绝对路径）。 */
  stagingRoot: string
  /** 合成 pack 的 mod id（市场客户端按领域加前缀命名，与用户面 id 分离）。 */
  modId: string
  version: string
  displayName: string
  description: string
  /** 落哪根贡献轴（技能 / 子 agent 类型）。 */
  axis: ModPackTextAssetAxis
  /** 轴条目主键 = 用户面 id（技能 id / 子 agent 类型 id），与 mod id 刻意分离。 */
  entryKey: string
  /** 下载到的产物原文（含 frontmatter），原样落盘。 */
  body: string
}

/** 按轴生成 `contributes` 那一节（技能用 `name`，子 agent 类型用 `label`）。 */
function buildContributes(input: ModMarketStagingInput): Record<string, unknown> {
  const description = input.description.trim()
  if (input.axis === 'skills') {
    const spaces = parseFrontmatterList(parseFrontmatter(input.body).data.spaces)
    if (isEmpty(spaces)) {
      throw new AppError('VALIDATION', `市场 Skill「${input.entryKey}」缺少必填的 spaces 声明`)
    }
    return {
      skills: [
        {
          id: input.entryKey,
          name: input.displayName,
          description: toOptional(description),
          spaces,
        },
      ],
    }
  }
  return {
    subAgentTypes: [
      {
        id: input.entryKey,
        label: input.displayName,
        description,
      },
    ],
  }
}

/**
 * 合成暂存 pack 并回其目录。
 *
 * 目录固定为 `<stagingRoot>/<modId>`：同一产物重复安装先清干净再写，暂存目录因此不会攒垃圾
 * （安装器 `installStagedPack` 复制走之后由调用方清理）。
 */
async function stageModMarketPack(input: ModMarketStagingInput): Promise<string> {
  if (!isAbsolute(input.stagingRoot)) {
    throw new AppError('VALIDATION', 'mod 市场暂存根必须是绝对路径')
  }
  const bodyRelativePath = resolveModPackTextAssetPath(input.axis, input.entryKey)
  if (!bodyRelativePath) {
    throw new AppError('VALIDATION', `市场产物 id「${input.entryKey}」不是合法路径段，拒绝落盘`)
  }
  // 见 SafeStagedModIdPattern：这一句必须早于下面的递归删除。
  if (!SafeStagedModIdPattern.test(input.modId) || input.modId.includes('..')) {
    throw new AppError('VALIDATION', `mod id「${input.modId}」不是合法路径段，拒绝落盘`)
  }

  const version = normalizeStagedVersion(input.version)
  const stagingDirectory = join(input.stagingRoot, input.modId)
  await rm(stagingDirectory, { recursive: true, force: true })
  await mkdir(join(stagingDirectory, ModPackTextAssetDirs[input.axis]), { recursive: true })

  const envelope = {
    module: {
      id: input.modId,
      version,
      apiVersion: StagedModModuleApiVersion,
      provides: [AgentModPackProvidesId],
    },
    agent: {
      id: input.modId,
      version,
      displayName: input.displayName,
      description: toOptional(input.description.trim()),
      manifestSchemaVersion: StagedModManifestSchemaVersion,
      // 市场产物不挑宿主版本：它是纯声明 + 正文，没有 API 面依赖。
      engines: { velaros: '*' },
      // 恒 local-dev：合成目录的产物摘要签发侧无法稳定复现，硬盖 signed 会让签名门变装饰。
      trust: StagedModTrustLevel,
      // 硬需求轴：宿主接不住这根轴时拒载而不是半装（残废激活会让用户以为装上了）。
      requiredAxes: [input.axis],
      contributes: buildContributes(input),
    },
  }

  await writeFile(
    join(stagingDirectory, VelarosModManifestFileName),
    `${stringifyPretty(envelope)}\n`,
    'utf8'
  )
  await writeFile(join(stagingDirectory, bodyRelativePath), input.body, 'utf8')
  return stagingDirectory
}

/** 清理一份暂存目录（安装成功或失败后都调；删不掉不致命，交调用方留痕）。 */
async function clearModMarketStaging(stagingDirectory: string): Promise<void> {
  await rm(stagingDirectory, { recursive: true, force: true })
}

/**
 * 读一份 `file:` 市场资源。
 *
 * 市场根支持 `file://`（`VELAROS_*_MARKET_BASE` 指向 `dist-skills` 那种本地产物目录）是**发布前
 * 自验**的通道；文件访问归 storage 层，市场客户端因此只拿这个口，不自己碰 `node:fs`。
 */
async function readModMarketLocalResource(url: URL): Promise<string> {
  return readFile(fileURLToPath(url), 'utf8')
}

export { clearModMarketStaging, readModMarketLocalResource, stageModMarketPack }
export type { ModMarketStagingInput }
