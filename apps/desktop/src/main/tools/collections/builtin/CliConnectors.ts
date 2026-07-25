import { getCliConnectorService } from '../../../agent/connectors/cli'

/**
 * 外部 CLI 连接器工具集合。
 *
 * 每个已注册的第三方 CLI（gh / lark-cli / gog 等）暴露成一个结构化 argv 工具。
 * 工具在执行期自带安装/鉴权探针，缺失时返回引导而非直接失败。
 */
const cliConnectorService = getCliConnectorService()

export const cliConnectorTools = cliConnectorService.buildTools()
