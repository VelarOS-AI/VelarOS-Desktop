// 从固定 GitHub 主机获取公开仓库元数据和对应提交的归档。
import { lstat, mkdir, open, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'

import { z } from 'zod'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { FetchTransport } from '@velaros-ai/velaros/core/utils/fetchWithTimeout'

import { parseGitHubPersonSource } from '@shared/GitHubPersonSource'
import { userFacingError } from '@shared/UserFacingError'

import { PersonTemplateImportLimits } from '../../domain/rules/PeopleRules'
import { sha256Hex } from '../../utils/storage'

import { extractZip } from './FeatureArchive'

const RepositorySchema = z.object({
  name: z.string().min(1),
  description: z.string().nullable(),
  default_branch: z.string().min(1),
  topics: z.array(z.string()).optional(),
  private: z.literal(false),
  owner: z.object({ avatar_url: z.string() }).optional().catch(undefined),
})
const CommitSchema = z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/u) })

export class GitHubPersonRepository {
  public constructor(private readonly fetcher: FetchTransport) {}

  public async resolve(input: string) {
    const source = parseGitHubPersonSource(input)
    if (!source)
      throw userFacingError('VALIDATION', 'Invalid GitHub import URL.', {
        key: 'errors.people.githubUrl',
      })
    const { repository, kind } = source
    const signal = AbortSignal.timeout(60_000)
    const headers = { Accept: 'application/vnd.github+json' }
    const api = `https://api.github.com/repos/${repository}`
    const metadata = RepositorySchema.parse(await (await this.get(api, signal, headers)).json())
    // 默认分支可能带斜杠，网页链接不会把它编码成单段。
    let { ref = metadata.default_branch, path } = source
    if (
      ref !== metadata.default_branch &&
      (ref + '/' + path).startsWith(metadata.default_branch + '/')
    ) {
      path = (ref + '/' + path).slice(metadata.default_branch.length + 1)
      ref = metadata.default_branch
    }
    const { sha } = CommitSchema.parse(
      await (await this.get(`${api}/commits/${encodeURIComponent(ref)}`, signal, headers)).json()
    )
    const folder = kind === 'skill' ? path.split('/').slice(0, -1).join('/') : path
    const document = kind === 'document'
    const location = { repository, commit: sha, path }
    // 同一提交的技能目录及其 SKILL.md 指向同一份不可变快照。
    const hash = sha256Hex(
      JSON.stringify(['github', repository.toLowerCase(), sha, document, folder])
    )
    const id = [
      hash.slice(0, 8),
      hash.slice(8, 12),
      '8' + hash.slice(13, 16),
      'a' + hash.slice(17, 20),
      hash.slice(20, 32),
    ].join('-')
    return {
      id,
      location,
      name: folder ? basename(folder, '.md') : metadata.name,
      description: folder ? null : metadata.description,
      tags: metadata.topics ?? [],
      portrait: () => this.ownerPortrait(metadata.owner?.avatar_url),
      download: (staging: string) =>
        document
          ? this.downloadDocument(staging, api, path, sha, signal)
          : this.downloadFolder(staging, repository, folder, sha, kind === 'skill', signal),
    }
  }

  /** 头像只在导入时下载。仓库所有者也可以是组织，提交作者与头像无关。 */
  private async ownerPortrait(input?: string): Promise<Nullable<string>> {
    const url = input ? URL.parse(input) : null
    if (
      !url ||
      url.origin !== 'https://avatars.githubusercontent.com' ||
      url.username ||
      url.password ||
      !/^\/(?:u|in)\/\d+$/u.test(url.pathname)
    )
      return null
    url.searchParams.set('s', '128')
    try {
      const response = await this.get(url.href, AbortSignal.timeout(3500))
      const mime = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
      if (!mime || !['image/png', 'image/jpeg', 'image/webp'].includes(mime) || !response.body) {
        await response.body?.cancel()
        return null
      }
      const chunks: Uint8Array[] = []
      let bytes = 0
      for await (const chunk of response.body) {
        bytes += chunk.length
        if (bytes > PersonTemplateImportLimits.portraitBytes) return null
        chunks.push(chunk)
      }
      return bytes ? 'data:' + mime + ';base64,' + Buffer.concat(chunks).toString('base64') : null
    } catch (error) {
      Log.tag('GitHubPersonRepository').warn('无法读取仓库所有者头像，使用本地头像', error)
      return null
    }
  }

