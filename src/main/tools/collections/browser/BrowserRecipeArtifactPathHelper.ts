import { AppError } from '@shared/error'

function requireRecipePath(path: string): string {
  const normalized = path.trim().replace(/^\/+/, '')
  if (
    !normalized.startsWith('recipes/') ||
    !normalized.endsWith('.json') ||
    normalized.includes('..')
  ) {
    throw new AppError(
      'VALIDATION',
      'recipe runner 只能读取当前网站工区 recipes/ 目录下的 JSON 文件。'
    )
  }

  return normalized
}

function requirePageSnapshotPath(path: string): string {
  const normalized = path.trim().replace(/^\/+/, '')
  if (
    !normalized.startsWith('pages/') ||
    !normalized.endsWith('.json') ||
    normalized.includes('..')
  ) {
    throw new AppError('VALIDATION', '只能读取当前网站工区 pages/ 目录下的 JSON 页面快照。')
  }

  return normalized
}

function requireRunPath(path: string): string {
  const normalized = path.trim().replace(/^\/+/, '')
  if (
    !normalized.startsWith('runs/') ||
    !normalized.endsWith('.json') ||
    normalized.includes('..')
  ) {
    throw new AppError('VALIDATION', '只能读取当前网站工区 runs/ 目录下的 JSON 运行记录。')
  }

  return normalized
}

function isSameBrowserOrigin(leftUrl: string, rightUrl: string): boolean {
  try {
    return new URL(leftUrl).origin === new URL(rightUrl).origin
  } catch {
    return leftUrl === rightUrl
  }
}

function requireSameBrowserOrigin(artifactUrl: string, contextUrl: string, label: string): void {
  if (!isSameBrowserOrigin(artifactUrl, contextUrl)) {
    throw new AppError('VALIDATION', `${label} 不属于当前网站，已拒绝跨网站复用。`)
  }
}

export {
  isSameBrowserOrigin,
  requirePageSnapshotPath,
  requireRecipePath,
  requireRunPath,
  requireSameBrowserOrigin,
}
