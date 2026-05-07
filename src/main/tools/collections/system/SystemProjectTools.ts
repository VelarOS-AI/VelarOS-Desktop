import { systemProjectDiscoveryTools } from './SystemProjectDiscoveryTools'
import { systemProjectRuntimeTools } from './SystemProjectRuntimeTools'

const systemProjectTools = {
  discover_projects: systemProjectDiscoveryTools.discover_projects,
  rescan_project_discovery: systemProjectDiscoveryTools.rescan_project_discovery,
  list_recent_projects: systemProjectDiscoveryTools.list_recent_projects,
  infer_active_project: systemProjectDiscoveryTools.infer_active_project,
  get_project_context: systemProjectDiscoveryTools.get_project_context,
  read_recent_logs: systemProjectRuntimeTools.read_recent_logs,
  associate_processes_with_projects: systemProjectRuntimeTools.associate_processes_with_projects,
  summarize_current_dev_environment: systemProjectRuntimeTools.summarize_current_dev_environment,
  diagnose_dev_runtime: systemProjectRuntimeTools.diagnose_dev_runtime,
}

export { systemProjectTools }
