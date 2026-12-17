/**
 * 宿主桥的环境变量：`NodeExecutionEnvironment` 每次执行都会重新拼一份，指向那一次执行的临时目录。
 * 它们只对那一次执行有效，绝不能漏给用户可见的进程（终端、外部应用）。
 */
const HostBridgeVariables = [
  'VELAROS_HOST_DIR',
  'VELAROS_HOST_SOCKET',
  'VELAROS_HOST_TOKEN',
  'VELAROS_OUTPUT_FILE',
  'VELAROS_SHELL_PATH',
  'VELAROS_SHELL_KIND',
  'VELAROS_SHELL_VERSION',
  'VELAROS_SHELL_READINESS',
] as const

/**
 * 去掉宿主桥留下的痕迹。
 *
 * `NODE_OPTIONS` 尤其危险：它带着 `--import <临时目录>/host/preload.mjs`，那个目录在执行结束时就被回收，
 * 漏进终端后，窗口里任何 Node 进程一启动就 `ERR_MODULE_NOT_FOUND`。
 * 启动给用户看的进程一律先过这个函数，避免每处各写一遍、再漏掉一处。
 */
export function stripHostBridgeEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const cleaned: NodeJS.ProcessEnv = { ...environment }
  delete cleaned.NODE_OPTIONS
  delete cleaned.NODE_PATH
  for (const name of HostBridgeVariables) delete cleaned[name]
  return cleaned
}
