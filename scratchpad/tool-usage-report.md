# 工具使用分析

范围: 2026-07-03 18:23 → 2026-07-05 22:47 · 53 会话 · 生成于 2026-07-06 16:54

## 全局

调用 **526** · 成功 **506** · 失败 **20** · 未完成 0 · 成功率 **96.2%**

## 按工作区

| 工作区 | 会话 | 调用 | 成功 | 失败 | 未完成 | 成功率 |
|--------|-----:|-----:|-----:|-----:|-------:|-------:|
| project | 37 | 366 | 361 | 5 | 0 | 98.6% |
| browser | 10 | 117 | 103 | 14 | 0 | 88.0% |
| system | 6 | 43 | 42 | 1 | 0 | 97.7% |

## 按模型（实际运行的底层模型）

| 模型 | 会话 | 调用 | 成功 | 失败 | 成功率 |
|------|-----:|-----:|-----:|-----:|-------:|
| deepseek/deepseek-v4-pro | 52 | 517 | 497 | 20 | 96.1% |
| mixed | 1 | 9 | 9 | 0 | 100.0% |

## 按工具

| 工具 | 调用 | 成功 | 失败 | 未完成 | 成功率 | P50 | P95 |
|------|-----:|-----:|-----:|-------:|-------:|----:|----:|
| ws_read | 92 | 92 | 0 | 0 | 100.0% | 1ms | 142ms |
| ws_edit | 75 | 72 | 3 | 0 | 96.0% | 49ms | 583ms |
| ws_run_command | 75 | 74 | 1 | 0 | 98.7% | 108ms | 771ms |
| recall_context | 43 | 43 | 0 | 0 | 100.0% | 1ms | 44ms |
| ws_list_files | 34 | 34 | 0 | 0 | 100.0% | 126ms | 640ms |
| tool_map | 32 | 32 | 0 | 0 | 100.0% | 45ms | 153ms |
| tool_replace | 29 | 29 | 0 | 0 | 100.0% | 1ms | 61ms |
| workspace_roots | 26 | 26 | 0 | 0 | 100.0% | 101ms | 189ms |
| browser_performance | 18 | 9 | 9 | 0 | 50.0% | 1ms | 8.0s |
| browser_act | 15 | 11 | 4 | 0 | 73.3% | 1ms | 30.1s |
| dispatch_agent | 13 | 13 | 0 | 0 | 100.0% | 3ms | 45.7s |
| ws_search | 8 | 8 | 0 | 0 | 100.0% | 64ms | 112ms |
| update_goal | 6 | 5 | 1 | 0 | 83.3% | 2ms | 7.5s |
| ws_file_stat | 4 | 4 | 0 | 0 | 100.0% | 5ms | 172ms |
| browser_get_page_state | 4 | 4 | 0 | 0 | 100.0% | 3ms | 8.0s |
| read | 4 | 4 | 0 | 0 | 100.0% | 3ms | 105ms |
| auto_verify | 3 | 3 | 0 | 0 | 100.0% | 1.1s | 1.3s |
| browser_export_page | 3 | 2 | 1 | 0 | 66.7% | 1ms | 48ms |
| browser_inspect_page | 2 | 2 | 0 | 0 | 100.0% | 53ms | 53ms |
| browser_capture_screenshot | 2 | 2 | 0 | 0 | 100.0% | 5.7s | 5.7s |
| browser_screencast | 2 | 2 | 0 | 0 | 100.0% | 190ms | 190ms |
| browser_extract | 2 | 2 | 0 | 0 | 100.0% | 1ms | 1ms |
| distill_context | 2 | 2 | 0 | 0 | 100.0% | 1ms | 1ms |
| ps | 1 | 1 | 0 | 0 | 100.0% | 190ms | 190ms |
| visualize_read_me | 1 | 1 | 0 | 0 | 100.0% | 3ms | 3ms |
| get_system_overview | 1 | 1 | 0 | 0 | 100.0% | 479ms | 479ms |
| save_memory | 1 | 1 | 0 | 0 | 100.0% | 1.2s | 1.2s |
| create_goal | 1 | 1 | 0 | 0 | 100.0% | 1.1s | 1.1s |
| show_widget | 1 | 1 | 0 | 0 | 100.0% | 1.0s | 1.0s |
| search_memories | 1 | 1 | 0 | 0 | 100.0% | 7.6s | 7.6s |
| browser_list_network_events | 1 | 1 | 0 | 0 | 100.0% | 1ms | 1ms |
| browser_list_console_events | 1 | 1 | 0 | 0 | 100.0% | 1ms | 1ms |
| browser_list_page_errors | 1 | 1 | 0 | 0 | 100.0% | 0ms | 0ms |
| ws_symbols | 1 | 1 | 0 | 0 | 100.0% | 2ms | 2ms |
| git_status | 1 | 1 | 0 | 0 | 100.0% | 6ms | 6ms |
| git_diff | 1 | 1 | 0 | 0 | 100.0% | 1ms | 1ms |
| show_user_action_cards | 1 | 1 | 0 | 0 | 100.0% | 12.0s | 12.0s |
| browser_evaluate_script | 1 | 1 | 0 | 0 | 100.0% | 1ms | 1ms |
| browser_read_page_storage | 1 | 1 | 0 | 0 | 100.0% | 1ms | 1ms |
| browser_capture_region | 1 | 1 | 0 | 0 | 100.0% | 8.0s | 8.0s |
| get_browser_site_context | 1 | 1 | 0 | 0 | 100.0% | 2ms | 2ms |
| get_browser_workspace_manifest | 1 | 1 | 0 | 0 | 100.0% | 1ms | 1ms |
| browser_query_elements | 1 | 1 | 0 | 0 | 100.0% | 2ms | 2ms |
| browser_list_page_targets | 1 | 1 | 0 | 0 | 100.0% | 1ms | 1ms |
| browser_get_page_diagnostics | 1 | 1 | 0 | 0 | 100.0% | 2ms | 2ms |
| ask_user | 1 | 1 | 0 | 0 | 100.0% | 43.2s | 43.2s |
| list | 1 | 1 | 0 | 0 | 100.0% | 12ms | 12ms |
| grep | 1 | 1 | 0 | 0 | 100.0% | 10ms | 10ms |
| bash | 1 | 1 | 0 | 0 | 100.0% | 9ms | 9ms |
| write | 1 | 1 | 0 | 0 | 100.0% | 3ms | 3ms |
| edit | 1 | 1 | 0 | 0 | 100.0% | 3ms | 3ms |
| ws_diff | 1 | 1 | 0 | 0 | 100.0% | 2ms | 2ms |
| ws_rollback | 1 | 1 | 0 | 0 | 100.0% | 2ms | 2ms |
| code_graph | 1 | 0 | 1 | 0 | 0.0% | 108ms | 108ms |
| search_replace_in_files | 1 | 1 | 0 | 0 | 100.0% | 3ms | 3ms |

