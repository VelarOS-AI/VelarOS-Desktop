# GitHub CLI

用 gh 跟进 Issue、审查拉取请求和排查 Actions 构建失败。

先检查 `gh auth status`，不要显示令牌。用 `gh pr list -R OWNER/REPO`、`gh issue list`、`gh run list` 读取状态。创建、评论、合并或重跑前核对目标并取得授权。

- 优先使用已有工具。缺少命令时，主模型可通过 `velaros:feature-center` 的 `requestTool({command, reason})` 申请宿主安装。尊重拒绝，不输出凭据。
