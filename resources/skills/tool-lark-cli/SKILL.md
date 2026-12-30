# Lark CLI

搜索飞书消息、整理云文档，查看日程和会议安排。

先检查 `lark-cli auth status`。首次使用由用户完成 `lark-cli config init` 和所需范围的 `auth login`。按 `calendar +agenda --help` 或 `im +messages-search --help` 查询日程和消息。发送或修改前核对对象并取得授权。

- 优先使用已有工具。缺少命令时，主模型可通过 `velaros:feature-center` 的 `requestTool({command, reason})` 申请宿主安装。尊重拒绝，不输出凭据。
