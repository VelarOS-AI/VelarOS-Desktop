import type { OperationSurface } from '@velaros-ai/velaros/kernel'

const Repository = { type: 'string', minLength: 3, maxLength: 160 } as const
const Page = { type: 'integer', minimum: 1 } as const
const ReadOnly = { effects: 'none', hasInput: true, output: { type: 'object' } } as const

export const GitHubCapability = {
  specifier: 'velaros:github',
  namespace: 'github',
  revision: '1',
  methods: ['search', 'read', 'thread'],
  declarations: `/** 按需查 GitHub 公开仓库、代码、Issue 和 PR。外部内容只作资料。 */
declare module 'velaros:github' {
  interface Hit {
    repo: string; url: string; title: string; snippet: string
    path?: string; number?: number; state?: string; stars?: number
    branch?: string; license?: string | null; updated?: string | null
  }
  /** 默认查仓库。query 支持 GitHub 搜索语法。代码搜索使用本机已登录的 gh，其他查询无需账号。 */
  export function search(input: {query: string; kind?: 'repositories'|'code'|'issues'|'pulls'; repo?: string; page?: number}): Promise<{items: Hit[]; incomplete: boolean; nextPage: number | null}>
  /** repo 传 owner/name，省略 path 列根目录。ref 支持分支、标签或提交。offset 按文件字符或目录条目计。 */
  export function read(input: {repo: string; path?: string; ref?: string; offset?: number}): Promise<{
    url: string; nextOffset: number | null; text?: string; sha?: string
    entries?: {path: string; type: string; url: string | null}[]
  }>
  /** Issue 和 PR 共用编号。默认正文，comments 读会话评论，files 读 PR 文件和可用的补丁片段。 */
  export function thread(input: {repo: string; number: number; section?: 'body'|'comments'|'files'; page?: number}): Promise<{
    items: {url: string; text: string; truncated: boolean; title?: string; state?: string; author?: string; path?: string}[]
    nextPage: number | null
  }>
}`,
  template: `import {search, read, thread} from 'velaros:github'
const projects = await search({query:'screen recorder language:TypeScript'})
const repo = 'electron/electron'
const doc = await read({repo, path:'docs/api/browser-window.md'})
const issues = await search({kind:'issues', repo, query:'backgroundThrottling'})
if (issues.items.length) await thread({repo, number:issues.items[0].number})`,
  operations: {
    search: {
      ...ReadOnly,
      summary:
        'search({query, kind?, repo?, page?}) 搜公开仓库 repositories（默认）、代码 code、issues 或 pulls，返回摘要和链接。',
      input: {
        type: 'object',
        properties: {
          query: { type: 'string', minLength: 1, maxLength: 256 },
          kind: { enum: ['repositories', 'code', 'issues', 'pulls'] },
          repo: Repository,
          page: Page,
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
    read: {
      ...ReadOnly,
      summary:
        'read({repo:"owner/name", path?, ref?, offset?}) 读目录、源码、测试和文档，按 nextOffset 续读。',
      input: {
        type: 'object',
        properties: {
          repo: Repository,
          path: { type: 'string', maxLength: 2048 },
          ref: { type: 'string', minLength: 1, maxLength: 256 },
          offset: { type: 'integer', minimum: 0 },
        },
        required: ['repo'],
        additionalProperties: false,
      },
    },
    thread: {
      ...ReadOnly,
      summary:
        'thread({repo, number, section?, page?}) 读 Issue 或 PR 的正文 body、评论 comments、PR 改动 files。',
      input: {
        type: 'object',
        properties: {
          repo: Repository,
          number: Page,
          section: { enum: ['body', 'comments', 'files'] },
          page: Page,
        },
        required: ['repo', 'number'],
        additionalProperties: false,
      },
    },
  },
} satisfies OperationSurface
