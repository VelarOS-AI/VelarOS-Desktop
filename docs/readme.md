# 文档

| 文档                                                                   | 内容                                                        |
| ---------------------------------------------------------------------- | ----------------------------------------------------------- |
| [architecture.md](./architecture.md)                                   | 代码布局、一次发送的主线、空间、主进程、IPC、渲染层、数据根 |
| [development.md](./development.md)                                     | 固定依赖安装、Platform/UI 联调、测试、门禁、验证与提交     |
| [code-standard.md](./code-standard.md)                                 | 代码规范与对应的机械门                                      |
| [release.md](./release.md)                                             | 打包、签名、公证与发布候选                                  |
| [headless-driving.md](./headless-driving.md)                           | 用 velar-hooks 从命令行驱动运行中的应用                     |
| [open-source.md](./open-source.md)                                     | 开源前验收、凭据扫描、历史核查与发布边界                   |
| [product-analytics.md](./product-analytics.md)                         | 产品使用指标的同意机制、采集范围和计量限制                 |
| [evaluation-handoff/readme.md](./evaluation-handoff/readme.md)         | 实际任务评测分析、脱敏数据、修复证据和后续接手方案         |
| [chat-session-persistence.md](./chat-session-persistence.md)           | 会话与 folder 的存储格式、保存与恢复                        |
| [people.md](./people.md)                                               | People 第一版的产品范围、人员与执行视图关系、实现边界       |
| [memory.md](./memory.md)                                               | 普通对话与成员的长期记忆、提供方绑定与故障处理                          |
| [chat-stream-rendering.md](./chat-stream-rendering.md)                 | 流事件从 IPC 到屏幕、收尾与恢复                             |
| [html-artifacts.md](./html-artifacts.md)                               | Widget 与 HTML 沙箱预览、宿主分工与存储读入                 |
| [renderer-stale-chunk-selfheal.md](./renderer-stale-chunk-selfheal.md) | Vite 陈旧 chunk 的自愈                                      |
| [chat-link-protocol.md](./chat-link-protocol.md)                       | 文件与网页链接的解析、展示和打开                            |

新文档只在确有长期价值时才加：写清楚现在是怎样、为什么，不记流水账（历史在 Git 里）。

外部贡献者先读 [仓库首页](../README.md) 和 [贡献指南](../CONTRIBUTING.md)。漏洞报告见 [安全政策](../SECURITY.md)。评测交接是带冻结版本边界的历史证据，不代表当前版本的质量或性能承诺。
