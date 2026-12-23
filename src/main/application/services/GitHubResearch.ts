import { z } from 'zod'

import { isArray } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import {
  type FetchTransport,
  fetchWithTimeout,
} from '@velaros-ai/velaros/core/utils/fetchWithTimeout'
import type { ShellHostPort } from '@velaros-ai/velaros/execution'

const Api = 'https://api.github.com'
const TimeoutMs = 15_000
const SearchPageSize = 6
const SearchLimit = 1000
const SnippetChars = 500
const FileChars = 12_000
const DirectoryEntries = 80
const DiscussionPageSize = 5
const ExcerptChars = 2400
const GitHubOutputChars = 2_000_000
const SearchPage = z.object({
  total_count: z.number(),
  incomplete_results: z.boolean(),
  items: z.array(z.unknown()),
})
const Repository = z.object({
  full_name: z.string(),
  html_url: z.string(),
  description: z.string().nullable(),
  default_branch: z.string(),
  stargazers_count: z.number(),
  pushed_at: z.string().nullable(),
  license: z.object({ spdx_id: z.string().nullable() }).nullable(),
})
const Issue = z.object({
  html_url: z.string(),
  title: z.string(),
  state: z.string(),
  number: z.number(),
  body: z.string().nullable(),
  updated_at: z.string(),
})
const Code = z.object({
  repository: z.object({ full_name: z.string(), private: z.literal(false) }),
  path: z.string(),
  html_url: z.string(),
  text_matches: z.array(z.object({ fragment: z.string() })).optional(),
})
const Entry = z.object({ path: z.string(), type: z.string(), html_url: z.string().nullable() })
const File = z.object({
  html_url: z.string(),
  sha: z.string(),
  encoding: z.string(),
  content: z.string(),
})
const Comment = z.object({
  html_url: z.string(),
  body: z.string().nullable(),
  user: z.object({ login: z.string() }).nullable(),
})
const Change = z.object({
  filename: z.string(),
  blob_url: z.string(),
  patch: z.string().optional(),
})

interface SearchInput {
  query: string
  repo?: string
  kind?: 'repositories' | 'issues' | 'pulls' | 'code'
  page?: number
}
interface ReadInput {
  repo: string
  path?: string
  ref?: string
  offset?: number
}
interface ThreadInput {
  repo: string
  number: number
  section?: 'body' | 'comments' | 'files'
  page?: number
}

function repositoryName(repo: string) {
  if (!/^[a-zA-Z0-9-]+\/[\w.-]+$/u.test(repo) || /\/\.{1,2}$/u.test(repo))
    throw new AppError('VALIDATION', 'Expected a GitHub repository in owner/name form.')
  return repo
}

function searchHit(kind: SearchInput['kind'], value: unknown) {
  if (kind === 'repositories') {
    const item = Repository.parse(value)
    return {
      repo: item.full_name,
      title: item.full_name,
      url: item.html_url,
      snippet: (item.description ?? '').slice(0, SnippetChars),
      branch: item.default_branch,
      stars: item.stargazers_count,
      license: item.license?.spdx_id ?? null,
      updated: item.pushed_at,
    }
  }
  if (kind === 'code') {
    const item = Code.parse(value)
    return {
      repo: item.repository.full_name,
      title: item.path,
      path: item.path,
      url: item.html_url,
      snippet: item.text_matches?.[0]?.fragment.slice(0, SnippetChars) ?? '',
    }
  }
  const issue = Issue.parse(value)
  return {
    repo: new URL(issue.html_url).pathname.split('/').slice(1, 3).join('/'),
    url: issue.html_url,
    title: issue.title,
    number: issue.number,
    state: issue.state,
    snippet: (issue.body ?? '').slice(0, SnippetChars),
    updated: issue.updated_at,
  }
}

function excerpt(url: string, text: string, limit: number) {
  return { url, text: text.slice(0, limit), truncated: text.length > limit }
}

/** 公开资料直接读固定的 GitHub API。代码搜索需要认证，由 gh 持有凭据并过滤私有结果。 */
export class GitHubResearch {
  public constructor(
    private readonly fetcher: FetchTransport,
    private readonly shell: Pick<Required<ShellHostPort>, 'runCommand'>
  ) {}

  public async search(
    { query, kind = 'repositories', repo, page = 1 }: SearchInput,
    signal: AbortSignal
  ) {
    const endpoint = kind === 'pulls' ? 'issues' : kind
    const terms = [query.trim()]
    if (!terms[0]) throw new AppError('VALIDATION', 'Provide public search terms.')
    if (repo) terms.push(`repo:${repositoryName(repo)}`)
    if (kind === 'issues' || kind === 'pulls') terms.push(kind === 'issues' ? 'is:issue' : 'is:pr')
    const params = new URLSearchParams({
      q: terms.join(' '),
      per_page: String(SearchPageSize),
      page: String(page),
    })
    const path = `search/${endpoint}?${params}`
    const data = SearchPage.parse(
      kind === 'code'
        ? await this.gh(path, signal, [
            '-H',
            'Accept: application/vnd.github.text-match+json',
            '--jq',
            '.items |= map(select(.repository.private == false))',
          ])
        : await this.get(path, signal)
    )
    return {
      items: data.items.map((item) => searchHit(kind, item)),
      incomplete: data.incomplete_results,
      nextPage: page * SearchPageSize < Math.min(data.total_count, SearchLimit) ? page + 1 : null,
    }
  }

