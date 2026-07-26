import { createHash } from 'node:crypto'
import { basename, resolve } from 'node:path'

import type { WebConversationWorkspaceSpace } from '@velaros/ipc'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import type { WorkspaceRootService } from '../workspace/domain'

export interface ProviderWorkspaceTarget {
  /** 只在 Main 内使用；发送给扩展前会再次做设备作用域哈希。 */
  key: string
  space: WebConversationWorkspaceSpace
  label: string
  description: Nullable<string>
  rootPath: Nullable<string>
  browserSiteUrl: Nullable<string>
}

export function createProviderProjectWorkspaceTarget(rootPath: string): ProviderWorkspaceTarget {
  const normalizedRootPath = resolve(rootPath)
  return {
    key: `project:${createHash('sha256').update(normalizedRootPath).digest('base64url')}`,
    space: WorkspaceSpaceKind.Project,
    label: basename(normalizedRootPath) || 'Project',
    description: null,
    rootPath: normalizedRootPath,
    browserSiteUrl: null,
  }
}

function normalizeBrowserTarget(
  url: string
): Nullable<{ key: string; label: string; url: string }> {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    const normalized = parsed.toString()
    return {
      key: `browser:${parsed.origin}`,
      label: parsed.hostname || parsed.origin,
      url: normalized,
    }
  } catch {
    // arch-guard:silent-catch-ok URL 无效即目标不可用，null 是归一化结果
    return null
  }
}

/**
 * 只列出当前 Desktop Kernel 已知的工作区，不读取聊天内容，也不把本地路径发给网页。
 * 相同项目根或站点会去重；System 始终存在。
 */
export function resolveProviderWorkspaceTargets(
  workspaceRootService: WorkspaceRootService
): ProviderWorkspaceTarget[] {
  const targets: ProviderWorkspaceTarget[] = [
    {
      key: 'system',
      space: WorkspaceSpaceKind.System,
      label: 'System',
      description: null,
      rootPath: null,
      browserSiteUrl: null,
    },
  ]
  const knownKeys = new Set(targets.map((target) => target.key))

  for (const sessionId of workspaceRootService.listSessionIds()) {
    if (sessionId.startsWith('web-kernel:') || sessionId.startsWith('web-subagent:')) continue

    const rootPath = workspaceRootService.getKnownActiveProjectRootPath(sessionId)
    if (rootPath) {
      const target = createProviderProjectWorkspaceTarget(rootPath)
      if (!knownKeys.has(target.key)) {
        knownKeys.add(target.key)
        targets.push(target)
      }
    }

    const browserContext = workspaceRootService.getBrowserSiteContext(sessionId)
    const browserTarget = browserContext ? normalizeBrowserTarget(browserContext.url) : null
    if (browserTarget && !knownKeys.has(browserTarget.key)) {
      knownKeys.add(browserTarget.key)
      targets.push({
        key: browserTarget.key,
        space: WorkspaceSpaceKind.Browser,
        label: browserTarget.label,
        description: null,
        rootPath: null,
        browserSiteUrl: browserTarget.url,
      })
    }
  }

  return targets
}

export async function bindProviderWorkspaceTarget(
  workspaceRootService: WorkspaceRootService,
  sessionId: string,
  target: ProviderWorkspaceTarget
): Promise<void> {
  // provider-owned session 没有需要保留的 Desktop 对话状态；重绑前清掉旧授权根和站点。
  await workspaceRootService
    .deleteSession(sessionId)
    .catch(() => undefined /* arch-guard:silent-catch-ok 重绑前清旧授权根是尽力而为，缺失时忽略 */)
  // 空间可组装（宪章 §2）：按目标空间的绑定语义（root|site）落地，读 descriptor.binding，
  // 不再按枚举硬分派。逐字节等价于按 space 判等。
  const targetBinding = getSpaceDescriptor(target.space).binding
  if (targetBinding === 'root' && target.rootPath) {
    workspaceRootService.addRoot(sessionId, target.rootPath, { activate: true })
    return
  }
  if (targetBinding === 'site' && target.browserSiteUrl) {
    workspaceRootService.enterBrowserSiteContext(sessionId, target.browserSiteUrl)
    return
  }
  workspaceRootService.setSystemWorkspaceActive(sessionId)
}
