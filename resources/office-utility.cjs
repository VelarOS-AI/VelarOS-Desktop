// 已安装的官方 Office 归档使用 Node IPC，宿主用 Electron 消息端口维持同一协议。
const { pathToFileURL } = require('node:url')
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads')

if (isMainThread) {
  // PDF.js 在 Node 工作线程会加载本地字体和 Canvas，原生代码仍留在 Utility Process 内。
  const port = process.parentPort
  const worker = new Worker(__filename, { workerData: process.argv[2] })
  port.on('message', ({ data }) => worker.postMessage(data))
  worker.on('message', (message) => port.postMessage(message))
  worker.on('error', (error) => console.error(error))
  // Electron 的父消息端口持有事件循环，等待文档线程退出后显式结束进程。
  worker.once('exit', (code) => process.exit(code))
} else {
  process.send = (message) => parentPort.postMessage(message)

  void import(pathToFileURL(workerData).href).then(() => {
    parentPort.on('message', (message) => {
      if (message.type === 'close') {
        process.emit('disconnect')
        process.exit(0)
      }
      process.emit('message', message)
    })
    parentPort.postMessage({ type: 'ready' })
  })
}
