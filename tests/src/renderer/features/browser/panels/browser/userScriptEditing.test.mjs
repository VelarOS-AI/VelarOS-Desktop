// 用途：真实 React 保留逻辑草稿、提交基线/新 id，以及 Main 绑定真实页面的脚本匹配快照。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/browser/panels/browser/index.html'
const boundaryModules = {
  '@/ipc':
    'export const rendererIpc = { browser: { manageBrowserUserScripts: (session, input) => window.userScriptProof.request(session, input) } };',
  '@/i18n/core/I18nContext':
    'export function useI18n() { return { locale: "en-US", t: (key, params) => params?.name ? `${key} ${params.name}` : key } }',
}
const pageA = 'https://a.example.test/one'
const pageB = 'https://b.example.test/two'

function script(id, patch = {}) {
  return {
    id,
    name: `Script ${id}`,
    description: '',
    version: '1.0.0',
    revision: 1,
    position: id === 'A' ? 0 : 1,
    match: [`https://${id === 'B' ? 'b' : 'a'}.example.test/*`],
    excludeMatch: [],
    runAt: 'document-idle',
    world: 'isolated',
    enabled: true,
    source: 'user',
    relativePath: `scripts/${id}.js`,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  }
}
function overview(url, matchedScriptIds, scripts) {
  return {
    browserContext: { url, workspaceRoot: '/browser-workspace' },
    globalEnabled: true,
    scripts,
    matchedScriptIds,
  }
}

