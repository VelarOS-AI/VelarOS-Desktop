# Widget 与 HTML 沙箱预览

模型用 `velaros:widget` 的 `show({ title, code, height?, key? })` 交来一段 HTML 片段或 SVG，聊天里画成一个沙箱 iframe。首次展示时可以为卡片指定 `key`，在同一轮内沿用该键提交校正稿，就会替换原卡片的标题、内容和高度。使用另一个键或省略键会新增卡片。

## 分工

- `@velaros-ai/ui/html-artifacts`（VelarOS-UI 仓 `src/html-artifacts/`）：沙箱文档、尺寸控制、外链白名单，产品无关。约定与不变量在该目录的 `MODULE.md`、`spec/invariants.md`，以那边为准，这里不抄。
- `@velaros-ai/ui/conversation/html-preview`：预览外壳——工具栏、全屏层、查看源码与下载。
- Desktop：
  - 主进程把 Platform 的 widget 通知（`ConversationWidgetNotice`，标题、代码与高度的上限见 `ConversationWidgetLimits`）随运行消息下发；
  - 渲染层写成 `widget` 块并落盘（`chatStreamConversationState`）；
  - widget 里的 `sendPrompt` 经 `useWidgetPromptBridge` 交给输入框，提交、模式与失败保留由组合器负责。

## 恢复

会话按当前 `widget` 消息合同保存和恢复。退役的 `html-artifact` 块在恢复边界明确拒绝，不转换为其他块；存储错误保留原件，见[会话持久化](chat-session-persistence.md)。

## 验证

经 hook 看 `transcript` 时，块的 `kind` 应为 `widget`；它的字符串字段截到 600 字，判定看 `kind`，不看内容长度。视觉确认用截图。