## 失败明细（开发者重点）

| 次数 | 工具 | 归一化失败原因 | 样例 |
|-----:|------|----------------|------|
| 3 | browser_act | 环境模拟仅支持外部 CDP 浏览器。 | smoke-net-1 @2026-07-03 20:23 |
| 3 | ws_edit | Tool arguments validation failed for <str>. If the argument JSON looks incomplete (cut off mid-field), the model stream may have been trunca | selftest-todo-2 @2026-07-04 13:03 |
| 2 | browser_performance | insight 不存在：LCPBreakdown。可用值： | e2e-br-perf-1 @2026-07-03 18:30 |
| 1 | update_goal | Full steps updates cannot newly complete goal steps without complete_step. Use complete_step first for: <str>, <str>, <str>. | sysres-1783257373 @2026-07-05 21:17 |
| 1 | browser_act | 网络控制仅支持外部 CDP 浏览器。 | smoke-net-1 @2026-07-03 20:23 |
| 1 | browser_performance | insight 不存在：DocumentLatency。可用值： | e2e-br-perf-1 @2026-07-03 18:30 |
| 1 | browser_performance | insight 不存在：LCPPhases。可用值： | e2e-br-perf-1 @2026-07-03 18:31 |
| 1 | browser_performance | insight 不存在：RenderBlocking。可用值： | e2e-br-perf-1 @2026-07-03 18:31 |
| 1 | browser_performance | insight 不存在：ThirdParties。可用值： | e2e-br-perf-1 @2026-07-03 18:32 |
| 1 | browser_performance | insight 不存在：CLSCulprits。可用值： | e2e-br-perf-1 @2026-07-03 18:32 |
| 1 | browser_performance | insight 不存在：DOMSize。可用值： | e2e-br-perf-1 @2026-07-03 18:33 |
| 1 | browser_performance | insight 不存在：LCP。可用值： | e2e-br-perf-1 @2026-07-03 18:33 |
| 1 | ws_run_command | 已拦截重复验证：同一轮改动后已经成功运行过相同的验证步骤。 | selftest-todo-4 @2026-07-04 13:22 |
| 1 | browser_export_page | 浏览器工作区文件已存在。 | smoke-extract-1 @2026-07-03 20:15 |
| 1 | code_graph | 代码智能仅在 Workbench 完成项目 AI 索引后可用。 | projcode-1783258142 @2026-07-05 21:29 |

## 会话明细（按最近更新，最多 40 条）

| 时间 | 工作区 | 任务 | 调用 | 失败 | 模型 |
|------|--------|------|-----:|-----:|------|
| 2026-07-06 14:47 | system | Workspace | 17 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | browser | www.wikipedia.org | 22 | 9 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | browser | www.wikipedia.org | 23 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | system | Workspace | 1 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-selftest-todo | 28 | 1 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-reverify | 24 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-selftest-todo4 | 19 | 1 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-selftest-todo2 | 13 | 1 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-selfcorrect | 14 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-risk | 13 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-read | 14 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-stress-heavy | 25 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | browser | www.wikipedia.org | 13 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-ask | 10 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | system | Workspace | 16 | 1 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-uicheck | 7 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-demo-todo | 12 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | browser | httpbin.org | 10 | 4 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-selftest-todo5 | 17 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | browser | en.wikipedia.org | 11 | 1 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | browser | news.ycombinator.com | 15 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | proj-verify | 10 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-selftest-todo3 | 11 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | proj-verify | 11 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-stress-edge | 9 | 0 | auto, deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | browser | www.wikipedia.org | 8 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | browser | example.com | 8 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-dedup | 6 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-capcheck | 9 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-demo-todo2 | 14 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-demo-todo3 | 7 | 1 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-demo-todo4 | 10 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-brickcheck | 12 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-unify | 2 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-brick2 | 12 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-trust | 2 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | ws-verify | 4 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | system | Workspace | 7 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | project | velar-toolclean | 4 | 0 | deepseek/deepseek-v4-pro |
| 2026-07-06 14:47 | system | Workspace | 1 | 0 | deepseek/deepseek-v4-pro |
