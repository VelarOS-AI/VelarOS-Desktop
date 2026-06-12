import { BrowserElementQueryScriptBuilder } from './BrowserElementQueryScriptBuilder'
import { BrowserEvaluateScriptBuilder } from './BrowserEvaluateScriptBuilder'
import { BrowserExtractionScriptBuilder } from './BrowserExtractionScriptBuilder'
import { BrowserFileUploadScriptBuilder } from './BrowserFileUploadScriptBuilder'
import { BrowserInspectionScriptBuilder } from './BrowserInspectionScriptBuilder'
import { BrowserMediaSourcesScriptBuilder } from './BrowserMediaSourcesScriptBuilder'
import { BrowserPageScrollScriptBuilder } from './BrowserPageScrollScriptBuilder'
import { BrowserPageStorageScriptBuilder } from './BrowserPageStorageScriptBuilder'
import { BrowserTargetActionScriptBuilder } from './BrowserTargetActionScriptBuilder'
import { BrowserTargetHighlightScriptBuilder } from './BrowserTargetHighlightScriptBuilder'
import { BrowserWaitForSelectorScriptBuilder } from './BrowserWaitForSelectorScriptBuilder'
import type {
  BrowserElementQueryOptions,
  BrowserElementTargetHint,
  BrowserEvaluateScriptOptions,
  BrowserPageScrollOptions,
  BrowserPageStorageOptions,
  BrowserTargetActionOptions,
  BrowserWaitForSelectorOptions,
} from './types'

/**
 * 浏览器页面脚本构造门面。
 *
 * ElectronBrowserRuntime 只依赖这一层，不直接知道每种页面脚本的具体构造类。
 */
class BrowserPageScriptBuilder {
  private readonly elementQueryScriptBuilder = new BrowserElementQueryScriptBuilder()
  private readonly evaluateScriptBuilder = new BrowserEvaluateScriptBuilder()
  private readonly extractionScriptBuilder = new BrowserExtractionScriptBuilder()
  private readonly inspectionScriptBuilder = new BrowserInspectionScriptBuilder()
  private readonly pageScrollScriptBuilder = new BrowserPageScrollScriptBuilder()
  private readonly pageStorageScriptBuilder = new BrowserPageStorageScriptBuilder()
  private readonly targetActionScriptBuilder = new BrowserTargetActionScriptBuilder()
  private readonly targetHighlightScriptBuilder = new BrowserTargetHighlightScriptBuilder()
  private readonly fileUploadScriptBuilder = new BrowserFileUploadScriptBuilder()
  private readonly waitForSelectorScriptBuilder = new BrowserWaitForSelectorScriptBuilder()
  private readonly mediaSourcesScriptBuilder = new BrowserMediaSourcesScriptBuilder()

  public buildInspectionScript(args: {
    includeHtml: boolean
    maxTextChars: number
    maxHtmlChars: number
    maxElements: number
  }): string {
    return this.inspectionScriptBuilder.buildInspectionScript(args)
  }

  public buildTargetActionScript(options: BrowserTargetActionOptions): string {
    return this.targetActionScriptBuilder.buildTargetActionScript(options)
  }

  public buildTargetHighlightScript(input: {
    selector?: Nullable<string>
    label?: Nullable<string>
    durationMs?: number
  }): string {
    return this.targetHighlightScriptBuilder.buildHighlightScript(input)
  }

  public buildTargetHighlightFromTargetScript(
    target: BrowserElementTargetHint,
    label?: string
  ): string {
    return this.targetHighlightScriptBuilder.buildHighlightFromTargetScript(target, label)
  }

  public buildResolveFileInputScript(target: BrowserElementTargetHint): string {
    return this.fileUploadScriptBuilder.buildResolveFileInputScript(target)
  }

  public buildScrollScript(options: BrowserPageScrollOptions): string {
    return this.pageScrollScriptBuilder.buildScrollScript(options)
  }

  public buildElementQueryScript(options: BrowserElementQueryOptions): string {
    return this.elementQueryScriptBuilder.buildElementQueryScript(options)
  }

  public buildWaitForSelectorScript(options: BrowserWaitForSelectorOptions): string {
    return this.waitForSelectorScriptBuilder.buildWaitForSelectorScript(options)
  }

  public buildPageStorageScript(options: BrowserPageStorageOptions): string {
    return this.pageStorageScriptBuilder.buildPageStorageScript(options)
  }

  public buildEvaluateScript(options: BrowserEvaluateScriptOptions): string {
    return this.evaluateScriptBuilder.buildEvaluateScript(options)
  }

  /** D1: 表格提取脚本 — 返回 headers + rows 结构，支持 CSS selector 定位目标表格 */
  public buildTableExtractionScript(args: {
    selector?: string
    maxRows: number
    tableIndex: number
  }): string {
    return this.extractionScriptBuilder.buildTableExtractionScript(args)
  }

  /** D2: 列表提取脚本 — 提取列表项（标题 + 链接 + 描述），支持 CSS selector */
  public buildListExtractionScript(args: { selector?: string; maxItems: number }): string {
    return this.extractionScriptBuilder.buildListExtractionScript(args)
  }

  public buildListMediaSourcesScript(args: {
    limit: number
    includeDataUrls: boolean
    includeBlobUrls: boolean
  }): string {
    return this.mediaSourcesScriptBuilder.buildListMediaSourcesScript(args)
  }

  public buildPageContentExtractionScript(args: {
    format: 'plain' | 'markdown' | 'html'
    selector?: string
    maxChars: number
  }): string {
    return this.extractionScriptBuilder.buildPageContentExtractionScript(args)
  }

  public buildPageResourcesScript(args: { limit: number; includeIframes: boolean }): string {
    return this.extractionScriptBuilder.buildPageResourcesScript(args)
  }
}

export { BrowserPageScriptBuilder }
