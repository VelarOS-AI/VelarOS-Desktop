





/** get_git_commits 工具入参。 */
export type GitCommitsInput = {
  /** 最多返回多少条提交。 */
  limit?: number
  /** git --author 过滤。 */
  author?: string
  /** git --since 过滤。 */
  since?: string
  /** 仓库相对路径过滤。 */
  path?: string
}