test(
  'user script operations retain their draft and committed input while URL snapshots remain Main-owned',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.userScriptProof)
      const proof = (method, value) =>
        page.evaluate(({ method, value }) => window.userScriptProof[method](value), {
          method,
          value,
        })
      const snapshot = () => proof('snapshot')
      const complete = (index, value) =>
        page.evaluate(({ index, value }) => window.userScriptProof.complete(index, value), {
          index,
          value,
        })
      const button = (name) => page.getByRole('button', { name, exact: true })
      const field = (name) => page.getByLabel(`browser.userScriptsField${name}`, { exact: true })
      const select = (id) =>
        page.getByRole('button').filter({ has: page.getByText(`Script ${id}`, { exact: true }) })
      const create = () => button('browser.userScriptsCreate').first().click()
      const callAfter = async (start, action) => {
        await page.waitForFunction(
          ({ start, action }) =>
            window.userScriptProof
              .snapshot()
              .requests.slice(start)
              .some((request) => request.input.action === action),
          { start, action }
        )
        const calls = (await snapshot()).requests
        const index = calls.findIndex(
          (request, index) => index >= start && request.input.action === action
        )
        return { ...calls[index], index }
      }
      const act = async (action, perform) => {
        const start = (await snapshot()).requests.length
        await perform()
        return callAfter(start, action)
      }
      let records = [script('A'), script('B')]
      const onA = () =>
        overview(
          pageA,
          records.filter((record) => record.id !== 'B').map((record) => record.id),
          records
        )
      const read = async (id, code = `window.${id} = 0;\n`) => {
        const request = await act('read', () => select(id).click())
        const record = records.find((record) => record.id === id)
        await complete(request.index, { data: { overview: onA(), script: record, code } })
        await page.waitForFunction(
          (name) =>
            document.getElementById('browser-user-script-name')?.value === name &&
            document.querySelector('section[aria-busy]')?.getAttribute('aria-busy') === 'false',
          record.name
        )
        return request
      }

      await proof('mount')
      const initial = await callAfter(0, 'list')
      await complete(initial.index, { data: { overview: onA() } })
      await page
        .getByRole('group', { name: 'browser.userScriptsFilter', exact: true })
        .getByRole('button', { name: /browser.userScriptsAll/ })
        .click()
      const delayed = await act('read', () => select('A').click())
      await create()
      await field('Name').fill('Draft B')
      await field('Source').fill('window.draftB = true;\n')
      await complete(delayed.index, {
        data: { overview: onA(), script: records[0], code: 'obsolete read A' },
      })
      assert.equal(await field('Name').inputValue(), 'Draft B')
      assert.equal(await field('Source').inputValue(), 'window.draftB = true;\n')
      const editedDuringRead = await act('read', () => select('A').click())
      await field('Name').fill('Edited during read')
      await complete(editedDuringRead.index, {
        data: { overview: onA(), script: records[0], code: 'obsolete second read A' },
      })
      assert.equal(await field('Name').inputValue(), 'Edited during read')
      const cancelledRead = await act('read', () => select('A').click())
      await button('common.cancel').click()
      await complete(cancelledRead.index, {
        data: { overview: onA(), script: records[0], code: 'obsolete cancelled read A' },
      })
      assert.equal(await field('Name').count(), 0)

      const readFailure = await act('read', () => select('A').click())
      await complete(readFailure.index, { failure: 'current read failed' })
      await page.getByRole('alert').filter({ hasText: 'current read failed' }).waitFor()
      await read('A')
      assert.equal(await page.getByRole('alert').count(), 0)
      const cancelledSelection = await act('read', () => select('B').click())
      await button('common.cancel').click()
      await complete(cancelledSelection.index, {
        data: { overview: onA(), script: records[1], code: 'cancelled B read' },
      })
      assert.equal(await field('Name').inputValue(), 'Script A')
      await field('Source').fill('window.A = 1;\n')
      const saveA = await act('update', () => button('common.save').click())
      await field('Source').fill('window.A = 2;\n')
      await complete(saveA.index, { data: { overview: onA(), script: records[0] } })
      assert.equal(await field('Source').inputValue(), 'window.A = 2;\n')
      await page.waitForFunction(() => {
        const button = Array.from(document.querySelectorAll('button')).find(
          (button) => button.textContent.trim() === 'common.save'
        )
        return button && !button.disabled
      })
      assert.equal(await button('common.save').isEnabled(), true)
      await button('common.cancel').click()
      assert.equal(
        await field('Source').inputValue(),
        'window.A = 1;\n',
        'cancel returns to the submitted v1 baseline, not the old opened file'
      )
      assert.equal(await button('common.save').isDisabled(), true)

      await create()
      await field('Name').fill('New script')
      await field('Source').fill('window.newScript = 1;\n')
      const rawMatches = 'https://a.example.test/*\n\nhttps://a.example.test/other/*,\n'
      await field('Matches').fill(rawMatches)
      await field('Excludes').fill('https://a.example.test/private/*\n')
      assert.equal(await field('Matches').inputValue(), rawMatches)
      const newSave = await act('create', () => button('common.save').click())
      assert.deepEqual(newSave.input.script.match, [
        'https://a.example.test/*',
        'https://a.example.test/other/*',
      ])
      await field('Source').fill('window.newScript = 2;\n')
      const newRecord = script('new', {
        name: 'New script',
        match: newSave.input.script.match,
        excludeMatch: newSave.input.script.excludeMatch,
      })
      records = [...records, newRecord]
      await complete(newSave.index, { data: { overview: onA(), script: newRecord } })
      await page.getByText('browser.userScriptsEdit', { exact: true }).waitFor()
      const updateNew = await act('update', () => button('common.save').click())
      assert.equal(updateNew.input.id, 'new')
      assert.equal(updateNew.input.patch.code, 'window.newScript = 2;\n')
      await complete(updateNew.index, { data: { overview: onA(), script: newRecord } })
      assert.equal(await field('Source').inputValue(), 'window.newScript = 2;\n')

      await read('A', 'window.A = 1;\n')
      await field('Source').fill('window.A = 3;\n')
      const oldSave = await act('update', () => button('common.save').click())
      await read('B')
      await field('Source').fill('window.B = 1;\n')
      const concurrentSave = await act('update', () => button('common.save').click())
      await complete(oldSave.index, { data: { overview: onA(), script: records[0] } })
      assert.equal(await field('Name').inputValue(), 'Script B')
      assert.equal(await field('Source').inputValue(), 'window.B = 1;\n')
      assert.equal(
        await button('common.save').isDisabled(),
        true,
        'A completion cannot release B save ownership'
      )
      assert.equal(
        await button('browser.userScriptsDelete Script B').isDisabled(),
        true,
        'A completion cannot clear B action busy state'
      )
      await complete(concurrentSave.index, { data: { overview: onA(), script: records[1] } })
      await field('Source').fill('window.B = 2;\n')
      const failingOldSave = await act('update', () => button('common.save').click())
      await create()
      await field('Name').fill('Draft C')
      await field('Source').fill('window.C = true;\n')
      await complete(failingOldSave.index, { failure: 'old B save failed' })
      assert.equal(await field('Name').inputValue(), 'Draft C')
      assert.equal(await page.getByRole('alert').count(), 0)
      const failingCurrentSave = await act('create', () => button('common.save').click())
      await complete(failingCurrentSave.index, { reject: 'current draft save failed' })
      await page.getByRole('alert').filter({ hasText: 'current draft save failed' }).waitFor()
      const retry = await act('create', () => button('common.save').click())
      const c = script('C', { name: 'Draft C' })
      records = [...records, c]
      await complete(retry.index, { data: { overview: onA(), script: c } })

      await read('A', 'window.A = 3;\n')
      const deletion = await act('delete', () =>
        button('browser.userScriptsDelete Script A').click()
      )
      await create()
      await field('Name').fill('Draft D')
      await field('Source').fill('window.D = true;\n')
      records = records.filter((record) => record.id !== 'A')
      await complete(deletion.index, { data: { overview: onA() } })
      assert.equal(await field('Name').inputValue(), 'Draft D')
      await proof('confirm', false)
      await create()
      assert.equal(
        await field('Name').inputValue(),
        'Draft D',
        'discard confirmation still protects a dirty draft'
      )
      await proof('confirm', true)
      const unmountedRead = await act('read', () => select('B').click())
      await proof('unmount')
      await complete(unmountedRead.index, { reject: 'closed read failed' })

      records = [script('A'), script('B')]
      const start = (await snapshot()).requests.length
      await proof('mount')
      const originalA = await callAfter(start, 'list')
      const bPage = await act('list', () => proof('render', { currentUrl: pageB }))
      await complete(bPage.index, { data: { overview: overview(pageB, ['B'], records) } })
      await select('B').waitFor()
      assert.equal(await select('A').count(), 0)
      const newestA = await act('list', () => proof('render', { currentUrl: pageA }))
      await complete(newestA.index, { data: { overview: onA() } })
      await select('A').waitFor()
      await complete(originalA.index, {
        data: {
          overview: overview(pageA, ['A'], [script('A', { name: 'Obsolete A' }), records[1]]),
        },
      })
      assert.equal(await select('A').count(), 1, 'old A snapshot cannot return after A→B→A')
      assert.equal(await select('B').count(), 0)
      const pendingPageB = await act('list', () => proof('render', { currentUrl: pageB }))
      const returnToA = await act('list', () => proof('render', { currentUrl: pageA }))
      await complete(returnToA.index, { data: { overview: onA() } })
      await complete(pendingPageB.index, { reject: 'old page overview failed' })
      assert.equal(await page.getByRole('alert').count(), 0)

      const currentB = await act('list', () => proof('render', { currentUrl: pageB }))
      await complete(currentB.index, { data: { overview: overview(pageB, ['B'], records) } })
      const failedOverview = await act('list', () => button('common.refresh').click())
      await complete(failedOverview.index, { reject: 'current overview failed' })
      await page.getByRole('alert').filter({ hasText: 'current overview failed' }).waitFor()
      assert.equal(
        await page.getByText('browser.userScriptsCurrentSiteEmpty', { exact: true }).count(),
        0
      )
      const retryOverview = await act('list', () => button('common.refresh').click())
      await complete(retryOverview.index, { data: { overview: overview(pageB, ['B'], records) } })
      await create()
      await field('Name').fill('Cross-page new script')
      await field('Matches').fill('<all_urls>')
      await page.getByText('browser.userScriptsEditorRisk', { exact: true }).waitFor()
      await field('Matches').fill('https://b.example.test/*')
      await field('Source').fill('window.cross = 1;\n')
      const crossSave = await act('create', () => button('common.save').click())
      const returnPageA = await act('list', () => proof('render', { currentUrl: pageA }))
      await complete(returnPageA.index, { data: { overview: onA() } })
      await field('Source').fill('window.cross = 2;\n')
      const cross = script('cross', {
        name: 'Cross-page new script',
        match: ['https://b.example.test/*'],
      })
      records = [...records, cross]
      const beforeWrite = (await snapshot()).requests.length
      await complete(crossSave.index, {
        data: { overview: overview(pageB, ['B', 'cross'], records), script: cross },
      })
      const currentPageRead = await callAfter(beforeWrite, 'list')
      assert.equal(currentPageRead.pageUrl, pageA)
      await complete(currentPageRead.index, { data: { overview: overview(pageA, ['A'], records) } })
      assert.equal(await field('Source').inputValue(), 'window.cross = 2;\n')
      assert.equal(
        await select('B').count(),
        0,
        'old write cannot relabel its page B matches as page A'
      )
      const crossUpdate = await act('update', () => button('common.save').click())
      assert.equal(
        crossUpdate.input.id,
        'cross',
        'a successful create keeps its id across URL scope refresh'
      )
      await complete(crossUpdate.index, {
        data: { overview: overview(pageA, ['A'], records), script: cross },
      })
      assert.equal(
        await button('browser.userScriptsRunNow').isDisabled(),
        true,
        'Main marks this script unmatched on page A'
      )

      const importing = await act('create', () =>
        page.getByLabel('browser.userScriptsImport', { exact: true }).setInputFiles({
          name: 'imported.js',
          mimeType: 'text/javascript',
          buffer: Buffer.from('window.imported = true;\n'),
        })
      )
      assert.equal(importing.input.script.enabled, false)
      assert.equal(importing.input.script.source, 'user-import')
      const imported = script('imported', {
        name: 'imported',
        enabled: false,
        source: 'user-import',
      })
      records = [...records, imported]
      await complete(importing.index, {
        data: { overview: overview(pageA, ['A', 'imported'], records), script: imported },
      })
      await proof('unmount')
      await page.evaluate(() => Promise.resolve())
      assert.deepEqual(errors, [])
    })
  }
)

