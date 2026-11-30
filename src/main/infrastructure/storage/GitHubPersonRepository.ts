// 从固定 GitHub 主机获取公开仓库元数据和对应提交的归档。
import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { z } from 'zod'

import { AppError } from '@velaros-ai/velaros/core/error'
import type { FetchTransport } from '@velaros-ai/velaros/core/utils/fetchWithTimeout'

import { userFacingError } from '@shared/UserFacingError'

import { PersonTemplateImportLimits } from '../../domain/rules/PeopleRules'

import { extractZip } from './FeatureArchive'

const RepositorySchema = z.object({
  name: z.string().min(1),
  description: z.string().nullable(),
  default_branch: z.string().min(1),
  topics: z.array(z.string()).optional(),
  private: z.literal(false),
})
const CommitSchema = z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/u) })

export class GitHubPersonRepository {
  public constructor(private readonly fetcher: FetchTransport) {}

  public async snapshot(
    input: string,
    staging: string
  ): Promise<{
    directory: string
    links: ReadonlyMap<string, string>
    name: string
    description: Nullable<string>
    tags: readonly string[]
  }> {
    const repository = this.parseUrl(input)
    const signal = AbortSignal.timeout(60_000)
    const headers = { Accept: 'application/vnd.github+json' }
    const api = `https://api.github.com/repos/${repository}`
    const metadata = RepositorySchema.parse(await (await this.get(api, signal, headers)).json())
    const { sha } = CommitSchema.parse(
      await (
        await this.get(
          `${api}/commits/${encodeURIComponent(metadata.default_branch)}`,
          signal,
          headers
        )
      ).json()
    )
    const archive = join(staging, 'repository.zip')
    const response = await this.get(`https://codeload.github.com/${repository}/zip/${sha}`, signal)
    if (!response.body) throw new AppError('NETWORK', 'GitHub returned an empty ZIP response.')
    const file = await open(archive, 'wx', 0o600)
    try {
      let bytes = 0
      for await (const chunk of response.body) {
        signal.throwIfAborted()
        bytes += chunk.length
        if (bytes > PersonTemplateImportLimits.archiveBytes)
          throw new AppError('LIMIT', 'GitHub repository ZIP exceeds the import limit.')
        await file.writeFile(chunk)
      }
    } finally {
      await file.close()
    }
    const unpacked = join(staging, 'unpacked')
    const links = await extractZip(archive, unpacked, signal, {
      limits: PersonTemplateImportLimits,
      collectLink: (path) => path.split('/').length === 2,
    })
    const entries = await readdir(unpacked, { withFileTypes: true })
    if (entries.length !== 1 || !entries[0]!.isDirectory())
      throw new AppError('VALIDATION', 'GitHub ZIP must contain one repository directory.')
    const root = entries[0]!.name
    return {
      directory: join(unpacked, root),
      links: new Map([...links].map(([path, target]) => [path.slice(root.length + 1), target])),
      name: metadata.name,
      description: metadata.description,
      tags: metadata.topics ?? [],
    }
  }

  private parseUrl(input: string): string {
    const link = URL.parse(input)
    const slug = /^\/([a-z0-9-]+)\/([a-z0-9._-]+)\/?$/iu.exec(link?.pathname ?? '')
    if (link?.origin !== 'https://github.com' || link.username || link.password || !slug)
      throw userFacingError('VALIDATION', 'Expected a public GitHub repository URL.', {
        key: 'errors.people.githubUrl',
      })
    const name = slug[2]!.replace(/\.git$/iu, '')
    if (!name || name === '.' || name === '..')
      throw userFacingError('VALIDATION', 'Invalid GitHub repository name.', {
        key: 'errors.people.githubUrl',
      })
    return `${slug[1]}/${name}`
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
