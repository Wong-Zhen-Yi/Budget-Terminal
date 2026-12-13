import { responseJsonSchema, responseSchema } from './response.js'
import Ajv, { type ValidateFunction } from 'ajv'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import schemas from './schemas.json'
import { outputSchema } from './output.js'
import { McpError } from './errors.js'
import { operations, mutationDomains, newsRefreshOperations, optionsRefreshOperations, priceRefreshOperations, toolName, type Operation } from './operations.js'

let validatorInstance: Ajv | undefined
function getValidator(): Ajv {
  return validatorInstance ??= new Ajv({ strict: false, allErrors: true })
}
/** Human-readable names shown by clients such as Claude Code and Claude Desktop. */
export function toolTitle(operation: string): string {
  const words = operation.replace(/([a-zd])([A-Z])/g, '$1 $2').toLowerCase()
  return `Budget Terminal: ${words.charAt(0).toUpperCase()}${words.slice(1)}`
}
type JsonSchema = { $ref?: string; type?: string; properties?: Record<string, unknown>; description?: string; [key: string]: unknown }
/**
 * Inline the request's top-level $ref chain so `request` declares its own type. Behind a bare
 * $ref, Claude models sent parameterless requests as the string "{}" instead of an object.
 * Requests that take no parameters also state that an empty object is expected.
 */
export function requestSchema(schema: { $ref: string; definitions: Record<string, JsonSchema> }): JsonSchema {
  let node: JsonSchema = { $ref: schema.$ref }
  for (let hops = 0; node.$ref?.startsWith('#/definitions/') && hops < 8; hops++) {
    const target = schema.definitions[decodeURIComponent(node.$ref.slice('#/definitions/'.length))]
    if (!target) break
    const { $ref: _ref, ...rest } = node
    node = { ...target, ...rest }
  }
  return node.type === 'object' && !node.properties
    ? { ...node, properties: {}, description: node.description ?? 'Takes no parameters; pass an empty object {}.' }
    : node
}
export const catalog = Object.entries(operations).map(([operation, description]) => {
  const inputSchema = schemas[operation as Operation]
  const mutation = operation in mutationDomains
  const freshness = newsRefreshOperations.has(operation as Operation)
    ? 'Always refreshes underlying news sources before returning, even if request.force is omitted or false. Check publishedAt, cite publication dates and links, and disclose refresh failures or stale/partial fallback data; a fresh fetch does not make an older article new.'
    : optionsRefreshOperations.has(operation as Operation)
      ? 'Always refreshes underlying options data before returning, even if request.force is omitted or false. Preserve source timestamps, delayed/stale quote warnings and failed-expiration coverage. Refreshed volume is provider-reported trading volume, distinct from open interest.'
      : priceRefreshOperations.has(operation as Operation)
        ? 'Always refreshes the current quote snapshot, even if request.force is omitted or false; a fresh shared Hyperliquid stream observation takes precedence over REST. Preserve instrument labels, asOf timestamps and fallback/stale warnings.'
        : 'Prefer cached data and narrow symbols/dates before forcing a refresh.'
  let cachedOutputSchema: NonNullable<Tool['outputSchema']> | undefined
  const tool: Tool = {
    get outputSchema() { return cachedOutputSchema ??= outputSchema(operation) },
    title: toolTitle(operation),
    name: toolName(operation), description: mutation ? `${description} Supply a unique requestId for each intended edit; reuse it only when retrying exactly the same edit in the same app session. After interruption or restart, check operation_status and read saved records. Durable receipts block duplicate execution. For portfolios, cards, personal finance and settings, supply expectedRevision from the latest read meta.revision.` : !mutation && !['screenshot', 'browserResearch'].includes(operation) ? `${description} Returns structured data with source/freshness metadata and partial-data warnings; coverage depends on the provider. Use response.snapshot new for stable paging (reuse the returned snapshotId), response.filter for equality filters and sortBy/descending for ranking. These shape loaded data; narrow request symbols or workflow sections to reduce provider work. Use response.mode summary for a preview, or response.collection with offset/limit and fields for large collections. Default JSON data budget: 256 KiB; omitted data is marked explicitly. ${freshness}` : description,
    // A wrapper keeps every MCP tool's root schema an object, including mutation unions.
    inputSchema: {
      type: 'object',
      properties: {
        request: requestSchema(inputSchema as Parameters<typeof requestSchema>[0]),
        ...(!mutation && !['screenshot', 'browserResearch'].includes(operation) ? { response: responseJsonSchema } : {}),
        ...(mutation && operation !== 'mutateArticles' ? { expectedRevision: {
          type: 'string' as const, pattern: '^[a-f0-9]{64}$',
          description: 'meta.revision from the latest read of this domain; checked atomically before editing.',
        } } : {}),
        ...(mutation ? { requestId: {
          type: 'string' as const, minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9_-]+$',
          description: 'Unique ID for this intended edit. Reuse for exact retries within this app session, never for a different edit.',
        } } : {}),
      },
      definitions: inputSchema.definitions, required: mutation ? ['request', 'requestId', ...(operation === 'mutateArticles' ? [] : ['expectedRevision'])] : ['request'], additionalProperties: false,
    },
    annotations: { readOnlyHint: !mutation && operation !== 'browserResearch', destructiveHint: mutation, idempotentHint: !mutation && operation !== 'browserResearch', openWorldHint: !['screenshot', 'articles', 'portfolio', 'cards', 'personalFinance', 'settings', ...Object.keys(mutationDomains)].includes(operation) },
  }
  let compiled: ValidateFunction | undefined
  const validate = ((data: unknown): boolean => (compiled ??= getValidator().compile(tool.inputSchema))(data)) as ((data: unknown) => boolean) & { readonly errors: ValidateFunction['errors'] }
  Object.defineProperty(validate, 'errors', { get: () => compiled?.errors, enumerable: true })
  return { operation: operation as Operation, tool, validate }
})

