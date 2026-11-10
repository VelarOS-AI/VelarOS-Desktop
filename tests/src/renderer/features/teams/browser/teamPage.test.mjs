// 用途：单个真实浏览器场景验证团队导航、创建、成员、任务派发与验收展示；不模拟模型。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/teams/browser/index.html'
const screenshotDirectory = fileURLToPath(
  new URL('../../../../../../scratchpad/team-ui-proof/', import.meta.url)
)
const boundaryModules = {
  '@/ipc': `
    const call = (kind, request) => Promise.resolve(window.teamUiProof.invoke(kind, request));
    const subscribe = (kind, listener) => window.teamUiProof.subscribe(kind, listener);
    export const rendererIpcAvailable = true;
    export const rendererIpc = {
      people: { getPeopleCatalog: () => call('people.catalog'), createPerson: request => call('people.create', request), onPeopleChanged: listener => subscribe('people', listener) },
      teams: { catalog: () => call('teams.catalog'), create: request => call('teams.create', request), addMember: request => call('teams.addMember', request), createTask: request => call('teams.createTask', request), dispatchTask: request => call('teams.dispatchTask', request), reviewTask: request => call('teams.reviewTask', request), onChanged: listener => subscribe('teams', listener) },
      app: { account: { onCloudAccountSnapshotChanged: listener => subscribe('account', listener), onCloudAccountSessionInvalidated: listener => subscribe('invalidated', listener) } },
      system: { pickDirectory: () => call('directory.pick') },
      browser: { enterBrowserSite: (sessionId, url) => call('browser.enter', { sessionId, url }) },
    };
  `,
  '@/runtime/account/CloudAccountContext': `export function useCloudAccount() { return { state: { status: 'ready', snapshot: { account: { id: 'team-browser-account' } } } } }`,
  '@/features/workbench/ExecutionWorkbench': `
    import { createElement } from 'react';
    import { getDisplayedChatSession, useChatStore } from '@/hooks/chat/runtime/models/chatStore';
    import { ExecutionResourcesControl } from '@/features/people/ExecutionResourcesControl';
    export function ExecutionWorkbench() {
      const session = useChatStore(getDisplayedChatSession);
      return createElement('section', { 'data-testid': 'execution-workspace', 'data-session-id': session.id }, createElement('h2', {}, 'Execution workspace'), createElement(ExecutionResourcesControl, { sessionId: session.id }));
    }
  `,
}

