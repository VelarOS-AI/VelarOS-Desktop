import { systemProjectDiscoveryTools } from './SystemProjectDiscoveryTools'
import { systemProjectRuntimeTools } from './SystemProjectRuntimeTools'

// 项目相关工具的统一出口：把“项目发现”和“项目运行态诊断”两组工具合并给上层注册。
const systemProjectTools = {
  // 项目发现类：扫描、刷新、最近项目、活跃项目推断和上下文摘要。
  discover_projects: systemProjectDiscoveryTools.discover_projects,
  rescan_project_discovery: systemProjectDiscoveryTools.rescan_project_discovery,
  list_recent_projects: systemProjectDiscoveryTools.list_recent_projects,
  infer_active_project: systemProjectDiscoveryTools.infer_active_project,
  get_project_context: systemProjectDiscoveryTools.get_project_context,
  // 项目运行态类：日志读取、进程关联、环境摘要和诊断。
  read_recent_logs: systemProjectRuntimeTools.read_recent_logs,
  associate_processes_with_projects: systemProjectRuntimeTools.associate_processes_with_projects,
  summarize_current_dev_environment: systemProjectRuntimeTools.summarize_current_dev_environment,
  diagnose_dev_runtime: systemProjectRuntimeTools.diagnose_dev_runtime,
}

export { systemProjectTools }