test(
  'user script read and refresh owners change only when React commits the page',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.userScriptProof)
      const proof = (method, value) =>
        page.evaluate(({ method, value }) => window.userScriptProof[method](value), {
          method,
          value,
        })
      const snapshot = () => proof('snapshot')
      const complete = (index, data) =>
        page.evaluate(({ index, data }) => window.userScriptProof.complete(index, { data }), {
          index,
          data,
        })
      const next = async (action, perform) => {
        const start = (await snapshot()).requests.length
        await perform()
        await page.waitForFunction(
          ({ start, action }) =>
            window.userScriptProof
              .snapshot()
              .requests.slice(start)
              .some((request) => request.input.action === action),
          { start, action }
        )
        const requests = (await snapshot()).requests
        const index = requests.findIndex(
          (request, index) => index >= start && request.input.action === action
        )
        return { ...requests[index], index }
      }
      const settled = async (label) => {
        await page.waitForFunction(
          (label) => window.userScriptProof.snapshot().operations[label]?.status !== 'pending',
          label
        )
        return (await snapshot()).operations[label]
      }
      const records = [script('A'), script('B')]
      const onA = { overview: overview(pageA, ['A'], records) }
      const onB = { overview: overview(pageB, ['B'], records) }
      const draft = {
        id: 'A',
        name: 'Script A',
        description: '',
        version: '1.0.0',
        enabled: true,
        origin: 'user',
        matches: ['https://a.example.test/*'],
        excludeMatches: [],
        runAt: 'document-idle',
        world: 'isolated',
        source: 'window.A = 1;\n',
      }

      await proof('mount', { mode: 'controller', strict: true })
      await page.waitForFunction(() => window.userScriptProof.snapshot().requests.length === 2)
      await complete(1, onA)
      await page.waitForFunction(() => !window.userScriptProof.snapshot().controller.isLoading)
      await complete(0, {
        overview: overview(pageA, ['A'], [script('A', { name: 'obsolete initial A' }), records[1]]),
      })
      assert.equal(
        (await snapshot()).controller.overview.scripts[0].name,
        'Script A',
        'StrictMode cleanup invalidates its first read'
      )
      await proof('capture', 'A')

      const activeRead = await next('list', () =>
        proof('call', { label: 'read-A', method: 'refresh' })
      )
      await proof('transition', { currentUrl: pageB, suspend: true })
      await page.waitForFunction(() =>
        window.userScriptProof.snapshot().suspendedRenders.includes('https://b.example.test/two')
      )
      await complete(activeRead.index, onA)
      await page.waitForFunction(() => !window.userScriptProof.snapshot().controller.isLoading)
      assert.equal(
        (await snapshot()).controller.overview.currentUrl,
        pageA,
        'a render-only B cannot revoke the committed A read'
      )
      await proof('render', { currentUrl: pageA, suspend: false })

      const activeWrite = await next('update', () =>
        proof('call', { label: 'write-A', method: 'saveScript', args: [draft] })
      )
      const attempts = (await snapshot()).suspendedRenders.length
      await proof('transition', { currentUrl: pageB, suspend: true })
      await page.waitForFunction(
        (attempts) => window.userScriptProof.snapshot().suspendedRenders.length > attempts,
        attempts
      )
      const requestCount = (await snapshot()).requests.length
      await complete(activeWrite.index, { ...onA, script: records[0] })
      assert.deepEqual(await settled('write-A'), { status: 'fulfilled', value: 'A' })
      assert.equal(
        (await snapshot()).requests.length,
        requestCount,
        'write success must not invoke a refresh callback installed by an uncommitted B render'
      )
      assert.equal((await snapshot()).controller.overview.currentUrl, pageA)
      await proof('render', { currentUrl: pageA, suspend: false })

      const changingWrite = await next('update', () =>
        proof('call', { label: 'write-before-B', method: 'saveScript', args: [draft] })
      )
      const committedB = await next('list', () => proof('render', { currentUrl: pageB }))
      await complete(committedB.index, onB)
      const beforeWrite = (await snapshot()).requests.length
      await complete(changingWrite.index, { ...onA, script: records[0] })
      await page.waitForFunction(
        (count) => window.userScriptProof.snapshot().requests.length > count,
        beforeWrite
      )
      const refreshedB = (await snapshot()).requests[beforeWrite]
      assert.equal(refreshedB.input.action, 'list')
      assert.equal(
        refreshedB.pageUrl,
        pageB,
        'a completed old-page write refreshes the actual committed page'
      )
      await complete(beforeWrite, onB)
      assert.deepEqual(await settled('write-before-B'), { status: 'fulfilled', value: 'A' })
      const beforeStaleRead = (await snapshot()).requests.length
      await proof('call', {
        label: 'stale-read',
        method: 'loadScriptDraft',
        args: ['A'],
        from: 'A',
      })
      assert.equal((await settled('stale-read')).code, 'EXECUTION_ABORTED')
      await proof('call', { label: 'stale-refresh', method: 'refresh', from: 'A' })
      assert.equal((await settled('stale-refresh')).status, 'fulfilled')
      assert.equal(
        (await snapshot()).requests.length,
        beforeStaleRead,
        'old read/refresh callbacks cannot reacquire IO on B'
      )

      await proof('capture', 'B')
      const closingWrite = await next('update', () =>
        proof('call', { label: 'write-before-close', method: 'saveScript', args: [draft] })
      )
      await proof('unmount')
      const beforeClosedRead = (await snapshot()).requests.length
      await proof('call', {
        label: 'closed-read',
        method: 'loadScriptDraft',
        args: ['B'],
        from: 'B',
      })
      assert.equal((await settled('closed-read')).code, 'EXECUTION_ABORTED')
      await complete(closingWrite.index, { ...onB, script: records[0] })
      assert.deepEqual(
        await settled('write-before-close'),
        { status: 'fulfilled', value: 'A' },
        'already admitted writes retain their real successful id after close'
      )
      assert.equal(
        (await snapshot()).requests.length,
        beforeClosedRead,
        'closed panes do not start another read or refresh'
      )
      await page.evaluate(() => Promise.resolve())
      assert.deepEqual(errors, [])
    })
  }
)