  private async downloadDocument(
    staging: string,
    api: string,
    path: string,
    sha: string,
    signal: AbortSignal
  ) {
    const directory = join(staging, 'document')
    await mkdir(directory)
    const file = path.split('/').map(encodeURIComponent).join('/')
    const response = await this.get(`${api}/contents/${file}?ref=${sha}`, signal, {
      Accept: 'application/vnd.github.raw+json',
    })
    await this.save(
      response,
      join(directory, 'README.md'),
      PersonTemplateImportLimits.cover,
      signal
    )
    return { directory, links: new Map<string, string>() }
  }

  private async downloadFolder(
    staging: string,
    repository: string,
    folder: string,
    sha: string,
    requireSkill: boolean,
    signal: AbortSignal
  ) {
    const archive = join(staging, 'repository.zip')
    const response = await this.get(`https://codeload.github.com/${repository}/zip/${sha}`, signal)
    await this.save(response, archive, PersonTemplateImportLimits.archiveBytes, signal)
    const unpacked = join(staging, 'unpacked')
    const depth = folder ? folder.split('/').length : 0
    const links = await extractZip(archive, unpacked, signal, {
      limits: PersonTemplateImportLimits,
      collectLink: (entry) => entry.split('/').length === depth + 2,
    })
    const entries = await readdir(unpacked, { withFileTypes: true })
    if (entries.length !== 1 || !entries[0]!.isDirectory())
      throw new AppError('VALIDATION', 'GitHub ZIP must contain one repository directory.')
    const prefix = [entries[0]!.name, folder].filter(Boolean).join('/') + '/'
    const directory = join(unpacked, prefix)
    const missing = () =>
      userFacingError('NOT_FOUND', 'GitHub path not found.', {
        key: 'errors.people.githubNotFound',
      })
    if (!(await lstat(directory, { throwIfNoEntry: false }))?.isDirectory()) throw missing()
    if (
      requireSkill &&
      !(await lstat(join(directory, 'SKILL.md'), { throwIfNoEntry: false }))?.isFile()
    )
      throw missing()
    return {
      directory,
      links: new Map(
        [...links]
          .filter(([file]) => file.startsWith(prefix))
          .map(([file, target]) => [file.slice(prefix.length), target])
      ),
    }
  }

  private async save(
    response: Response,
    archive: string,
    limit: number,
    signal: AbortSignal
  ): Promise<void> {
    if (!response.body) throw new AppError('NETWORK', 'GitHub returned an empty response.')
    const file = await open(archive, 'wx', 0o600)
    try {
      let bytes = 0
      for await (const chunk of response.body) {
        signal.throwIfAborted()
        bytes += chunk.length
        if (bytes > limit) throw new AppError('LIMIT', 'GitHub download exceeds the import limit.')
        await file.writeFile(chunk)
      }
    } finally {
      await file.close()
    }
  }

  private async get(
    url: string,
    signal: AbortSignal,
    headers?: Record<string, string>
  ): Promise<Response> {
    const response = await this.fetcher(url, { headers, signal, redirect: 'error' })
    if (response.ok) return response
    await response.body?.cancel()
    throw userFacingError('NETWORK', `GitHub repository download failed: ${response.status}`, {
      key:
        response.status === 404 ? 'errors.people.githubNotFound' : 'errors.people.githubDownload',
    })
  }
}