const catalogByName = new Map(catalog.map((item) => [item.tool.name, item]))

export const connectionTool: Tool = {
  name: 'budget_terminal_connection_status',
  title: 'Budget Terminal: Connection status',
  description: 'Check whether the running Budget Terminal app can accept MCP calls.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  outputSchema: { type: 'object', anyOf: [
    { type: 'object', required: ['available', 'version', 'tools', 'policy'], properties: { available: { type: 'boolean' }, version: { type: 'integer' }, tools: { type: 'integer' }, policy: { type: 'object' } } },
    { type: 'object', required: ['error'], properties: { error: { type: 'object' } } },
  ] },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}

export function validateCall(name: string, args: unknown) {
  const entry = catalogByName.get(name)
  if (!entry) throw new McpError('Unknown Budget Terminal tool', 'UNKNOWN_TOOL')
  if (!entry.validate(args)) throw new McpError(`Invalid tool arguments: ${getValidator().errorsText(entry.validate.errors)}`, 'INVALID_ARGUMENTS')
  const { request, requestId, expectedRevision, response } = args as { request: unknown; requestId?: string; expectedRevision?: string; response?: unknown }
  // Enforce this once for external MCP clients and embedded manual/autonomous agents.
  // Copy the validated request so caller-owned arguments remain unchanged.
  const researchRequest = entry.operation === 'quotes'
    ? { includeMacro: false, includeSectors: false, ...(request as object), force: true }
    : newsRefreshOperations.has(entry.operation) || optionsRefreshOperations.has(entry.operation) ? { ...(request as object), force: true } : request
  const selected = response === undefined ? undefined : responseSchema.safeParse(response)
  if (selected && !selected.success) throw new McpError('Invalid response controls. Check the tool input schema.', 'INVALID_ARGUMENTS')
  return { operation: entry.operation, request: researchRequest, requestId, expectedRevision, response: selected?.data }
}

export function failed(result: unknown): boolean {
  return Boolean(result && typeof result === 'object' && 'meta' in result &&
    (result as { meta: { freshness?: string } }).meta?.freshness === 'failed')
}