  public async read({ repo, path = '', ref, offset = 0 }: ReadInput, signal: AbortSignal) {
    const root = `repos/${repositoryName(repo)}/contents`
    const segments = path ? path.split('/') : []
    if (
      segments.some(
        (segment) => !segment || segment === '.' || segment === '..' || segment.includes('\\')
      )
    )
      throw new AppError('VALIDATION', 'Use a repository-relative path.')
    const suffix = segments.map((segment) => '/' + encodeURIComponent(segment)).join('')
    const data = await this.get(
      root + suffix + (ref ? '?ref=' + encodeURIComponent(ref) : ''),
      signal
    )
    if (isArray(data)) {
      const entries = z.array(Entry).parse(data.slice(offset, offset + DirectoryEntries))
      const url =
        'https://github.com/' +
        repo +
        (path || ref ? '/tree/' + encodeURIComponent(ref ?? 'HEAD') + suffix : '')
      return {
        url,
        entries: entries.map(({ path, type, html_url }) => ({ path, type, url: html_url })),
        nextOffset: offset + entries.length < data.length ? offset + entries.length : null,
      }
    }
    const file = File.parse(data)
    if (file.encoding !== 'base64')
      throw new AppError('LIMIT', 'Use velaros:web to read a raw link for large files.')
    const bytes = Buffer.from(file.content, 'base64')
    if (bytes.includes(0)) throw new AppError('VALIDATION', 'Expected a text file.')
    const content = bytes.toString('utf8')
    const end = offset + FileChars
    return {
      url: file.html_url,
      sha: file.sha,
      text: content.slice(offset, end),
      nextOffset: end < content.length ? end : null,
    }
  }

  public async thread(
    { repo, number, section = 'body', page = 1 }: ThreadInput,
    signal: AbortSignal
  ) {
    const root = `repos/${repositoryName(repo)}`
    const issue = `${root}/issues/${number}`
    if (section === 'body') {
      const item = Issue.parse(await this.get(issue, signal))
      return {
        items: [
          {
            ...excerpt(item.html_url, item.body ?? '', FileChars),
            title: item.title,
            state: item.state,
          },
        ],
        nextPage: null,
      }
    }
    const route = section === 'files' ? `${root}/pulls/${number}/files` : `${issue}/comments`
    const data = await this.get(`${route}?per_page=${DiscussionPageSize}&page=${page}`, signal)
    const items =
      section === 'files'
        ? z
            .array(Change)
            .parse(data)
            .map((file) => ({
              ...excerpt(file.blob_url, file.patch ?? '', ExcerptChars),
              path: file.filename,
            }))
        : z
            .array(Comment)
            .parse(data)
            .map((comment) => ({
              ...excerpt(comment.html_url, comment.body ?? '', ExcerptChars),
              author: comment.user?.login ?? '',
            }))
    return { items, nextPage: items.length === DiscussionPageSize ? page + 1 : null }
  }

  private async get(path: string, signal: AbortSignal): Promise<unknown> {
    return fetchWithTimeout(
      `${Api}/${path}`,
      {
        method: 'GET',
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'VelarOS-Desktop' },
        credentials: 'omit',
        redirect: 'error',
        signal,
      },
      async (response) => {
        if (response.ok) return response.json()
        await response.body?.cancel()
        if (response.status === 403 || response.status === 429) {
          // 只在匿名额度耗尽时借用 gh。公开性由仓库 API 核实，不接受模型传入的可见性。
          if (response.headers.get('x-ratelimit-remaining') === '0' && path.startsWith('repos/')) {
            const root = path.split('/').slice(0, 3).join('/')
            const isPublic = await this.gh(root, signal, ['--jq', '.visibility == "public"'])
            if (isPublic === true) return this.gh(path, signal, [])
          }
          throw new AppError(
            'NETWORK',
            'GitHub API access limited. Use velaros:web with public GitHub links.'
          )
        }
        throw new AppError(
          response.status === 404 ? 'NOT_FOUND' : 'NETWORK',
          `GitHub API returned HTTP ${response.status}.`
        )
      },
      { fetch: this.fetcher, timeoutMs: TimeoutMs }
    )
  }

  private async gh(path: string, signal: AbortSignal, options: string[]): Promise<unknown> {
    signal.throwIfAborted()
    const args = ['api', '--hostname', 'github.com', '--method', 'GET', ...options, path]
    const result = await this.shell.runCommand(
      'gh api ' + path.split('?')[0],
      {
        nativeCommand: { file: 'gh', args, env: { GH_PROMPT_DISABLED: '1' } },
        timeoutMs: TimeoutMs,
        maxOutputChars: GitHubOutputChars,
        waitForClose: true,
      },
      undefined,
      signal
    )
    signal.throwIfAborted()
    if (!result.success || result.truncated)
      throw new AppError(
        'UNAVAILABLE',
        'GitHub CLI unavailable, over quota or response too large. Try velaros:web for public pages.'
      )
    return JSON.parse(result.stdout)
  }
}
