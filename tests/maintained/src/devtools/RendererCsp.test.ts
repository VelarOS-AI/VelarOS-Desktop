import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { rendererBuildCsp, rendererDevCsp } from '../../../../src/devtools/vite/rendererCsp'

/**
 * 生产态 CSP 同时是模型产物沙箱的 CSP（blob: iframe 继承创建者文档的 CSP）。
 * 这里锁的是「出网通道」水位：任何一条裸 `https:` / `http:` 回到 fetch / script / img 上，
 * 都等于给提示词注入重新开了一条把上下文外传的路。
 */
function readDirective(csp: string, directive: string): string[] {
  const entry = csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part === directive || part.startsWith(`${directive} `))
  assert.ok(entry, `CSP 缺少 ${directive}`)
  return entry.split(/\s+/u).slice(1)
}

describe('renderer CSP', () => {
  test('生产态禁止制品直连任意外部 origin', () => {
    assert.deepEqual(readDirective(rendererBuildCsp, 'connect-src'), ["'self'"])
  })

  test('生产态的远程脚本 / 样式 / 图片只认具名来源，没有裸 scheme 通配', () => {
    for (const directive of ['script-src', 'style-src', 'img-src', 'font-src', 'default-src']) {
      const sources = readDirective(rendererBuildCsp, directive)
      assert.ok(
        !sources.includes('https:') && !sources.includes('http:'),
        `${directive} 不得出现裸 https:/http: 通配，实际为 ${sources.join(' ')}`
      )
      for (const source of sources) {
        assert.ok(
          !source.startsWith('http://'),
          `${directive} 的外部来源必须走 https，实际为 ${source}`
        )
      }
    }
  })

  test('两态都保留既有的基础加固项', () => {
    for (const csp of [rendererBuildCsp, rendererDevCsp]) {
      assert.deepEqual(readDirective(csp, 'object-src'), ["'none'"])
      assert.deepEqual(readDirective(csp, 'base-uri'), ["'self'"])
      assert.deepEqual(readDirective(csp, 'frame-ancestors'), ["'none'"])
      assert.deepEqual(readDirective(csp, 'form-action'), ["'self'"])
    }
  })

  test('开发态仍放行 HMR 所需的 ws 回源', () => {
    const sources = readDirective(rendererDevCsp, 'connect-src')
    assert.ok(sources.includes("'self'"))
    assert.ok(sources.includes('ws:'))
  })
})
