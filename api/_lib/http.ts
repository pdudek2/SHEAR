import type { IncomingMessage, ServerResponse } from 'node:http'

import { CLIENT_HEADER } from '../../src/shared/clientHeader.js'
import { ApiError, isApiError } from './errors.js'

export interface ApiRequest extends IncomingMessage {
  body?: unknown
}

export type ApiResponse = ServerResponse

export interface ReadJsonBodyOptions {
  maxBytes?: number
  requireJsonContentType?: boolean
}

interface SendApiErrorOptions {
  fallbackMessage: string
  fallbackStatus?: number
}

const DEFAULT_MAX_BODY_BYTES = 64 * 1024

export function sendJson(res: ApiResponse, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

function clientOf(res: ApiResponse): string {
  const value = res.req?.headers[CLIENT_HEADER.toLowerCase()]
  return typeof value === 'string' ? value.slice(0, 60) : 'unknown'
}

export function sendApiError(
  res: ApiResponse,
  error: unknown,
  { fallbackMessage, fallbackStatus = 500 }: SendApiErrorOptions,
): void {
  if (!isApiError(error) || error.status >= 500) console.error('[api] request failed', { client: clientOf(res) }, error)
  if (isApiError(error)) {
    sendJson(res, error.status, error.code
      ? { error: error.message, code: error.code }
      : { error: error.message })
    return
  }

  sendJson(res, fallbackStatus, { error: fallbackMessage })
}

export async function readJsonBody<T>(
  req: ApiRequest,
  options: ReadJsonBodyOptions = {},
): Promise<T> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BODY_BYTES
  const requireJsonContentType = options.requireJsonContentType ?? true
  const contentType = getHeader(req, 'content-type')

  if (contentType && requireJsonContentType && !isJsonContentType(contentType)) {
    throw new ApiError(415, 'Content-Type must be application/json.')
  }

  if (req.body !== undefined) {
    if (requireJsonContentType && !contentType && hasKnownBodyContent(req.body)) {
      throw new ApiError(415, 'Content-Type must be application/json.')
    }

    assertKnownBodySize(req.body, maxBytes)
    return requireObject(parseKnownBody(req.body)) as T
  }

  const chunks: Buffer[] = []
  let size = 0

  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buffer.length

    if (size > maxBytes) {
      req.destroy()
      throw new ApiError(413, 'Request body is too large.')
    }

    chunks.push(buffer)
  }

  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw) return {} as T

  if (requireJsonContentType && !contentType) {
    throw new ApiError(415, 'Content-Type must be application/json.')
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new ApiError(400, 'Invalid JSON in request body.')
  }
  return requireObject(parsed) as T
}

// Every endpoint reads fields from an object; `null` or an array would otherwise fail later as a 500.
function requireObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ApiError(400, 'Request body must be a JSON object.')
  }
  return value as Record<string, unknown>
}

export function getBearerToken(req: ApiRequest): string | null {
  const header = req.headers.authorization
  if (!header) return null

  const [scheme, token] = header.split(' ')
  if (scheme !== 'Bearer' || !token) return null

  return token
}

function parseKnownBody(body: unknown): unknown {
  try {
    if (typeof body === 'string') return body ? JSON.parse(body) : {}
    if (Buffer.isBuffer(body)) return body.length ? JSON.parse(body.toString('utf8')) : {}
  } catch {
    throw new ApiError(400, 'Invalid JSON in request body.')
  }

  return body
}

function assertKnownBodySize(body: unknown, maxBytes: number): void {
  const size = estimateKnownBodySize(body)
  if (size > maxBytes) throw new ApiError(413, 'Request body is too large.')
}

function estimateKnownBodySize(body: unknown): number {
  if (typeof body === 'string') return Buffer.byteLength(body, 'utf8')
  if (Buffer.isBuffer(body)) return body.length
  if (body === undefined || body === null) return 0
  return Buffer.byteLength(JSON.stringify(body), 'utf8')
}

function hasKnownBodyContent(body: unknown): boolean {
  if (typeof body === 'string') return body.length > 0
  if (Buffer.isBuffer(body)) return body.length > 0
  if (body === undefined || body === null) return false
  return true
}

function getHeader(req: ApiRequest, name: string): string | null {
  const value = req.headers[name]
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value[0] ?? null
  return null
}

function isJsonContentType(contentType: string): boolean {
  const normalized = contentType.split(';', 1)[0]?.trim().toLowerCase()
  if (!normalized) return false
  return normalized === 'application/json'
    || (normalized.startsWith('application/') && normalized.endsWith('+json'))
}
