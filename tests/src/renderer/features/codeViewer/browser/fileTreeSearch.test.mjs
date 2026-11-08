// 用途：真实 React 中验证文件树查询、根刷新与子目录读取的发布权和错误展示。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/codeViewer/browser/index.html'
const boundaryModules = {
  '@/ipc': `export const rendererIpc = { project: {
    listProjectDirectory: input => window.fileTreeProof.request('directory', input),
    searchProjectEntries: input => window.fileTreeProof.request('entries', input),
    searchProjectContent: input => window.fileTreeProof.request('content', input),
  } };`,
  '@/i18n/core/I18nContext':
    'export function useI18n() { return { locale: "en-US", t: key => key } }',
}

function entry(path, type = 'file') {
  return {
    path,
    name: path.split('/').at(-1),
    type,
    size: null,
    modifiedAt: null,
    hasChildren: type === 'directory',
  }
}

test(
  'file tree publishes only current search, root and directory reads and keeps real failures visible',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.fileTreeProof)
      const proof = (method, value) =>
        page.evaluate(({ method, value }) => window.fileTreeProof[method](value), { method, value })
      const snapshot = () => proof('snapshot')
      const complete = (index, value) =>
        page.evaluate(({ index, value }) => window.fileTreeProof.complete(index, value), {
          index,
          value,
        })
      const input = () => page.getByPlaceholder('codeViewer.searchPlaceholder', { exact: true })
      const row = (name) => page.getByRole('button', { name, exact: true })
      const directories = [
        entry('src', 'directory'),
        entry('assets', 'directory'),
        entry('readme.md'),
      ]
      const requestsAfter = async (start, count) => {
        await page.waitForFunction(
          ({ start, count }) => window.fileTreeProof.snapshot().requests.length >= start + count,
          { start, count }
        )
        return (await snapshot()).requests
          .slice(start)
          .map((request, offset) => ({ ...request, index: start + offset }))
      }
      const changeProps = async (patch, expected) => {
        const start = (await snapshot()).requests.length
        await proof('render', patch)
        return requestsAfter(start, expected)
      }
      const search = async (query) => {
        const start = (await snapshot()).requests.length
        await input().fill(query)
        const requests = await requestsAfter(start, 2)
        assert.deepEqual(
          requests.map((request) => request.kind),
          ['entries', 'content']
        )
        assert.ok(requests.every((request) => request.input.query === query))
        return requests
      }
      const succeed = async (requests, path) => {
        for (const request of requests)
          await complete(
            request.index,
            request.kind === 'entries' ? { entries: [entry(path)] } : {}
          )
      }
      const rootRequest = (requests) =>
        requests.find((request) => request.kind === 'directory' && !request.input.path)
      const childRequest = (requests, path) =>
        requests.find((request) => request.kind === 'directory' && request.input.path === path)

      await proof('mount')
      const initial = await requestsAfter(0, 1)
      await complete(initial[0].index, { entries: directories })
      await row('readme.md').waitFor()
      assert.equal(await row('readme.md').getAttribute('data-selected'), 'true')
      assert.equal(await row('readme.md').getAttribute('data-git'), 'modified')
      const found = await search('find')
      await complete(found[0].index, { entries: [entry('src/found.ts')] })
      await complete(found[1].index, {
        matches: [{ path: 'src/content.ts', line: 42, column: 3, excerpt: 'real matching line' }],
      })
      await row('src/found.ts').click()
      await page.getByTitle('src/content.ts:42', { exact: true }).click()
      assert.deepEqual((await snapshot()).opened, [
        { path: 'src/found.ts', options: null },
        { path: 'src/content.ts', options: { focusLine: 42 } },
      ])

      const old = await search('old')
      const current = await search('current')
      await succeed(old, 'obsolete.ts')
      assert.equal(await row('obsolete.ts').count(), 0)
      assert.equal(
        await page.locator('[aria-busy="true"]').count(),
        1,
        'old completion cannot end the current pending state'
      )
      await succeed(current, 'current.ts')
      await row('current.ts').waitFor()
      await input().fill('new-query')
      assert.equal(
        await row('current.ts').count(),
        0,
        'query changes hide old paths before the new request starts'
      )
      await input().fill('')
      const alphaOld = await search('alpha')
      const beta = await search('beta')
      const alphaCurrent = await search('alpha')
      await succeed(alphaCurrent, 'alpha-current.ts')
      await row('alpha-current.ts').waitFor()
      await succeed(alphaOld, 'alpha-obsolete.ts')
      await complete(beta[0].index, { reject: 'obsolete beta error' })
      await complete(beta[1].index)
      assert.equal(await row('alpha-current.ts').count(), 1)
      assert.equal(await row('alpha-obsolete.ts').count(), 0)
      assert.equal(await page.getByRole('alert').count(), 0)

      for (const [kind, outcome] of [
        ['entries', 'failure'],
        ['content', 'failure'],
        ['entries', 'reject'],
        ['content', 'reject'],
      ]) {
        const message = `${kind} ${outcome}`
        const requests = await search(message)
        const failed = requests.find((request) => request.kind === kind)
        const other = requests.find((request) => request.kind !== kind)
        await complete(failed.index, { [outcome]: message })
        await page.getByRole('alert').getByText(message, { exact: true }).waitFor()
        assert.equal(await page.getByText('codeViewer.searchNoResults', { exact: true }).count(), 0)
        await complete(other.index, { reject: 'secondary late failure' })
      }
      const empty = await search('empty')
      for (const request of empty) await complete(request.index)
      await page.getByText('codeViewer.searchNoResults', { exact: true }).waitFor()
      const cleared = await search('cleared')
      await input().fill('')
      await succeed(cleared, 'cleared-obsolete.ts')
      await row('readme.md').waitFor()
      assert.equal(await row('cleared-obsolete.ts').count(), 0)

      const unmounted = await search('unmounted')
      await proof('unmount')
      await complete(unmounted[0].index, { reject: 'unmounted search error' })
      await complete(unmounted[1].index)
      const start = (await snapshot()).requests.length
      await proof('mount')
      const oldRoot = await requestsAfter(start, 1)
      const scopedSearch = await search('old-scope')
      const newScope = await changeProps(
        { sessionId: 'session-B', workspaceRootPath: '/workspace/b' },
        1
      )
      assert.equal(await input().inputValue(), '')
      await complete(rootRequest(newScope).index, { entries: directories })
      await row('readme.md').waitFor()
      await complete(oldRoot[0].index, { reject: 'obsolete initial root error' })
      await complete(scopedSearch[0].index, { failure: 'obsolete scoped search error' })
      await complete(scopedSearch[1].index)
      assert.equal(await page.getByRole('alert').count(), 0)
      const refreshOld = await changeProps({ refreshKey: 1 }, 1)
      const refreshCurrent = await changeProps({ refreshKey: 2 }, 1)
      await complete(rootRequest(refreshCurrent).index, {
        entries: [...directories, entry('new-root.ts')],
      })
      await row('new-root.ts').waitFor()
      await complete(rootRequest(refreshOld).index, { failure: 'obsolete refresh error' })
      assert.equal(await row('new-root.ts').count(), 1)
      assert.equal(await page.getByRole('alert').count(), 0)

      let before = (await snapshot()).requests.length
      await row('src').click()
      const denied = await requestsAfter(before, 1)
      await complete(denied[0].index, { failure: 'subdirectory denied' })
      await page.getByRole('alert').getByText('subdirectory denied', { exact: true }).waitFor()
      assert.equal(
        await page.locator('[aria-busy="true"]').count(),
        0,
        'failed directories do not remain Loading'
      )
      await row('src').click()
      before = (await snapshot()).requests.length
      await row('src').click()
      const recovered = await requestsAfter(before, 1)
      await complete(recovered[0].index, { entries: [entry('src/child.ts')] })
      await row('child.ts').waitFor()
      assert.equal(await page.getByRole('alert').count(), 0)

      const refreshing = await changeProps({ refreshKey: 3 }, 2)
      assert.equal(
        await row('child.ts').count(),
        1,
        'refresh retains the known successful cache while pending'
      )
      await row('src').click()
      before = (await snapshot()).requests.length
      await row('src').click()
      const newerChild = await requestsAfter(before, 1)
      await complete(newerChild[0].index, { entries: [entry('src/latest.ts')] })
      await row('latest.ts').waitFor()
      await complete(childRequest(refreshing, 'src').index, { reject: 'obsolete directory error' })
      await complete(rootRequest(refreshing).index, { entries: directories })
      assert.equal(await row('latest.ts').count(), 1)
      assert.equal(await page.getByRole('alert').count(), 0)

      const concurrent = await changeProps({ refreshKey: 4 }, 2)
      before = (await snapshot()).requests.length
      await row('assets').click()
      const newExpanded = await requestsAfter(before, 1)
      await complete(newExpanded[0].index, { entries: [entry('assets/image.png')] })
      await row('image.png').waitFor()
      await complete(childRequest(concurrent, 'src').index, {
        entries: [entry('src/refreshed.ts')],
      })
      await complete(rootRequest(concurrent).index, { entries: directories })
      assert.equal(
        await row('image.png').count(),
        1,
        'a refresh cannot erase a directory expanded after it started'
      )
      await row('assets').click()
      const collapsedRefresh = await changeProps({ refreshKey: 5 }, 2)
      await complete(rootRequest(collapsedRefresh).index, { entries: directories })
      await complete(childRequest(collapsedRefresh, 'src').index, { entries: [] })
      before = (await snapshot()).requests.length
      await row('assets').click()
      const afterInvalidation = await requestsAfter(before, 1)
      assert.equal(
        await row('image.png').count(),
        0,
        'refresh invalidates collapsed directory cache'
      )
      await complete(afterInvalidation[0].index, { reject: 'current subdirectory transport error' })
      await page
        .getByRole('alert')
        .getByText('current subdirectory transport error', { exact: true })
        .waitFor()

      const leaving = await changeProps({ refreshKey: 6 }, 3)
      await proof('unmount')
      for (const request of leaving)
        await complete(request.index, { reject: 'obsolete unmounted directory error' })
      await page.evaluate(() => Promise.resolve())
      assert.deepEqual(errors, [])
    })
  }
)
