import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { VelarHookListSessionsData } from '@velaros/ipc'

import { linkPreviewsToBackgroundPages } from '@main/application/services/BrowserBackgroundPreviews'
import { findSessionTitle } from '@main/domain/rules/InspectionCatalog'

/** 一个能手动开关后台页面的浏览器替身，和记下开关的画中画窗口。 */
function fixture(options: { title?: Nullable<string>; site?: string } = {}) {
  let changed: (sessionId: string, open: boolean) => void = () => undefined
  const calls: string[] = []
  const titles = Promise.withResolvers<Nullable<string>>()
  const shown = Promise.withResolvers<void>()
  const unlink = linkPreviewsToBackgroundPages({
    browser: {
      onBackgroundPreviewChanged: (listener) => {
        changed = listener
        return () => undefined
      },
      getSite: () => (options.site ? { url: options.site, workspaceRoot: '/sites/x' } : null),
    },
    sessionTitle: () => titles.promise,
    windows: {
      show: async (sessionId, title) => {
        calls.push(`show:${sessionId}:${title}`)
        await shown.promise
      },
      close: (sessionId) => calls.push(`close:${sessionId}`),
    },
  })
  return {
    change: (sessionId: string, open: boolean) => changed(sessionId, open),
    calls,
    titles,
    shown,
    unlink,
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

void test('a background page opens a picture-in-picture titled after its session; closing the page closes it', async () => {
  const f = fixture()
  f.change('s1', true)
  f.titles.resolve('书店下单')
  f.shown.resolve()
  await settle()
  f.change('s1', false)
  assert.deepEqual(f.calls, ['show:s1:书店下单', 'close:s1'])
})

void test('without a session title the window is named after the site, or just the browser', async () => {
  const named = fixture({ site: 'https://shop.example.com/books' })
  named.change('s1', true)
  named.titles.resolve(null)
  named.shown.resolve()
  await settle()
  assert.deepEqual(named.calls, ['show:s1:example.com'])

  const bare = fixture()
  bare.change('s2', true)
  bare.titles.resolve(null)
  bare.shown.resolve()
  await settle()
  assert.deepEqual(bare.calls, ['show:s2:浏览器'])
})

void test('a page that closes before its window is up leaves no window behind', async () => {
  // 标题还没查回来就关了：不开
  const early = fixture()
  early.change('s1', true)
  early.change('s1', false)
  early.titles.resolve('任务')
  await settle()
  assert.deepEqual(early.calls, ['close:s1'])

  // 画中画正在开的时候关了：开完关回去
  const late = fixture()
  late.change('s1', true)
  late.titles.resolve('任务')
  await settle()
  late.change('s1', false)
  late.shown.resolve()
  await settle()
  assert.deepEqual(late.calls, ['show:s1:任务', 'close:s1', 'close:s1'])
})

void test('a session title comes from its member, else its conversation', () => {
  const catalog = {
    sessions: [],
    folderCount: 1,
    folders: [
      {
        folderId: 'f1',
        title: '对话标题',
        activeMemberSessionId: 'm1',
        updatedAt: 1,
        archivedAt: null,
        members: [
          {
            sessionId: 'm1',
            space: 'browser',
            workspaceRoot: null,
            title: '成员标题',
            messageCount: 1,
            updatedAt: 1,
          },
          {
            sessionId: 'm2',
            space: 'browser',
            workspaceRoot: null,
            title: '  ',
            messageCount: 1,
            updatedAt: 1,
          },
        ],
      },
    ],
  } satisfies VelarHookListSessionsData
  assert.equal(findSessionTitle(catalog, 'm1'), '成员标题')
  assert.equal(findSessionTitle(catalog, 'm2'), '对话标题')
  assert.equal(findSessionTitle(catalog, 'missing'), null)
})
