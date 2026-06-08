import { structureToolDescriptionsForCategory } from '@velaros/core/utils/ToolDescription'

import { browserArtifactTools } from './Artifacts.tool'
import { browserEventTools } from './Events.tool'
import { browserExtractionTools } from './Extraction.tool'
import { browserExportTools } from './Export.tool'
import { browserInspectionTools } from './Inspection.tool'
import { browserInteractionTools } from './Interaction.tool'
import { browserPageDataTools } from './PageData.tool'
import { browserRecipeTools } from './Recipe.tool'
import { browserSessionTools } from './Sessions.tool'
import { browserFetchTools } from './Fetch.tool'
import { browserUploadTools } from './Upload.tool'

/**
 * Browser Use 工具集合。
 *
 * 这里把 session、检查、交互、页面数据抽取、artifact 和 recipe 工具整合成
 * browser 类别的公开工具名。具体实现分散在本包的相邻模块中。
 */
const rawBrowserTools = {
  /** 进入/退出 browser site 模式。 */
  enter_browser_site: browserSessionTools.enter_browser_site,
  leave_browser_site: browserSessionTools.leave_browser_site,
  /** 页面状态和窗口显示控制。 */
  browser_get_page_state: browserInspectionTools.browser_get_page_state,
  browser_show_page: browserSessionTools.browser_show_page,
  browser_hide_page: browserSessionTools.browser_hide_page,
  /** 当前站点上下文与私有工作区 manifest。 */
  get_browser_site_context: browserSessionTools.get_browser_site_context,
  get_browser_workspace_manifest: browserSessionTools.get_browser_workspace_manifest,
  /** 页面结构检查和截图。 */
  browser_inspect_page: browserInspectionTools.browser_inspect_page,
  browser_capture_screenshot: browserInspectionTools.browser_capture_screenshot,
  /** 页面交互动作。 */
  browser_perform_target_action: browserInteractionTools.browser_perform_target_action,
  browser_navigate_page: browserInteractionTools.browser_navigate_page,
  browser_scroll_page: browserInteractionTools.browser_scroll_page,
  browser_query_elements: browserInspectionTools.browser_query_elements,
  browser_get_page_diagnostics: browserInspectionTools.browser_get_page_diagnostics,
  /** 精确查询元素视口坐标，用于坐标点击前定位。 */
  browser_get_element_bounds: browserInspectionTools.browser_get_element_bounds,
  browser_type_text: browserInteractionTools.browser_type_text,
  browser_press_key: browserInteractionTools.browser_press_key,
  browser_move_mouse: browserInteractionTools.browser_move_mouse,
  browser_click_coordinates: browserInteractionTools.browser_click_coordinates,
  browser_wait_for_selector: browserInteractionTools.browser_wait_for_selector,
  browser_set_viewport: browserInteractionTools.browser_set_viewport,
  browser_set_page_zoom: browserInteractionTools.browser_set_page_zoom,
  /** 阻塞事件处理与文件上传。 */
  ...browserEventTools,
  ...browserUploadTools,
  ...browserFetchTools,
  /** 页面存储读取、脚本评估和结构化抽取。 */
  browser_read_page_storage: browserPageDataTools.browser_read_page_storage,
  browser_evaluate_script: browserPageDataTools.browser_evaluate_script,
  browser_extract_table: browserExtractionTools.browser_extract_table,
  browser_extract_list: browserExtractionTools.browser_extract_list,
  browser_paginate_extract: browserExtractionTools.browser_paginate_extract,
  browser_extract_page_content: browserExtractionTools.browser_extract_page_content,
  /** WYSIWYG 统一导出入口。 */
  browser_export_page: browserExportTools.browser_export_page,
  browser_capture_region: browserInspectionTools.browser_capture_region,
  /** 展开 artifact/recipe 工具，保持公开工具名由子模块定义。 */
  ...browserArtifactTools,
  ...browserRecipeTools,
}

export const browserTools = structureToolDescriptionsForCategory(rawBrowserTools, 'browser')
