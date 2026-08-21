import { contentHash } from './contentHash'

export function createCacheKey(scope: string, content: string): string {
  return `${scope}:${contentHash(content)}`
}
