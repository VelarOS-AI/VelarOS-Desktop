# 文档

| 文档                                                                   | 内容                                                        |
| ---------------------------------------------------------------------- | ----------------------------------------------------------- |
| [architecture.md](./architecture.md)                                   | 代码布局、一次发送的主线、空间、主进程、IPC、渲染层、数据根 |
| [development.md](./development.md)                                     | 链接 Platform、日常命令、测试、门禁、验证与提交             |
| [code-standard.md](./code-standard.md)                                 | 代码规范与对应的机械门                                      |
| [release.md](./release.md)                                             | 打包、签名、公证与发布候选                                  |
| [headless-driving.md](./headless-driving.md)                           | 用 velar-hooks 从命令行驱动运行中的应用                     |
| [chat-session-persistence.md](./chat-session-persistence.md)           | 会话与 folder 的存储格式、保存与恢复                        |
| [chat-stream-rendering.md](./chat-stream-rendering.md)                 | 流式正文的串行揭示（起搏器）                                |
| [html-artifact-streaming.md](./html-artifact-streaming.md)             | HTML 制品的流式渲染                                         |
| [renderer-stale-chunk-selfheal.md](./renderer-stale-chunk-selfheal.md) | Vite 陈旧 chunk 的自愈                                      |
| [platform-cutover.md](./platform-cutover.md)                           | 断开旧包、逐域接回当前 Platform 的记录与已知问题            |

新文档只在确有长期价值时才加：写清楚现在是怎样、为什么，不记流水账（历史在 Git 里）。
