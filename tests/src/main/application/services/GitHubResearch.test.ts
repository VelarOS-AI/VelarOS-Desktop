import { expect, test } from 'bun:test'

import { GitHubResearch } from '../../../../../src/main/application/services/GitHubResearch'

const signal = new AbortController().signal
const repo = 'org/example'

test('anonymous limits require a public repository before gh can read content', async () => {
  const paths: string[] = []
  let visible = false
  const client = new GitHubResearch(
    async () => new Response(null, { status: 403, headers: { 'x-ratelimit-remaining': '0' } }),
    {
      async runCommand(command, options) {
        const native = options?.nativeCommand
        expect(native?.file).toBe('gh')
        expect(native?.args.slice(0, 5)).toEqual([
          'api',
          '--hostname',
          'github.com',
          '--method',
          'GET',
        ])
        const path = native!.args.at(-1)!
        paths.push(path)
        const result =
          path === 'repos/org/example'
            ? visible
            : {
                html_url: 'https://github.com/org/example/blob/main/example.ts',
                sha: 'abc',
                encoding: 'base64',
                content: Buffer.from('export const ok = true').toString('base64'),
              }
        return {
          command,
          cwd: '.',
          exitCode: 0,
          signal: null,
          stdout: JSON.stringify(result),
          stderr: '',
          durationMs: 1,
          timedOut: false,
          aborted: false,
          truncated: false,
          success: true,
          verification: { kind: 'unknown', status: 'passed', issues: [] },
        }
      },
    }
  )
  const input = { repo, path: 'example.ts', ref: 'feature/v1' }
  await expect(client.read(input, signal)).rejects.toMatchObject({ code: 'NETWORK' })
  expect(paths).toEqual(['repos/org/example'])
  visible = true
  expect(await client.read(input, signal)).toMatchObject({ text: 'export const ok = true' })
  expect(paths.slice(1)).toEqual([
    'repos/org/example',
    'repos/org/example/contents/example.ts?ref=feature%2Fv1',
  ])
})

test('GitHub lookups reject paths outside the repository and keep external input in query parameters', async () => {
  const urls: URL[] = []
  const client = new GitHubResearch(
    async (url) => {
      urls.push(new URL(url))
      return Response.json({ items: [], total_count: 0, incomplete_results: false })
    },
    {
      runCommand: async () => {
        throw new Error('unexpected gh invocation')
      },
    }
  )
  await expect(client.read({ repo, path: '../issues' }, signal)).rejects.toMatchObject({
    code: 'VALIDATION',
  })
  await expect(client.thread({ repo: 'org/../demo', number: 1 }, signal)).rejects.toMatchObject({
    code: 'VALIDATION',
  })
  await client.search({ repo, query: 'C++ & ref=example', kind: 'pulls' }, signal)
  expect(urls).toHaveLength(1)
  expect(urls[0].pathname).toBe('/search/issues')
  expect(urls[0].searchParams.get('q')).toBe('C++ & ref=example repo:org/example is:pr')
  expect(urls[0].searchParams.has('ref')).toBe(false)
})
