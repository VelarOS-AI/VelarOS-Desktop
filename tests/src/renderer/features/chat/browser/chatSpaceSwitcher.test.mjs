import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/chat/browser/index.html'
const boundaryModules = {
  '@/hooks/app/provider/AppConfigProvider': `export function useRendererPreferences() { return { debugFeaturesEnabled: false } }`,
  '@/hooks/workspace/useWorkspaceSpaces': `export function useWorkspaceSpaces() { return [] }`,
  '@/hooks/workspace/useSessionWorkspace': `export function useSessionWorkspace(member) { return window.spaceSwitcherProof.workspace(member) }`,
  '@/i18n/core/I18nContext': `export function useI18n() { return { t: key => key } }`,
  '@/features/shell/contributions/builtinShellContributions': `export function buildChatSpaceDockContributions({items, renderCell}) { return items.map(item => ({ id: item.space, render: () => renderCell(item) })) }`,
  '@/features/shell/contributions/shellContributionRegistry': `export function resolveVisibleShellContributions(items) { return items }`,
  '@/features/shell/contributions/ShellContributionSurfaces': `export function ShellDockContributionCell({contribution}) { return contribution.render() }`,
}

test(
  'real space switcher chooses the target without writing through member A after selection',
  { timeout: 90_000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.spaceSwitcherProof)
      const render = (options) =>
        page.evaluate((value) => window.spaceSwitcherProof.render(value), options)
      const assertCalls = async (expected) => {
        await page.evaluate(() => Promise.resolve())
        assert.equal(
          await page.locator('[data-current-member="A"]').count(),
          1,
          '回调尚未交付新成员render'
        )
        assert.deepEqual(await page.evaluate(() => window.spaceSwitcherProof.calls()), expected)
      }
      const segment = (label) => page.getByRole('button', { name: label, exact: true })

      for (const [space, label, expected] of [
        ['project', 'workspace.systemRoot', { space: 'system' }],
        [
          'project',
          'workspace.browserSite',
          { space: 'browser', url: 'https://target.example.org/', contextId: null },
        ],
        ['browser', 'workspace.projectRoot', { space: 'project', path: '/workspace/new-project' }],
      ]) {
        await render({ space })
        await segment(label).click()
        await assertCalls([{ kind: 'selection', ...expected }])
      }

      await render({ members: true })
      await segment('workspace.browserSite').click()
      await assertCalls([
        {
          kind: 'selection',
          space: 'browser',
          url: 'https://target.example.org/',
          contextId: 'browser-B',
        },
      ])

      for (const [space, label, contextId] of [
        ['project', 'workspace.systemRoot', 'system-B'],
        ['browser', 'workspace.projectRoot', 'project-B'],
        ['project', 'workspace.browserSite', 'browser-B'],
      ]) {
        await render({ space, members: true, genericSelection: true })
        await segment(label).click()
        await assertCalls([{ kind: 'selection', space: 'member', contextId }])
      }

      for (const variant of ['topbar', 'dock']) {
        for (const [kind, label, expected] of [
          ['system', 'System B', { space: 'member', contextId: 'system-B' }],
          ['project', 'Project B', { space: 'member', contextId: 'project-B' }],
          [
            'browser',
            'Browser B',
            { space: 'browser', url: 'https://target.example.org/', contextId: 'browser-B' },
          ],
        ]) {
          await render({ members: true, genericSelection: true, variant })
          const anchor =
            variant === 'dock'
              ? page.locator(`button[data-menu-kind="${kind}"]`)
              : segment('workspace.select')
          await anchor.click()
          await page.getByRole('menuitem', { name: label, exact: true }).click()
          await assertCalls([{ kind: 'selection', ...expected }])
        }
      }

      await render({ members: true })
      await segment('workspace.select').click()
      await page.getByRole('menuitem', { name: 'Project B', exact: true }).click()
      await assertCalls([{ kind: 'selection', space: 'project', path: '/workspace/new-project' }])

      await render({ accepted: false })
      await segment('workspace.browserSite').click()
      await assertCalls([
        {
          kind: 'selection',
          space: 'browser',
          url: 'https://target.example.org/',
          contextId: null,
        },
      ])

      await render({ members: true, emptyBrowser: true })
      await segment('workspace.browserSite').click()
      await assertCalls([
        { kind: 'selection', space: 'browser', url: null, contextId: 'browser-B' },
        { kind: 'ui', action: 'open-start-page' },
      ])

      await render({ members: true, emptyBrowser: true, accepted: false })
      await segment('workspace.browserSite').click()
      await assertCalls([
        { kind: 'selection', space: 'browser', url: null, contextId: 'browser-B' },
      ])

      await render({ readOnly: true })
      assert.equal(await segment('workspace.systemRoot').isDisabled(), true)
      assert.equal(await segment('workspace.browserSite').isDisabled(), true)
      await assertCalls([])
      assert.deepEqual(errors, [])
    })
  }
)
