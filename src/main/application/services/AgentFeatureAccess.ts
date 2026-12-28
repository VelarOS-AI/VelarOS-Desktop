import type { DesktopFeature } from '@velaros/ipc'
import type { AppLocale } from '@velaros/ipc/protocol'
import { resolveFeatureText } from '@velaros/ipc/feature-contract'
import { Log, resourceScorer, waitWithSignal } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { withLocalTools } from '../../infrastructure/storage/LocalTools'
import type { FeatureRelease } from './FeatureDistributions'
import type { FeatureService } from './FeatureService'

function availability(feature: DesktopFeature) {
  if (!feature.installed) return 'available'
  return feature.enabled === false ? 'disabled' : 'enabled'
}

function singleLine(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim()
}

const prompts = {
  'zh-CN': {
    enable: (name: string) => `允许启用 ${name}？`,
    local: (name: string) => `允许从本地安装并启用 ${name}？`,
    download: (name: string) => `允许下载、安装并启用 ${name}？`,
    media: '本地整合包',
    bytes: '字节',
    permissions: '声明的系统权限',
    'screen-recording': '屏幕录制',
    accessibility: '辅助功能',
    reason: 'Agent 给出的用途',
    scope: '此更改对本机 VelarOS 生效。',
  },
  'en-US': {
    enable: (name: string) => `Enable ${name}?`,
    local: (name: string) => `Install from the local bundle and enable ${name}?`,
    download: (name: string) => `Download, install, and enable ${name}?`,
    media: 'Local bundle',
    bytes: 'bytes',
    permissions: 'Declared system permissions',
    'screen-recording': 'Screen recording',
    accessibility: 'Accessibility',
    reason: 'Reason from the agent',
    scope: 'This change applies to VelarOS on this device.',
  },
} as const

function approvalMessage(
  feature: DesktopFeature,
  release: LooseOptional<FeatureRelease>,
  reason: string,
  locale: AppLocale
): string {
  const copy = prompts[locale]
  const name = singleLine(resolveFeatureText(feature, locale).name).slice(0, 200)
  const version = release?.version ?? feature.version
  const action = !release ? 'enable' : release.baseUrl === undefined ? 'local' : 'download'
  const lines = [copy[action](name), `${feature.id} · ${version}`]
  if (release) {
    const source = release.baseUrl === undefined ? copy.media : new URL(release.baseUrl).host
    const size = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(
      release.target.size / (1024 * 1024)
    )
    lines.push(`${source} · ${size} MiB (${release.target.size} ${copy.bytes})`)
  }
  if (feature.permissions?.length) {
    const labels = feature.permissions.map((permission) =>
      permission === 'screen-recording' || permission === 'accessibility'
        ? copy[permission]
        : singleLine(permission)
    )
    lines.push(`${copy.permissions} · ${new Intl.ListFormat(locale).format(labels)}`)
  }
  lines.push(`${copy.reason} · ${reason}`, copy.scope)
  return lines.join('\n')
}

/** 单次对话执行的审批入口。搜索只读目录，用户决定只适用于弹窗所列的能力和版本。 */
export class AgentFeatureAccess {
  private readonly pending = new Set<string>()
  private readonly declined = new Set<string>()
  private catalogCheck?: { at: number; status: 'current' | 'cached' }

  public constructor(
    private readonly features: Pick<
      FeatureService,
      'catalog' | 'distributions' | 'applyAgentApproval'
    >,
    private readonly locale: AppLocale,
    private readonly confirm: (message: string, signal: AbortSignal) => Promise<boolean>
  ) {}

  public async search(
    query: string,
    limit: number,
    signal: AbortSignal,
    sessionStatus?: (feature: DesktopFeature) => 'ready' | 'enabled' | 'next-run'
  ) {
    if (query.length > 512 || !Number.isInteger(limit) || limit < 1 || limit > 20)
      throw new AppError('VALIDATION', 'Invalid Feature catalog search')
    signal.throwIfAborted()
    let check = this.catalogCheck
    if (!check || Date.now() - check.at > 60_000) {
      try {
        await waitWithSignal(this.features.distributions.refresh(signal), signal)
        check = { at: Date.now(), status: 'current' }
      } catch (error) {
        signal.throwIfAborted()
        check = { at: Date.now(), status: 'cached' }
        Log.tag('AgentFeatureAccess').debug('使用已知的 Feature 目录', { error })
      }
      this.catalogCheck = check
    }
    const features = await withLocalTools(await this.features.catalog())
    signal.throwIfAborted()
    const score = resourceScorer(query)
    const items = features
      .map((feature) => {
        const text = resolveFeatureText(feature, this.locale)
        const status = availability(feature)
        const terms = [feature, ...Object.values(feature.translations ?? {})]
          .map((entry) => `${entry.name} ${entry.description}`)
          .join(' ')
        return {
          score: query.trim() ? score(feature.id, `${terms} ${feature.grants.join(' ')}`) : 1,
          item: {
            id: feature.id,
            category: feature.category,
            ...text,
            version: feature.version,
            ...(feature.localTool && {
              commandDetected: feature.localTool.available,
              upstream: feature.localTool.url,
            }),
            status: status === 'enabled' && sessionStatus ? sessionStatus(feature) : status,
          },
        }
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id))
    return { catalog: check.status, items: items.slice(0, limit).map((entry) => entry.item) }
  }

  public async request(
    id: string,
    reason: string,
    signal: AbortSignal,
    recordEffect: (effect: 'none' | 'unknown' | 'committed') => void
  ) {
    const purpose = singleLine(reason)
    if (!id || id.length > 214 || !purpose || reason.length > 500)
      throw new AppError('VALIDATION', 'Provide a catalog Feature ID and the reason for this task')
    signal.throwIfAborted()
    if (this.pending.has(id))
      throw new AppError('CONFLICT', 'A request for this Feature is pending')
    this.pending.add(id)
    try {
      const feature = (await this.features.catalog()).find((entry) => entry.id === id)
      signal.throwIfAborted()
      if (!feature) throw new AppError('NOT_FOUND', 'Feature was not found in the Feature catalog')
      if (availability(feature) === 'enabled')
        return { id, status: 'enabled' as const, generation: feature.generation }
      if (this.declined.has(id)) return { id, status: 'declined' as const }
      if (!feature.installed && !feature.distributionId)
        throw new AppError('UNAVAILABLE', 'No catalog release is available for this Feature')
      const release =
        !feature.installed && feature.distributionId
          ? await this.features.distributions.resolveRelease(
              feature.distributionId,
              undefined,
              false,
              signal
            )
          : undefined
      signal.throwIfAborted()
      const allowed = await this.confirm(
        approvalMessage(feature, release, purpose, this.locale),
        signal
      )
      signal.throwIfAborted()
      if (!allowed) {
        this.declined.add(id)
        recordEffect('none')
        return { id, status: 'declined' as const }
      }
      recordEffect('unknown')
      const ready = await this.features.applyAgentApproval(feature, release, signal)
      recordEffect('committed')
      return { id, status: 'enabled' as const, generation: ready.generation }
    } finally {
      this.pending.delete(id)
    }
  }
}
