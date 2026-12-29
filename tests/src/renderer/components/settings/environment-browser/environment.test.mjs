// 用途：安装器不参与计数，详情按可用状态展示；关闭准备、切换语言和窄屏仍可访问。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/components/settings/environment-browser/index.html'
const boundaryModules = {
  '@/hooks/settings/useEnvironmentSettings': `
    import { useState } from 'react'
    export function useEnvironmentSettings() {
      const [enabled, setEnvironment] = useState(true)
      const environment = ['bash','python3','jq','rg','uv','ffmpeg','brew','winget'].map(tool => ({
        tool, available: !['bash','uv','ffmpeg'].includes(tool)
      }))
      return { environment, setup: {enabled}, setEnvironment, updating:false }
    }`,
}
test('environment summary opens independently of the switch', { timeout: 60000 }, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.setViewportSize({ width: 1050, height: 440 })
    await page.goto(url)
    const show = page.getByRole('button', { name: '3/6 已就绪' })
    const toggle = page.getByRole('switch')
    await show.waitFor()
    assert.equal(await page.locator('[data-slot="settings-row"]').count(), 1)
    assert.equal(await page.getByText('jq').count(), 0)
    await show.click()
    const panel = page.getByRole('dialog')
    await panel.waitFor()
    assert.match(await panel.innerText(), /按需准备[\s\S]*Bash[\s\S]*运行命令和脚本/)
    assert.match(await panel.innerText(), /筛选和转换 JSON/)
    assert.doesNotMatch(await panel.innerText(), /homebrew|winget/i)
    assert.match(await panel.innerText(), /按需准备/)
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    await toggle.click()
    await show.click()
    await panel.waitFor()
    assert.doesNotMatch(await panel.innerText(), /按需准备/)
    assert.match(await panel.innerText(), /未检测到/)
    await page.setViewportSize({ width: 350, height: 440 })
    await page.goto(url + '?lang=en-US')
    await page.getByRole('button', { name: '3/6 ready' }).click()
    await panel.waitFor()
    assert.match(await panel.innerText(), /Run commands and scripts/)
    assert.match(await panel.innerText(), /Filter and transform JSON/)
    assert.ok(
      await panel.evaluate(
        (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth
      )
    )
    assert.deepEqual(errors, [])
  })
})
