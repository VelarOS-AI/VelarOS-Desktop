/**
 * @test-meta
 * title: 浏览器页面显示就绪边界
 * summary: 渲染层 · 浏览器工作区显示就绪可以提前收起遮罩，但主进程页面加载完成语义保持严格。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')
const RepoDir = resolve(RendererDir, '../../..')

test('browser stage separates visible-ready masking from strict runtime load completion', () => {
  const stageSource = readFileSync(
    resolve(RendererDir, 'hooks/chat/browser/useBrowserPageStage.ts'),
    'utf8'
  )
  const waiterSource = readFileSync(
    resolve(RepoDir, 'packages/browser-runtime/src/BrowserPageWaiter.ts'),
    'utf8'
  )
  const loadUrlSource = waiterSource.slice(
    waiterSource.indexOf('  public loadUrl('),
    waiterSource.indexOf('  /** 点击/填充等动作后等待页面可能发生的导航或短暂稳定窗口。 */')
  )
  const stopLoadingHandler = stageSource.match(
    /const handleWebviewStopLoading = \(\): void => \{(?<body>[\s\S]*?)\n {4}\}/u
  )?.groups?.body

  assert.match(stageSource, /const endPagePresentingLatest = useLatest\(endPagePresenting\)/u)
  assert.match(
    stageSource,
    /const \[visibleReadyNavigationUrl, setVisibleReadyNavigationUrl\] = useState<Nullable<string>>\(null\)/u
  )
  assert.match(
    stageSource,
    /const shouldMaskTargetPending =[\s\S]*?!isTargetVisiblyReady/u
  )
  assert.match(
    stageSource,
    /const isTargetVisiblyReadyLatest = useLatest\(isTargetVisiblyReady\)/u
  )
  assert.match(
    stageSource,
    /!\s*isTargetVisiblyReadyLatest\.current/u
  )
  assert.match(
    stageSource,
    /const markBrowserPagePresentationReady = useMemoizedFn\(\(\): void => \{[\s\S]*?setVisibleReadyNavigationUrl\(targetUrl\)[\s\S]*?endPagePresentingLatest\.current\(\)[\s\S]*?endWebviewLoadingLatest\.current\(\)[\s\S]*?\n {2}\}\)/u
  )
  assert.match(
    stageSource,
    /const handleWebviewPresentationReady = \(\): void => \{[\s\S]*?markBrowserPagePresentationReady\(\)[\s\S]*?\n {4}\}/u
  )
  assert.match(
    stageSource,
    /webview\?\.addEventListener\('dom-ready', handleWebviewPresentationReady\)/u
  )
  assert.match(
    stageSource,
    /webview\?\.removeEventListener\('dom-ready', handleWebviewPresentationReady\)/u
  )
  assert.match(stopLoadingHandler ?? '', /endWebviewLoadingLatest\.current\(\)/u)
  assert.match(stopLoadingHandler ?? '', /handleWebviewPresentationReady\(\)/u)
  assert.match(stopLoadingHandler ?? '', /requestAttachBrowserPageLatest\.current\(\)/u)

  assert.match(loadUrlSource, /webContents\.once\('did-finish-load', handleFinish\)/u)
  assert.doesNotMatch(loadUrlSource, /webContents\.once\('dom-ready'/u)
  assert.doesNotMatch(loadUrlSource, /const handleStopLoading = \(\): void => \{\s*resolveOnce\(\)/u)
  assert.match(
    loadUrlSource,
    /const handleStopLoading = \(\): void => \{[\s\S]*?if \(sawNavigationAbort\) \{[\s\S]*?resolveOnce\(\)[\s\S]*?\n {8}\}[\s\S]*?\n {6}\}/u
  )
})
