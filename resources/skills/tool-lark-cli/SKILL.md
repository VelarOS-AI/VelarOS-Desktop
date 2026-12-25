# Lark CLI

搜索飞书消息、整理云文档，查看日程和会议安排。

先检查 `lark-cli auth status`。首次使用由用户完成 `lark-cli config init` 和所需范围的 `auth login`。按 `calendar +agenda --help` 或 `im +messages-search --help` 查询日程和消息。发送或修改前核对对象并取得授权。

缺失时用 `velaros:environment` 的 `prepare({tool:'lark-cli',reason:'任务用途'})`，成功后用返回路径继续，不重复注册，不输出凭据。
