const DefaultJsonBodyLimitBytes = 1024 * 1024

async function readHttpJson(url, options = {}) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 120_000)

  try {
    const response = await fetch(url, {
      method: options.method ?? 'GET',
      headers: options.body
        ? {
            'content-type': 'application/json',
          }
        : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    })
    const text = await response.text()
    const payload = text.trim() ? JSON.parse(text) : null
    if (!response.ok) {
      const message = payload?.error?.message ?? `HTTP ${response.status}`
      const error = new Error(message)
      error.statusCode = response.status
      error.payload = payload
      throw error
    }
    return payload
  } finally {
    clearTimeout(timeout)
  }
}

function jsonResponse(res, statusCode, body, headers = {}) {
  const payload = `${JSON.stringify(body, null, 2)}\n`
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  })
  res.end(payload)
}

function methodNotAllowed(res, allowedMethods) {
  jsonResponse(
    res,
    405,
    {
      ok: false,
      error: {
        code: 'METHOD_NOT_ALLOWED',
        message: `Expected ${allowedMethods.join(' or ')}.`,
      },
    },
    { allow: allowedMethods.join(', ') }
  )
}

function readJsonBody(req, options = {}) {
  const maxBodyBytes = options.maxBodyBytes ?? DefaultJsonBodyLimitBytes
  return new Promise((resolveBody, rejectBody) => {
    let size = 0
    const chunks = []

    req.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBodyBytes) {
        rejectBody(new Error(`JSON body exceeds ${maxBodyBytes} bytes.`))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })

    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf-8').trim()
        resolveBody(raw ? JSON.parse(raw) : {})
      } catch (error) {
        rejectBody(error)
      }
    })

    req.on('error', rejectBody)
  })
}

function parseChildJson(stdout, label = 'Child command') {
  try {
    return JSON.parse(stdout)
  } catch (error) {
    throw new Error(`${label} did not return JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export {
  DefaultJsonBodyLimitBytes,
  jsonResponse,
  methodNotAllowed,
  parseChildJson,
  readHttpJson,
  readJsonBody,
}
