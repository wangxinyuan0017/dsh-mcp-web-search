#!/usr/bin/env node
/**
 * YuanSearch MCP server (stdio transport, zero dependencies).
 *
 * Exposes one tool, `web_search`, backed by the same retrieval pipeline the DSH
 * provider uses. Any MCP client can call it without knowing anything about DSH.
 *
 * Protocol messages are newline-delimited JSON-RPC 2.0 on stdin/stdout; logs go
 * to stderr so they never corrupt the stream.
 *
 * Route configuration (all three are required to enable the semantic layer):
 *   YS_BASEURL  OpenAI-compatible API base, including the version path
 *   YS_APIKEY   bearer token
 *   YS_MODEL    model id on that route
 * With any of them missing the server still searches, but returns no summaries
 * and no answer block.
 */
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

import { LlmHelper } from '../llm.js'
import { LocalPipelineProvider } from '../pipeline.js'
import { createOpenAiLlm } from './llm-openai.js'
import { formatSearchResult, mergeResults } from './format.js'

export const SERVER_NAME = 'yuansource'
export const SERVER_VERSION = '1.0.1'
export const DEFAULT_PROTOCOL_VERSION = '2025-06-18'
const MAX_QUERIES = 5
const MAX_RESULTS = 20

const TOOL = {
  name: 'web_search',
  description: 'Search the web for free from this machine (Bing, GitHub, Hacker News), then rerank, read and summarize the top results. Returns an answer plus cited sources.',
  inputSchema: {
    type: 'object',
    properties: {
      queries: {
        type: 'array',
        items: { type: 'string' },
        minItems: 1,
        maxItems: MAX_QUERIES,
        description: 'One to five search queries. Multiple queries are merged and deduped.',
      },
      maxResults: {
        type: 'integer',
        minimum: 1,
        maximum: MAX_RESULTS,
        description: 'Maximum sources to return. Defaults to 10.',
      },
    },
    required: ['queries'],
    additionalProperties: false,
  },
}

/** Build the provider from environment variables; without a full route it runs retrieval-only. */
export function buildProvider(env = process.env) {
  const baseURL = env.YS_BASEURL
  const apiKey = env.YS_APIKEY
  const model = env.YS_MODEL
  if (typeof baseURL !== 'string' || baseURL.length === 0
    || typeof apiKey !== 'string' || apiKey.length === 0
    || typeof model !== 'string' || model.length === 0) {
    process.stderr.write('[yuansource-mcp] YS_BASEURL / YS_APIKEY / YS_MODEL not fully configured; running retrieval-only (no summary, no answer block)\n')
    return new LocalPipelineProvider()
  }
  const llm = new LlmHelper({
    llm: createOpenAiLlm({ baseURL, apiKey }),
    provider: 'openai-compatible',
    model,
  })
  return new LocalPipelineProvider({ llm })
}

/** Clamp a requested result count into the supported range. */
function clamp(value, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.max(1, Math.min(MAX_RESULTS, Math.round(number)))
}

/**
 * Create the JSON-RPC handler.
 * @param options.provider - pipeline instance (injectable for tests).
 */
export function createServer({ provider = buildProvider() } = {}) {
  const ok = (id, result) => ({ jsonrpc: '2.0', id, result })
  const fail = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } })

  async function search(args) {
    const queries = Array.isArray(args?.queries) ? args.queries : []
    if (queries.length === 0) throw new Error('queries must contain at least one query')
    if (queries.length > MAX_QUERIES) throw new Error(`queries accepts at most ${MAX_QUERIES} items`)
    const cleaned = [...new Set(queries.map(query => String(query).trim()).filter(Boolean))]
    if (cleaned.length === 0) throw new Error('queries must not be blank')
    const limit = clamp(args?.maxResults, 10)
    const results = []
    for (const query of cleaned) {
      results.push(await provider.search({ query, maxResults: limit }))
    }
    return formatSearchResult(mergeResults(results, limit))
  }

  /** Handle one parsed JSON-RPC message; returns a response, or null for a notification. */
  async function handle(message) {
    const id = message?.id
    const method = message?.method
    if (typeof method !== 'string') return fail(id ?? null, -32600, 'invalid request')

    const isNotification = id === undefined || id === null
    if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null
    if (isNotification) return null

    switch (method) {
      case 'initialize': {
        const requested = message.params?.protocolVersion
        return ok(id, {
          protocolVersion: typeof requested === 'string' ? requested : DEFAULT_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        })
      }
      case 'ping':
        return ok(id, {})
      case 'tools/list':
        return ok(id, { tools: [TOOL] })
      case 'tools/call': {
        const name = message.params?.name
        if (name !== TOOL.name) return fail(id, -32602, `unknown tool: ${String(name)}`)
        try {
          const text = await search(message.params?.arguments ?? {})
          return ok(id, { content: [{ type: 'text', text }], isError: false })
        } catch (error) {
          return ok(id, {
            content: [{ type: 'text', text: `web_search failed: ${error instanceof Error ? error.message : String(error)}` }],
            isError: true,
          })
        }
      }
      case 'resources/list':
        return ok(id, { resources: [] })
      case 'resources/templates/list':
        return ok(id, { resourceTemplates: [] })
      case 'prompts/list':
        return ok(id, { prompts: [] })
      case 'logging/setLevel':
        return ok(id, {})
      case 'shutdown':
        return ok(id, {})
      default:
        return fail(id, -32601, `method not found: ${method}`)
    }
  }

  return { handle, search }
}

/** Wire the handler to newline-delimited JSON over stdio. */
export function serve(server, input = process.stdin, output = process.stdout) {
  const lines = createInterface({ input })
  lines.on('line', async (line) => {
    const trimmed = line.trim()
    if (trimmed.length === 0) return
    let message
    try {
      message = JSON.parse(trimmed)
    } catch {
      output.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } })}\n`)
      return
    }
    try {
      const response = await server.handle(message)
      if (response !== null) output.write(`${JSON.stringify(response)}\n`)
    } catch (error) {
      process.stderr.write(`[yuansource-mcp] handler error: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
      if (message?.id !== undefined && message?.id !== null) {
        output.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: 'internal error' } })}\n`)
      }
    }
  })
  return lines
}

const isMainModule = process.argv[1] !== undefined
  && import.meta.url === pathToFileURL(process.argv[1]).href

if (isMainModule) {
  process.stderr.write(`[yuansource-mcp] ${SERVER_NAME} ${SERVER_VERSION} ready on stdio\n`)
  serve(createServer())
}