test(
  'Teams UI creates a Leader and team, adds a member, dispatches work, and reviews the backend result',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser(
      { fixturePath, boundaryModules, plugins: [tailwindcss()] },
      async ({ page, url, errors }) => {
        await page.setViewportSize({ width: 1440, height: 1000 })
        await page.goto(url)
        const navigation = page.getByRole('navigation', { name: 'Primary navigation' })
        for (const name of ['Teams', 'Workspaces', 'People'])
          assert(await navigation.getByRole('button', { name, exact: true }).isVisible())
        await page.getByRole('button', { name: 'Create team', exact: true }).click()
        const creation = page.getByRole('dialog', { name: 'Create team' })
        await creation.getByLabel('Team name', { exact: true }).fill('Atlas product team')
        assert(
          await creation
            .getByRole('combobox', { name: 'Team Leader' })
            .getByText('Create a new Team Leader')
            .isVisible()
        )
        await creation.getByRole('button', { name: 'Create team', exact: true }).click()
        await page.getByTestId('execution-workspace').waitFor()
        let proof = await page.evaluate(() => window.teamUiProof.snapshot())
        assert.deepEqual(
          proof.calls
            .filter(({ kind }) => ['people.create', 'teams.create'].includes(kind))
            .map(({ kind }) => kind),
          ['people.create', 'teams.create']
        )
        assert.equal(
          proof.calls.find(({ kind }) => kind === 'people.create').request.templateId,
          'leader'
        )
        assert.equal(
          proof.teams[0].leaderPersonId,
          proof.people.find((person) => person.templateId === 'leader').id
        )
        await page.getByRole('button', { name: 'Files', exact: true }).click()
        proof = await page.evaluate(() => window.teamUiProof.snapshot())
        assert.equal(proof.sessions[0].rootPath, null)
        assert(!proof.calls.some(({ kind }) => kind === 'directory.pick'))
        await page.getByRole('button', { name: 'Open web page', exact: true }).click()
        const browser = page.getByRole('dialog', { name: 'Open web page' })
        await browser.getByRole('textbox', { name: 'Web address' }).fill('https://example.com/')
        await browser.getByRole('button', { name: 'Open', exact: true }).click()
        await browser.waitFor({ state: 'hidden' })
        proof = await page.evaluate(() => window.teamUiProof.snapshot())
        assert(proof.calls.some(({ kind }) => kind === 'browser.enter'))
        assert.equal(proof.sessions[0].rootPath, null)
        assert.equal(proof.sessions[0].space, 'system')

        await page.getByRole('tab', { name: 'Members', exact: true }).click()
        await page.getByRole('button', { name: 'Add member', exact: true }).click()
        const member = page.getByRole('dialog', { name: 'Add member' })
        await member.getByLabel('Responsibility', { exact: true }).fill('Implement the dashboard')
        await member.getByRole('button', { name: 'Add member', exact: true }).click()
        await member.waitFor({ state: 'hidden' })
        await page.getByText('Jordan Engineer', { exact: true }).waitFor()
        await mkdir(screenshotDirectory, { recursive: true })
        await page.screenshot({ path: join(screenshotDirectory, 'members.png'), fullPage: true })

        await page.getByRole('tab', { name: 'Tasks', exact: true }).click()
        await page.getByRole('button', { name: 'Create task', exact: true }).click()
        const task = page.getByRole('dialog', { name: 'Create task' })
        await task.getByLabel('Task name', { exact: true }).fill('Build dashboard')
        await task
          .getByLabel('Task description', { exact: true })
          .fill('Implement the dashboard view.')
        await task
          .getByLabel('Acceptance criteria', { exact: true })
          .fill('The dashboard passes focused checks.')
        await task.getByRole('combobox', { name: 'Assignee', exact: true }).click()
        await page.getByRole('option', { name: 'Jordan Engineer', exact: true }).click()
        await task.getByRole('button', { name: 'Create task', exact: true }).click()
        await task.waitFor({ state: 'hidden' })
        await page.getByRole('button', { name: 'Dispatch task', exact: true }).click()
        await page.getByTestId('execution-workspace').waitFor()
        proof = await page.evaluate(() => window.teamUiProof.snapshot())
        assert.equal(proof.selection.sessionId, proof.teams[0].tasks[0].dispatches[0].sessionId)
        assert.equal(proof.sessions.length, 2)
        assert(proof.sessions.every((session) => session.folderId === null))

        await page.getByRole('tab', { name: 'Tasks', exact: true }).click()
        await page.evaluate(() => window.teamUiProof.publishTaskResult())
        await page.getByText('In review', { exact: true }).first().waitFor()
        await page
          .getByText('Implemented dashboard with passing checks.', { exact: true })
          .waitFor()
        assert(await page.getByText('/work/dashboard.tsx', { exact: true }).isVisible())
        await page
          .getByLabel('Review notes', { exact: true })
          .fill('Verified the delivery against the criteria.')
        await page.getByRole('button', { name: 'Accept result', exact: true }).click()
        await page.getByText('Accepted', { exact: true }).first().waitFor()
        await page.screenshot({
          path: join(screenshotDirectory, 'task-accepted.png'),
          fullPage: true,
        })
        proof = await page.evaluate(() => window.teamUiProof.snapshot())
        assert.equal(proof.teams[0].tasks[0].phase, 'accepted')
        assert.equal(
          proof.calls.find(({ kind }) => kind === 'teams.reviewTask').request.decision,
          'accept'
        )
        await navigation.getByRole('button', { name: 'Workspaces', exact: true }).click()
        await page.getByRole('heading', { name: 'Workspace entry' }).waitFor()
        await navigation.getByRole('button', { name: 'Teams', exact: true }).click()
        await page.getByText('Atlas product team', { exact: true }).waitFor()
        assert.deepEqual((await page.evaluate(() => window.teamUiProof.snapshot())).unhandled, [])
        assert.deepEqual(errors, [])
      }
    )
  }
)
