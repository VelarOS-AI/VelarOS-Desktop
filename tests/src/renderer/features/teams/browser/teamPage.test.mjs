// 用途：验证简历实例化、组建失败重试、团队招募及只读进展，不模拟组织决策。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/teams/browser/index.html'
const screenshotDirectory = process.env.VELAROS_TEST_SCREENSHOT_DIR
const boundaryModules = {
  '@/ipc': `
    const call = (kind, request) => Promise.resolve(window.teamUiProof.invoke(kind, request));
    const subscribe = (kind, listener) => window.teamUiProof.subscribe(kind, listener);
    export const rendererIpcAvailable = true;
    export const rendererIpc = {
      people: { getPeopleCatalog: () => call('people.catalog'), createPerson: request => call('people.create', request), onPeopleChanged: listener => subscribe('people', listener) },
      teams: { catalog: () => call('teams.catalog'), create: request => call('teams.create', request), addMember: request => call('teams.addMember', request), onChanged: listener => subscribe('teams', listener) },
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
      return createElement('section', { 'data-testid': 'execution-workspace', 'data-session-id': session.id }, createElement('h2', {}, '团队工作区'), createElement(ExecutionResourcesControl, { sessionId: session.id }));
    }
  `,
}

test(
  '从简历组建团队并招募独立成员，重试不重复创建负责人，进展只读展示',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser(
      { fixturePath, boundaryModules, plugins: [tailwindcss()] },
      async ({ page, url, errors }) => {
        await page.setViewportSize({ width: 1440, height: 1000 })
        await page.goto(url)
        await page.waitForFunction(() => !!window.teamUiProof)
        const labels = await page.evaluate(() =>
          Object.fromEntries(
            [
              'teams.create',
              'teams.name',
              'teams.leader',
              'teams.defaultName',
              'teams.chooseDirectory',
              'teams.conversation',
              'teams.progress',
              'teams.members',
              'teams.recruitTalent',
              'teams.noTasks',
              'teams.openExecution',
              'teams.back',
              'people.recruitToTeam',
              'people.recruit',
            ].map((key) => [key, window.teamUiProof.message(key)])
          )
        )
        const button = (key) => page.getByRole('button', { name: labels[key], exact: true })
        const capture = async (name) => {
          if (!screenshotDirectory) return
          await mkdir(screenshotDirectory, { recursive: true })
          await page.screenshot({
            path: join(screenshotDirectory, name),
            fullPage: true,
            animations: 'disabled',
          })
        }

        await button('teams.create').click()
        const creation = page.getByRole('dialog', { name: labels['teams.create'], exact: true })
        assert.equal(
          await creation.getByLabel(labels['teams.name'], { exact: true }).inputValue(),
          labels['teams.defaultName']
        )
        assert.equal(
          await creation.getByRole('textbox').count(),
          1,
          '目录不要求手工输入，人员不单独命名'
        )
        await creation.getByRole('combobox', { name: labels['teams.leader'] }).click()
        await page.getByRole('option', { name: /前端工程师/ }).click()
        await creation.getByLabel(labels['teams.name'], { exact: true }).fill('产品团队')
        await creation
          .getByRole('button', { name: labels['teams.chooseDirectory'], exact: true })
          .click()
        await creation.getByText('项目文件夹', { exact: true }).waitFor()
        await capture('01-组建团队.png')
        await page.evaluate(() => window.teamUiProof.rejectTeamCreation())
        await creation.getByRole('button', { name: labels['teams.create'], exact: true }).click()
        await creation.getByRole('alert').filter({ hasText: '团队创建暂未完成' }).waitFor()
        let proof = await page.evaluate(() => window.teamUiProof.snapshot())
        assert.equal(proof.people.length, 1)
        assert.equal(proof.teams.length, 0)
        await creation.getByRole('button', { name: labels['teams.create'], exact: true }).click()
        await page.getByTestId('execution-workspace').waitFor()
        proof = await page.evaluate(() => window.teamUiProof.snapshot())
        assert.equal(
          proof.calls.filter((call) => call.kind === 'people.create').length,
          1,
          '团队创建重试复用已成功创建的负责人'
        )
        assert.equal(proof.teams[0].leaderPersonId, proof.people[0].id)
        assert.equal(proof.people[0].templateId, 'builtin:frontend', '任何简历都可以承担负责人角色')
        assert.equal(proof.teams[0].binding.workspaceRoot, '/work/项目文件夹')
        assert.equal(proof.sessions[0].space, 'system', '负责人会话保持独立工作目录')

        await page.getByRole('tab', { name: labels['teams.members'], exact: true }).click()
        await page.getByRole('heading', { name: '前端工程师', exact: true }).waitFor()
        assert.equal(await page.getByRole('textbox').count(), 0, '成员页不提供管理表单')
        const beforeSync = await page.evaluate(() => window.teamUiProof.snapshot())
        await page.evaluate(() => window.teamUiProof.syncAccount())
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        )
        const afterSync = await page.evaluate(() => window.teamUiProof.snapshot())
        assert.equal(
          afterSync.calls.length,
          beforeSync.calls.length,
          '账号同步不能重读团队与人才目录'
        )
        assert.deepEqual(afterSync.selection, beforeSync.selection)
        assert.equal(
          await page.getByRole('heading', { name: '前端工程师', exact: true }).isVisible(),
          true
        )
        await button('teams.recruitTalent').click()
        await page.getByRole('button', { name: /产品负责人/ }).click()
        const profile = page.getByRole('dialog', { name: '产品负责人', exact: true })
        await profile
          .getByRole('button', { name: labels['people.recruitToTeam'], exact: true })
          .click()
        const recruit = page.getByRole('dialog').filter({
          has: page.getByRole('button', { name: labels['people.recruit'], exact: true }),
        })
        await recruit.getByRole('button', { name: labels['people.recruit'], exact: true }).click()
        const members = page.getByRole('region', { name: labels['teams.members'], exact: true })
        await members.getByRole('heading', { name: '产品负责人', exact: true }).waitFor()
        proof = await page.evaluate(() => window.teamUiProof.snapshot())
        assert.equal(proof.people.length, 2)
        assert.equal(new Set(proof.people.map((person) => person.id)).size, 2)
        assert.equal(proof.teams[0].members.length, 2)
        await capture('02-团队成员.png')

        await page.getByRole('tab', { name: labels['teams.progress'], exact: true }).click()
        await page.getByText(labels['teams.noTasks'], { exact: true }).waitFor()
        await page.evaluate(() => window.teamUiProof.publishTask())
        await page.getByText('实现项目首页', { exact: true }).waitFor()
        await button('teams.openExecution').click()
        await page.getByTestId('execution-workspace').waitFor()
        proof = await page.evaluate(() => window.teamUiProof.snapshot())
        assert.equal(proof.selection.sessionId, proof.teams[0].tasks[0].dispatches[0].sessionId)
        assert(proof.sessions.every((session) => session.folderId === null))
        await page.getByRole('tab', { name: labels['teams.progress'], exact: true }).click()
        await page.evaluate(() => window.teamUiProof.publishTaskResult())
        await page.getByText('首页已实现，关键交互验证通过。', { exact: true }).waitFor()
        await page.getByText('/work/项目文件夹/index.tsx', { exact: true }).waitFor()
        await page.evaluate(() => window.teamUiProof.publishAcceptance())
        await page.getByText('交付符合验收标准。', { exact: true }).waitFor()
        assert.equal(await page.getByRole('textbox').count(), 0, '进展页只读展示执行层组织结果')
        await capture('03-团队进展.png')
        await button('teams.back').click()
        await page.getByText('产品团队', { exact: true }).waitFor()
        proof = await page.evaluate(() => window.teamUiProof.snapshot())
        assert.equal(proof.teams[0].tasks[0].phase, 'accepted')
        assert.deepEqual(proof.unhandled, [])
        assert.deepEqual(errors, [])
      }
    )
  }
)
