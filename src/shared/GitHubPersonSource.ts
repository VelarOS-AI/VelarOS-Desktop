// 只解析 GitHub 公共链接。渲染层据此预览，主进程独立校验并构造固定主机的请求。
interface GitHubPersonSource {
  repository: string
  ref?: string
  path: string
  kind: 'repository' | 'directory' | 'skill' | 'document'
}

export function parseGitHubPersonSource(input: string): Nullable<GitHubPersonSource> {
  const value = input.trim()
  if (/(?:^|\/)(?:\.|%2e){1,2}(?:\/|[?#]|$)/iu.test(value)) return null
  const url = URL.parse(/^[\w-]+\/[\w.-]+\/?$/u.test(value) ? `https://github.com/${value}` : value)
  if (!url || url.username || url.password || /[\\\p{Cc}]/u.test(value)) return null
  const raw = url.origin === 'https://raw.githubusercontent.com'
  if (!raw && url.origin !== 'https://github.com') return null
  const [owner, repo, ...tail] = url.pathname.slice(1).replace(/\/$/u, '').split('/')
  const name = repo?.replace(/\.git$/iu, '')
  if (
    !owner ||
    !/^[a-z0-9-]+$/iu.test(owner) ||
    !name ||
    !/^[\w.-]+$/u.test(name) ||
    /^\.+$/u.test(name)
  )
    return null
  const repository = `${owner}/${name}`
  if (!raw && !tail.length) return { repository, path: '', kind: 'repository' }
  const route = raw ? 'blob' : tail.shift()
  if (route !== 'blob' && route !== 'tree') return null
  if (raw && tail[0] === 'refs' && tail[1] === 'heads') tail.splice(0, 2)
  // 解码后逐段检查，禁止把路径分隔符带进本地目录名。
  let parts: string[]
  try {
    parts = tail.map((part) => decodeURIComponent(part))
  } catch (error) {
    if (error instanceof URIError) return null
    throw error
  }
  const ref = parts.shift()
  if (!ref || ref.split('/').some(unsafeSegment) || parts.some(unsafeSegment)) return null
  const path = parts.join('/')
  if (route === 'tree') return { repository, ref, path, kind: 'directory' }
  if (!/\.md$/iu.test(path)) return null
  return { repository, ref, path, kind: parts.at(-1) === 'SKILL.md' ? 'skill' : 'document' }
}

function unsafeSegment(part: string): boolean {
  return (
    !part ||
    part === '.' ||
    part === '..' ||
    /[\\/<>:"|?*\p{Cc}]/u.test(part) ||
    /[. ]$/u.test(part)
  )
}
