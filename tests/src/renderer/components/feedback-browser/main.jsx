// 用途：真实反馈对话框和 File，只控制文件读取完成次序与外部提交回执。
import { StrictMode, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import JSZip from 'jszip'

import { FeedbackDialog } from '@/components/FeedbackDialog'

const files = new Map()
const reads = []
const submissions = []
const unhandled = []
let root
let nextFileId = 0

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function App() {
  const [open, setOpen] = useState(true)
  return (
    <>
      <button id="open-feedback" type="button" onClick={() => setOpen(true)}>
        Open feedback
      </button>
      <FeedbackDialog open={open} onOpenChange={setOpen} />
    </>
  )
}

window.feedbackProof = {
  mount() {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() => root.render(null))
    flushSync(() =>
      root.render(
        <StrictMode>
          <App />
        </StrictMode>
      )
    )
  },
  unmount() {
    flushSync(() => root?.unmount())
    root = null
  },
  async makeFile({ name, body = 'evidence', kind = 'zip', fullReadFailures = 0 }) {
    const bytes =
      kind === 'signature'
        ? new Uint8Array([1, 2, 3, 4])
        : await new JSZip().file('evidence.txt', body).generateAsync({ type: 'uint8array' })
    let parts = [bytes]
    if (kind === 'empty') parts = []
    if (kind === 'oversize') {
      const megabyte = new Blob([new Uint8Array(1024 * 1024)])
      parts = Array(61).fill(megabyte)
    }
    const file = new File(parts, name, { type: 'application/zip', lastModified: 1 })
    const id = `file-${++nextFileId}`
    const entry = { id, file, bytes, fullReadFailures }
    files.set(id, entry)
    Object.defineProperty(file, 'slice', {
      value(start, end, contentType) {
        const blob = Blob.prototype.slice.call(file, start, end, contentType)
        if (start === 0 && end === 4)
          Object.defineProperty(blob, 'arrayBuffer', {
            value() {
              const receipt = Promise.withResolvers()
              reads.push({ id: reads.length, fileId: id, blob, receipt, settled: false })
              return receipt.promise
            },
          })
        return blob
      },
    })
    Object.defineProperty(file, 'arrayBuffer', {
      value() {
        if (entry.fullReadFailures > 0) {
          entry.fullReadFailures--
          return Promise.reject(new DOMException('Full file read failed', 'NotReadableError'))
        }
        return Blob.prototype.arrayBuffer.call(file)
      },
    })
    return id
  },
  choose(fileId) {
    const input = document.querySelector('input[type="file"]')
    const transfer = new DataTransfer()
    if (fileId !== null) transfer.items.add(files.get(fileId).file)
    const previous = reads.length
    flushSync(() => {
      input.files = transfer.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    return reads.length > previous ? reads.at(-1).id : null
  },
  async finishRead({ id, fail = false }) {
    const read = reads[id]
    if (read.settled) throw new Error('File read already settled')
    read.settled = true
    if (fail) read.receipt.reject(new DOMException('Prefix read failed', 'NotReadableError'))
    else read.receipt.resolve(await Blob.prototype.arrayBuffer.call(read.blob))
  },
  submit(input) {
    const receipt = Promise.withResolvers()
    submissions.push({ id: submissions.length, input, receipt, settled: false })
    return receipt.promise
  },
  finishSubmission({ id, fail = false }) {
    const submission = submissions[id]
    if (submission.settled) throw new Error('Submission already settled')
    submission.settled = true
    if (fail) submission.receipt.reject(new Error('Account request failed'))
    else submission.receipt.resolve({ id: `feedback-${id}` })
  },
  async inspectSubmission(id) {
    const { input } = submissions[id]
    const zip = await JSZip.loadAsync(input.evidencePackage.bytes)
    return {
      message: input.message,
      name: input.evidencePackage.name,
      mediaType: input.evidencePackage.mediaType,
      bytes: [...input.evidencePackage.bytes],
      body: await zip.file('evidence.txt').async('string'),
      appVersion: input.appVersion,
      platform: input.platform,
    }
  },
  fileBytes(id) {
    return [...files.get(id).bytes]
  },
  snapshot() {
    return {
      reads: reads.map(({ id, fileId, settled }) => ({ id, fileId, settled })),
      submissions: submissions.map(({ id, settled }) => ({ id, settled })),
      inputValue: document.querySelector('input[type="file"]')?.value,
      unhandled: [...unhandled],
    }
  },
}
