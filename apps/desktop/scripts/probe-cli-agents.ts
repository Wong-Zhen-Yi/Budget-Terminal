import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentsService } from '../electron/services/agents.js'
import { CliAgentClient, cliAgentModels, compareModelVersions } from '../electron/services/cliAgentClient.js'
import { CodexAccount, CodexAgent, findCodex } from '../electron/services/codexClient.js'
import { ClaudeCodeAccount, ClaudeCodeClient, claudeCodeArguments, claudeCodeEnvironment, claudeCodeModels, claudeCodeToolResult, findClaude } from '../electron/services/claudeCodeClient.js'
import { OllamaAccount, OllamaClient, filterOllamaTools, findOllama, ollamaEndpoint, ollamaNoModel, ollamaServeEnvironment, suitableOllamaModel, type OllamaCandidate } from '../electron/services/ollamaClient.js'
import { GrokAccount, GrokClient, findGrok, grokDisplayName, grokEnvironment, grokModelCatalog, grokPermissionAllowed } from '../electron/services/grokClient.js'
import { agentFailureReason } from '../electron/shared/agentRuns.js'
import { gpusFromPci, hasDiscreteGpu, parseWindowsDisplayDrivers, pciDeviceName, readLinuxGpus } from '../electron/services/discreteGpu.js'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { ok } from '../electron/shared/envelope.js'
import type { Operation } from '../mcp/operations.js'

// Offline: stand-in codex and claude CLIs run through Node. No sign-in, network or inference.
const directory = await mkdtemp(join(tmpdir(), 'budget-cli-agents-'))
const previous = { APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA }
process.env.APPDATA = directory
process.env.LOCALAPPDATA = directory
const wait = async (check: () => boolean, label: string) => {
  const until = Date.now() + 15_000
  while (!check() && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10))
  assert(check(), `Timed out waiting for ${label}`)
}
const row = (model: string) => ({ model, displayName: model, defaultReasoningEffort: 'medium', supportedReasoningEfforts: [] })

const fakeClaude = join(directory, 'fake-claude.cjs')
const fakeCodex = join(directory, 'fake-codex.cjs')
const fakeGrok = join(directory, 'fake-grok.cjs')
const log = join(directory, 'fake-cli.jsonl')
await writeFile(fakeClaude, String.raw`const fs = require('fs'); const args = process.argv.slice(2)
const record = value => fs.appendFileSync(process.env.FAKE_CLI_LOG, JSON.stringify({ cli: 'claude', pid: process.pid, ...value }) + '\n')
const out = value => process.stdout.write(JSON.stringify(value) + '\n')
if (args[0] === 'auth') { out({ loggedIn: !process.env.FAKE_CLAUDE_SIGNED_OUT, authMethod: 'claude.ai', subscriptionType: 'pro', email: 'person@example.com' }); process.exit(0) }
const file = args[args.indexOf('--system-prompt-file') + 1]
record({ type: 'start', args, apiKey: process.env.ANTHROPIC_API_KEY ?? null, mcpTokens: process.env.MAX_MCP_OUTPUT_TOKENS ?? null, system: args.includes('--system-prompt-file') ? fs.readFileSync(file, 'utf8') : null })
const waiting = new Map()
let sequence = 0
const ask = request => new Promise(resolve => { const id = 'cli-' + (++sequence); waiting.set(id, resolve); out({ type: 'control_request', request_id: id, request }) })
const mcp = message => ask({ subtype: 'mcp_message', server_name: 'budget_terminal', message }).then(response => response.mcp_response)
const text = (index, value) => {
  out({ type: 'stream_event', event: { type: 'content_block_start', index, content_block: { type: 'text', text: '' } } })
  out({ type: 'stream_event', event: { type: 'content_block_delta', index, delta: { type: 'text_delta', text: value } } })
  out({ type: 'stream_event', event: { type: 'content_block_stop', index } })
}
const turn = async message => {
  out({ type: 'stream_event', event: { type: 'message_start' } })
  out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking' } } })
  text(1, 'Checking the portfolio.')
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'web-1', name: 'WebSearch', input: {} }] } })
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'web-1', content: 'ok' }] } })
  const result = await mcp({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'budget_terminal_portfolio', arguments: { request: '{}' } } })
  record({ type: 'toolResult', result })
  out({ type: 'stream_event', event: { type: 'message_start' } })
  text(0, 'Evidence ' + (/CLI_EVIDENCE/.test(JSON.stringify(result)) ? 'CLI_EVIDENCE' : 'missing') + ' confirmed.')
  out({ type: 'result', subtype: 'success', is_error: false, user_message_uuids: [message.uuid], usage: {} })
}
let buffer = ''
process.stdin.on('data', chunk => {
  buffer += chunk
  let newline
  while ((newline = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1)
    const event = JSON.parse(line)
    if (event.type === 'control_response') { const resolve = waiting.get(event.response.request_id); waiting.delete(event.response.request_id); resolve?.(event.response.response); continue }
    if (event.type === 'control_request') {
      record({ type: 'control', request: event.request })
      const respond = response => out({ type: 'control_response', response: { subtype: 'success', request_id: event.request_id, response } })
      if (event.request.subtype === 'initialize') {
        respond({ account: { email: 'person@example.com' }, models: [
          { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)', supportedEffortLevels: ['low', 'medium', 'high'] },
          { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5', supportedEffortLevels: ['low', 'medium', 'high'] },
          { value: 'claude-haiku-4-5-20251001', resolvedModel: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5' },
          { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5', supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] },
        ] })
        if (args.includes('--mcp-config')) {
          mcp({ method: 'initialize', params: { protocolVersion: '2025-11-25' }, jsonrpc: '2.0', id: 0 })
            .then(() => mcp({ jsonrpc: '2.0', method: 'notifications/initialized' }))
            .then(() => mcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))
            .then(response => record({ type: 'tools', tools: response.result.tools.map(tool => [tool.name, !!tool._meta]) }))
        }
      } else respond({})
      continue
    }
    if (event.type === 'user') { record({ type: 'user', text: JSON.stringify(event.message.content) }); turn(event) }
  }
})
`)
await writeFile(fakeCodex, String.raw`const fs = require('fs'); const args = process.argv.slice(2)
const record = value => fs.appendFileSync(process.env.FAKE_CLI_LOG, JSON.stringify({ cli: 'codex', ...value }) + '\n')
if (args[0] === 'login') {
  if (process.env.FAKE_CODEX_SIGNED_OUT) { console.log('Not logged in'); process.exit(1) }
  console.log('Logged in using ChatGPT'); process.exit(0)
}
record({ type: 'start', args })
const out = value => process.stdout.write(JSON.stringify(value) + '\n')
let threads = 0, turns = 0, call = 900
const pending = new Map()
let buffer = ''
process.stdin.on('data', chunk => {
  buffer += chunk
  let newline
  while ((newline = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1)
    const packet = JSON.parse(line)
    if (!packet.method) { pending.get(packet.id)?.(packet); pending.delete(packet.id); continue }
    const reply = result => out({ id: packet.id, result })
    if (packet.method === 'initialized') continue
    record({ type: 'request', method: packet.method, params: packet.params })
    if (packet.method === 'initialize') reply({})
    else if (packet.method === 'account/read') reply({ account: { type: 'chatgpt', email: 'person@example.com', planType: 'plus' } })
    else if (packet.method === 'model/list') reply({ data: [
      { model: 'gpt-6.1-terra', displayName: 'GPT-6.1 Terra', defaultReasoningEffort: 'low', supportedReasoningEfforts: [{ reasoningEffort: 'low', description: 'Quick' }] },
      { model: 'gpt-6-luna', displayName: 'GPT-6-Luna', defaultReasoningEffort: 'medium', supportedReasoningEfforts: [{ reasoningEffort: 'medium', description: 'Balanced' }, { reasoningEffort: 'high', description: 'Deeper' }] },
      { model: 'gpt-5.6-luna', displayName: 'GPT-5.6-Luna', defaultReasoningEffort: 'medium', supportedReasoningEfforts: [] },
    ], nextCursor: null })
    else if (packet.method === 'config/read') reply({ config: { mcp_servers: { personal: { command: 'x' } } } })
    else if (packet.method === 'thread/start') reply({ thread: { id: 'codex-thread-' + (++threads) }, model: packet.params.model })
    else if (packet.method === 'turn/start') {
      const turnId = 'codex-turn-' + (++turns), threadId = packet.params.threadId
      reply({ turn: { id: turnId } })
      setTimeout(() => {
        const id = ++call
        pending.set(id, response => {
          record({ type: 'toolResult', result: response.result })
          out({ method: 'item/completed', params: { threadId, turnId, item: { id: 'answer-' + turnId, type: 'agentMessage', phase: 'final_answer', text: 'Codex saw ' + (/CLI_EVIDENCE/.test(JSON.stringify(response.result)) ? 'CLI_EVIDENCE' : 'nothing') + '.' } } })
          out({ method: 'turn/completed', params: { threadId, turnId, turn: { id: turnId, status: 'completed' } } })
        })
        out({ id, method: 'item/tool/call', params: { threadId, turnId, tool: 'budget_terminal_portfolio', arguments: { request: {} } } })
      }, 20)
    } else out({ id: packet.id, error: { message: 'Unsupported ' + packet.method } })
  }
})
`)
await writeFile(fakeGrok, String.raw`const fs = require('fs'); const http = require('http'); const args = process.argv.slice(2)
const record = value => fs.appendFileSync(process.env.FAKE_CLI_LOG, JSON.stringify({ cli: 'grok', ...value }) + '\n')
if (args[0] === 'models') {
  if (process.env.FAKE_GROK_SIGNED_OUT) { console.log('You are not authenticated. Run grok login.'); process.exit(1) }
  console.log('Default model: grok-4.6\nAvailable models:\n- grok-4.6\n- grok-4-1-fast (fast)\n- grok-4-fast\n- grok-code-fast-1\n- grok-3-mini\nYou are logged in as person@example.com')
  process.exit(0)
}
if (args[0] === 'sessions') { record({ type: 'delete', id: args[2] }); process.exit(0) }
record({ type: 'start', args, apiKey: process.env.XAI_API_KEY ?? null, memory: process.env.GROK_MEMORY ?? null, updater: process.env.GROK_DISABLE_AUTOUPDATER ?? null, cursorMcps: process.env.GROK_CURSOR_MCPS_ENABLED ?? null, claudeMcps: process.env.GROK_CLAUDE_MCPS_ENABLED ?? null })
const out = value => process.stdout.write(JSON.stringify(value) + '\n')
let buffer = '', sessionId = 'grok-session-1', mcp = null
const pending = new Map()
let sequence = 1000
const ask = (method, params) => new Promise(resolve => { const id = ++sequence; pending.set(id, resolve); out({ jsonrpc: '2.0', id, method, params }) })
const post = (url, headers, body) => new Promise(resolve => {
  const target = new URL(url)
  const req = http.request({ hostname: target.hostname, port: target.port, path: target.pathname, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers } }, res => {
    const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }))
  })
  req.on('error', error => resolve({ status: 0, body: String(error) })); req.end(body)
})
const turn = async packet => {
  record({ type: 'prompt', text: JSON.stringify(packet.params.prompt) })
  const shell = await ask('session/request_permission', { sessionId, toolCall: { toolCallId: 'shell-1', title: 'run_terminal_cmd' }, options: [{ optionId: 'allow', kind: 'allow_once', name: 'Allow' }, { optionId: 'reject', kind: 'reject_once', name: 'Reject' }] })
  const web = await ask('session/request_permission', { sessionId, toolCall: { toolCallId: 'web-1', title: 'web_search' }, options: [{ optionId: 'allow', kind: 'allow_once', name: 'Allow' }, { optionId: 'reject', kind: 'reject_once', name: 'Reject' }] })
  record({ type: 'permission', shell: shell.outcome, web: web.outcome })
  out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Looking.' } } } })
  out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: { sessionUpdate: 'tool_call', toolCallId: 'web-1', title: 'web_search', status: 'completed' } } })
  out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Checking the portfolio.' } } } })
  const bad = await post(mcp.url, { Authorization: 'Bearer nope' }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }))
  const evil = await post(mcp.url, { Authorization: 'Bearer ' + mcp.token, Origin: 'https://evil.example' }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }))
  const called = await post(mcp.url, { Authorization: 'Bearer ' + mcp.token }, JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'budget_terminal_portfolio', arguments: { request: '{}' } } }))
  record({ type: 'toolResult', bad: bad.status, evil: evil.status, result: called.body })
  out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ' Evidence ' + (/CLI_EVIDENCE/.test(called.body) ? 'CLI_EVIDENCE' : 'missing') + ' confirmed.' } } } })
  out({ jsonrpc: '2.0', id: packet.id, result: { stopReason: 'end_turn' } })
}
process.stdin.on('data', chunk => {
  buffer += chunk
  let newline
  while ((newline = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1)
    const packet = JSON.parse(line)
    if (packet.method === undefined) { const resolve = pending.get(packet.id); pending.delete(packet.id); resolve?.(packet.result); continue }
    record({ type: 'request', method: packet.method, params: packet.params })
    if (packet.method === 'initialize') out({ jsonrpc: '2.0', id: packet.id, result: { protocolVersion: 1, capabilities: { mcpCapabilities: { http: true }, promptCapabilities: { image: true } } } })
    else if (packet.method === 'session/new') {
      const server = packet.params.mcpServers[0]
      mcp = { url: server.url, token: server.headers.find(entry => entry.name === 'Authorization').value.replace(/^Bearer /, '') }
      out({ jsonrpc: '2.0', id: packet.id, result: { sessionId } })
    } else if (packet.method === 'session/set_config_option') out({ jsonrpc: '2.0', id: packet.id, result: {} })
    else if (packet.method === 'session/prompt') void turn(packet)
    else if (packet.id !== undefined) out({ jsonrpc: '2.0', id: packet.id, error: { message: 'Unsupported ' + packet.method } })
  }
})
`)
const records = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as Record<string, any>) : []
const saved = { log: process.env.FAKE_CLI_LOG, key: process.env.ANTHROPIC_API_KEY }
process.env.FAKE_CLI_LOG = log
process.env.ANTHROPIC_API_KEY = 'sk-ant-probe-fixture-never-forwarded'

try {
  // Model catalogs: the newest low-cost model of each CLI.
  assert.deepEqual([row('gpt-5.6-luna'), row('gpt-6.1-luna'), row('gpt-6-luna')].sort(compareModelVersions).map(model => model.model), ['gpt-6.1-luna', 'gpt-6-luna', 'gpt-5.6-luna'])
  assert.deepEqual(cliAgentModels('codex', [row('gpt-6.2-sol'), row('gpt-6.1-terra'), row('gpt-6-luna'), row('gpt-5.6-luna'), { ...row('gpt-7-luna'), hidden: true }]).map(model => model.model), ['gpt-6-luna'])
  assert.deepEqual(cliAgentModels('claude-code', [row('claude-opus-5-5'), row('claude-haiku-4-5-20251001'), row('claude-haiku-5-5'), row('claude-haiku-4-5')]).map(model => model.model), ['claude-haiku-5-5'])
  assert.deepEqual(cliAgentModels('codex', [row('gpt-6.1-terra')]), [], 'A CLI without a Luna offers nothing')
  assert.deepEqual(cliAgentModels('grok', [row('grok-4.6'), row('grok-4-fast'), row('grok-4-1-fast'), row('grok-code-fast-1'), row('grok-3-mini')]).map(model => model.model), ['grok-4-1-fast'])
  assert.deepEqual(grokModelCatalog('Default model: grok-4.6\nAvailable models:\n- grok-4-1-fast (fast)\nYou are logged in as person@example.com\n'), ['grok-4-1-fast'])
  assert.equal(grokDisplayName('grok-4-1-fast'), 'Grok 4.1 Fast')
  assert.equal(grokPermissionAllowed({ toolCall: { title: 'run_terminal_cmd' } }), false)
  assert.equal(grokPermissionAllowed({ toolCall: { title: 'web_search' } }), true)
  assert.equal(grokPermissionAllowed({ toolCall: { title: 'budget_terminal_portfolio' } }), true)
  assert.equal(grokEnvironment({ XAI_API_KEY: 'secret', HOME: '/h' }).XAI_API_KEY, undefined)
  assert.equal(grokEnvironment({ HOME: '/h' }).GROK_MEMORY, '0')
  assert.equal(findGrok({ platform: 'linux', environment: { PATH: '', HOME: '/home/me' }, exists: file => file === '/home/me/.grok/bin/grok' }), '/home/me/.grok/bin/grok')
  assert.equal(findGrok({ platform: 'win32', environment: { Path: '', USERPROFILE: 'C:\\Users\\me', BUDGET_TERMINAL_GROK_PATH: 'D:\\grok.exe' }, exists: file => file === 'D:\\grok.exe' }), 'D:\\grok.exe')
  const claudeRows = claudeCodeModels([{ value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default' }, { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5', supportedEffortLevels: ['low', 'medium', 'turbo'] }, { value: 'bad id!', displayName: 'X' }])
  assert.deepEqual(claudeRows.map(model => [model.model, model.displayName, model.defaultReasoningEffort, model.supportedReasoningEfforts.map(mode => mode.reasoningEffort).join('/')]), [['claude-haiku-5-5', 'Claude Haiku 5.5', 'medium', 'low/medium']])
  console.log('PASS: Agents offer only the newest Claude Haiku and Codex Luna, named by version')

  // Tool arguments, results, environment and CLI discovery.
  assert.deepEqual(claudeCodeArguments({ request: '{"tickers":["AAPL"]}', other: 1 }), { request: { tickers: ['AAPL'] }, other: 1 })
  assert.deepEqual(claudeCodeArguments({ request: '{"broken"' }), { request: '{"broken"' }, 'Unparseable JSON text is left for validation to reject')
  assert.deepEqual(claudeCodeToolResult({ result: { contentItems: [{ type: 'inputText', text: 'ok' }, { type: 'inputImage', imageUrl: 'data:image/png;base64,cGl4' }] } }),
    { content: [{ type: 'text', text: 'ok' }, { type: 'image', data: 'cGl4', mimeType: 'image/png' }], isError: false })
  assert.equal(claudeCodeToolResult({ result: { contentItems: [{ type: 'inputText', text: 'denied' }], success: false } }).isError, true)
  assert.equal(claudeCodeToolResult({ error: { message: 'Only Budget Terminal tools' } }).isError, true)
  assert.deepEqual(claudeCodeEnvironment({ ANTHROPIC_API_KEY: 'x', anthropic_base_url: 'y', HOME: '/h', max_mcp_output_tokens: '2000' }), { HOME: '/h', DISABLE_AUTOUPDATER: '1', MAX_MCP_OUTPUT_TOKENS: '80000' }, 'Large tool results reach the model instead of a file it cannot read')
  assert.equal(findClaude({ platform: 'win32', environment: { Path: 'C:\\Tools', USERPROFILE: 'C:\\Users\\me' }, exists: file => file === 'C:\\Users\\me\\.local\\bin\\claude.exe' }), 'C:\\Users\\me\\.local\\bin\\claude.exe')
  assert.equal(findClaude({ platform: 'linux', environment: { PATH: '/usr/bin', HOME: '/home/me' }, exists: file => file === '/home/me/.local/bin/claude' }), '/home/me/.local/bin/claude')
  assert.equal(findCodex({ platform: 'win32', environment: { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', Path: '' }, exists: file => file === 'C:\\Users\\me\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin\\codex.exe' }), 'C:\\Users\\me\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin\\codex.exe')
  assert.equal(findCodex({ platform: 'win32', architecture: 'x64', environment: { Path: 'C:\\npm' }, exists: file => file === 'C:\\npm\\node_modules\\@openai\\codex\\vendor\\x86_64-pc-windows-msvc\\codex\\codex.exe' }), 'C:\\npm\\node_modules\\@openai\\codex\\vendor\\x86_64-pc-windows-msvc\\codex\\codex.exe', 'The native binary behind an npm shim')
  assert.equal(findCodex({ platform: 'linux', environment: { PATH: '/opt/bin', HOME: '/home/me' }, exists: file => file === '/home/me/.local/bin/codex' }), '/home/me/.local/bin/codex')
  assert.equal(findCodex({ platform: 'linux', environment: { PATH: '' }, exists: () => false }), null)
  console.log('PASS: JSON-text arguments, tool results, no API key forwarding, and Codex and Claude Code discovery on Windows and Linux')

  // Sign-in status: only a plan or method is read, never the account email.
  const claudeCommand = () => ({ file: process.execPath, args: [fakeClaude] })
  const codexCommand = () => ({ file: process.execPath, args: [fakeCodex] })
  assert.deepEqual(await new ClaudeCodeAccount(claudeCommand).status(), { installed: true, signedIn: true, plan: 'pro' })
  assert.deepEqual(await new CodexAccount(codexCommand).status(), { installed: true, signedIn: true, plan: 'ChatGPT' })
  process.env.FAKE_CODEX_SIGNED_OUT = '1'
  assert.deepEqual(await new CodexAccount(codexCommand).status(), { installed: true, signedIn: false })
  delete process.env.FAKE_CODEX_SIGNED_OUT
  assert.deepEqual(await new CodexAccount(() => null).status(), { installed: false, signedIn: false })
  const grokCommand = () => ({ file: process.execPath, args: [fakeGrok] })
  assert.deepEqual(await new GrokAccount(grokCommand).status(), { installed: true, signedIn: true })
  process.env.FAKE_GROK_SIGNED_OUT = '1'
  assert.deepEqual(await new GrokAccount(grokCommand).status(), { installed: true, signedIn: false })
  delete process.env.FAKE_GROK_SIGNED_OUT
  assert.deepEqual(await new GrokAccount(() => null).status(), { installed: false, signedIn: false })
  console.log('PASS: CLI sign-in status without account details')

  // Both CLIs through the real Agents service.
  const evidence: unknown[] = []
  const routes = new Map<Operation, (request: unknown) => unknown>([['portfolio', request => { evidence.push(request); return ok({ portfolios: [], evidenceTail: 'CLI_EVIDENCE' }, 'fixture') }]])
  const offlineOllama = () => new OllamaAccount({ locate: () => null, fetch: async () => { throw new TypeError('fetch failed') } })
  const accounts = { codex: new CodexAccount(codexCommand), claude: new ClaudeCodeAccount(claudeCommand), grok: new GrokAccount(grokCommand) }
  const factory = (codex = accounts.codex, claude = accounts.claude, ollama = offlineOllama(), grok = accounts.grok) => (receive: (packet: any) => void, disconnected: (error: string) => void) => new CliAgentClient({
    codex: (forward, lost) => new CodexAgent(codex, directory, forward, lost),
    'claude-code': (forward, lost) => new ClaudeCodeClient(claude, join(directory, 'claude-code'), forward, lost),
    grok: (forward, lost) => new GrokClient(grok, join(directory, 'grok'), forward, lost),
    ollama: (forward, lost) => new OllamaClient(ollama, forward, lost),
  }, receive, disconnected)
  const service = new AgentsService({ cwd: directory, routes, clientFactory: factory() })
  await service.command({ type: 'connect' })
  assert(service.snapshot().connected, service.snapshot().error)
  assert.deepEqual(service.snapshot().models.map(model => [model.id, model.name]), [['claude-code/claude-haiku-5-5', 'Claude Haiku 5.5 · Claude Code'], ['codex/gpt-6-luna', 'GPT-6-Luna · Codex'], ['grok/grok-4-1-fast', 'Grok 4.1 Fast · Grok Build']])
  assert.equal(service.snapshot().model, 'claude-code/claude-haiku-5-5', 'With no saved choice, Agents start on Claude Haiku')
  // Connecting only checks sign-in and lists models: no conversation process, no Budget Terminal MCP session, no prompt.
  assert.deepEqual(records().filter(entry => entry.cli === 'claude' && entry.type === 'start').map(entry => entry.args.includes('--mcp-config')), [false], 'Connecting runs only the model listing')
  assert(!records().some(entry => entry.type === 'tools' || entry.type === 'user'), 'Connecting loads no Budget Terminal tools and sends no prompt')
  assert(!records().some(entry => entry.cli === 'codex' && entry.method === 'thread/start'), 'Connecting starts no Codex conversation')
  assert(!records().some(entry => entry.cli === 'grok' && entry.type === 'start'), 'Connecting lists Grok models and does not start a conversation')
  await service.command({ type: 'newChat' })
  assert(!records().some(entry => entry.type === 'tools'), 'New chat waits for the next prompt')

  await service.command({ type: 'send', text: 'Review my portfolio' })
  await wait(() => records().some(entry => entry.type === 'tools'), 'the Budget Terminal tool list')
  const sessions = records().filter(entry => entry.cli === 'claude' && entry.type === 'start')
  assert.equal(sessions.length, 2, 'One model listing and one conversation process')
  assert(!sessions[0].args.includes('--mcp-config') && sessions[0].args[sessions[0].args.indexOf('--tools') + 1] === '', 'The model listing runs with no tools')
  const args: string[] = sessions[1].args
  for (const flag of ['-p', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands', '--include-partial-messages']) assert(args.includes(flag), `${flag} is passed`)
  assert(!args.includes('--safe-mode'), 'Safe mode is not used: it would drop the Budget Terminal server')
  assert.equal(args[args.indexOf('--setting-sources') + 1], '', 'No user, project or local settings load')
  assert.equal(args[args.indexOf('--tools') + 1], 'WebSearch,WebFetch', 'Only web search and fetch are built in')
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk')
  assert.deepEqual(JSON.parse(args[args.indexOf('--mcp-config') + 1]), { mcpServers: { budget_terminal: { type: 'sdk', name: 'budget_terminal' } } })
  assert.deepEqual([args[args.indexOf('--model') + 1], args[args.indexOf('--effort') + 1]], ['claude-haiku-5-5', 'medium'])
  assert.equal(sessions[1].apiKey, null, 'An Anthropic API key in the environment is not handed to Claude Code')
  assert.equal(sessions[1].mcpTokens, '80000', 'The conversation process accepts the full tool result budget of the app')
  assert(sessions[1].system.includes('inside Budget Terminal') && sessions[1].system.includes('signed-in Claude Code CLI'))
  const tools = new Map<string, boolean>(records().find(entry => entry.type === 'tools')!.tools)
  assert(tools.get('terminal_show_page') && tools.get('budget_terminal_portfolio') && tools.has('budget_terminal_options') && !tools.get('budget_terminal_options'), 'Core tools stay loaded and the rest load through tool search')
  console.log('PASS: both CLIs connect without inference or MCP; the first prompt starts Claude Code with user settings, plugins and MCP servers off and Budget Terminal tools served over stdio')
  await wait(() => !service.snapshot().busy, 'the Claude Code run')
  assert.equal(service.snapshot().error, '')
  assert.deepEqual(evidence, [{}], 'JSON-text request arguments are parsed before service validation')
  assert.deepEqual(service.snapshot().messages.filter(message => message.role === 'assistant').map(message => message.text), ['Checking the portfolio.', 'Evidence CLI_EVIDENCE confirmed.'])
  assert.deepEqual(service.snapshot().messages.findLast(message => message.run)?.run?.tools.map(tool => [tool.name, tool.status]), [['web_search', 'succeeded'], ['budget_terminal_portfolio', 'succeeded']])
  await service.command({ type: 'configure', model: 'claude-code/claude-haiku-5-5', thinking: 'high' })
  await service.command({ type: 'send', text: 'Think harder' })
  await wait(() => !service.snapshot().busy, 'the second Claude Code run')
  assert(records().some(entry => entry.type === 'control' && entry.request.subtype === 'apply_flag_settings' && entry.request.settings.effortLevel === 'high'), 'Thinking changes apply to the running session')
  console.log('PASS: Claude Code chat, Budget Terminal and web tool calls, streamed answers and thinking changes')

  await service.command({ type: 'configure', model: 'codex/gpt-6-luna', thinking: null })
  await service.command({ type: 'send', text: 'Switch to Codex' })
  await wait(() => !service.snapshot().busy, 'the Codex run')
  assert.equal(service.snapshot().error, '', 'Leaving Claude Code is not a disconnect')
  assert.equal(service.snapshot().messages.filter(message => message.role === 'assistant').at(-1)?.text, 'Codex saw CLI_EVIDENCE.')
  const codexRequests = records().filter(entry => entry.cli === 'codex' && entry.type === 'request')
  const threadStarts = codexRequests.filter(entry => entry.method === 'thread/start')
  assert.equal(threadStarts.length, 1, 'Codex starts a conversation only when its model is chosen')
  const codexThread = threadStarts[0].params
  assert.equal(codexThread.model, 'gpt-6-luna')
  assert.deepEqual([codexThread.ephemeral, codexThread.sandbox, codexThread.config['features.shell_tool'], codexThread.config['features.image_generation'], codexThread.config['mcp_servers.personal.enabled'], codexThread.config.model_reasoning_effort], [true, 'read-only', false, false, false, 'medium'])
  assert(codexThread.baseInstructions.includes('Review my portfolio') && codexThread.baseInstructions.includes('signed-in Codex CLI'), 'The new Codex conversation carries the saved chat context')
  assert(codexThread.dynamicTools.some((tool: { name: string }) => tool.name === 'terminal_show_page'))
  assert.equal(codexRequests.find(entry => entry.method === 'turn/start')?.params.model, 'gpt-6-luna', 'Codex receives its own model id')
  assert(records().some(entry => entry.cli === 'codex' && entry.type === 'toolResult' && JSON.stringify(entry.result).includes('CLI_EVIDENCE')), 'Tool replies return to Codex')
  console.log('PASS: switching to the Codex model starts a Codex conversation with saved context, its own thread settings and routed tool calls')

  process.env.XAI_API_KEY = 'xai-probe-fixture-never-forwarded'
  await service.command({ type: 'configure', model: 'grok/grok-4-1-fast', thinking: 'high' })
  await service.command({ type: 'send', text: 'Ask Grok' })
  await wait(() => !service.snapshot().busy && records().some(entry => entry.cli === 'grok' && entry.type === 'toolResult'), 'the Grok run')
  assert.equal(service.snapshot().error, '', service.snapshot().error)
  assert.equal(service.snapshot().messages.filter(message => message.role === 'assistant').at(-1)?.text, 'Checking the portfolio. Evidence CLI_EVIDENCE confirmed.')
  const grokStart = records().find(entry => entry.cli === 'grok' && entry.type === 'start')
  assert(grokStart, 'Grok agent process started')
  assert.deepEqual(grokStart.args.slice(0, 4), ['agent', '--model', 'grok-4-1-fast', 'stdio'])
  assert(!grokStart.args.includes('--always-approve') && !grokStart.args.includes('--tools'), 'Grok agent mode is not put in always-approve and is not given the headless tool allowlist')
  assert.equal(grokStart.apiKey, null, 'An xAI API key in the environment is not handed to Grok')
  assert.equal(grokStart.memory, '0')
  assert.equal(grokStart.updater, '1')
  assert.equal(grokStart.cursorMcps, '0')
  assert.equal(grokStart.claudeMcps, '0')
  const grokSession = records().find(entry => entry.cli === 'grok' && entry.method === 'session/new')
  assert(grokSession, 'Grok session was created')
  assert.equal(grokSession.params.mcpServers[0].type, 'http')
  assert.match(grokSession.params.mcpServers[0].url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/)
  assert.match(grokSession.params._meta.systemPromptOverride, /Ask Grok|signed-in Grok Build CLI|Review my portfolio/)
  assert(grokSession.params._meta.systemPromptOverride.includes('signed-in Grok Build CLI'))
  assert.equal(records().find(entry => entry.cli === 'grok' && entry.method === 'session/set_config_option')?.params.value.value, 'high', 'Thinking changes apply to the Grok session')
  const permission = records().find(entry => entry.cli === 'grok' && entry.type === 'permission')
  assert(permission, 'Grok asked for tool permission')
  assert.equal(permission.shell.optionId, 'reject', 'Shell tools are refused')
  assert.equal(permission.web.optionId, 'allow', 'Web search is allowed')
  const grokTool = records().find(entry => entry.cli === 'grok' && entry.type === 'toolResult')
  assert(grokTool, 'Grok called the loopback MCP server')
  assert.equal(grokTool.bad, 403, 'A wrong MCP token is rejected')
  assert.equal(grokTool.evil, 403, 'A cross-origin MCP request is rejected')
  assert.match(grokTool.result, /CLI_EVIDENCE/)
  assert.deepEqual(service.snapshot().messages.findLast(message => message.run)?.run?.tools.map(tool => [tool.name, tool.status]).sort(), [['budget_terminal_portfolio', 'succeeded'], ['web_search', 'succeeded']])
  console.log('PASS: Grok runs over ACP, serves Budget Terminal tools on a private loopback MCP endpoint, and refuses shell tools')
  delete process.env.XAI_API_KEY
  service.close()
  await wait(() => records().some(entry => entry.cli === 'grok' && entry.type === 'delete' && entry.id === 'grok-session-1'), 'the Grok session to be deleted')
  const promptFiles = records().filter(entry => entry.cli === 'claude' && entry.type === 'start' && entry.args.includes('--system-prompt-file')).map(entry => entry.args[entry.args.indexOf('--system-prompt-file') + 1] as string)
  await wait(() => promptFiles.every(file => !existsSync(file)), 'temporary system prompt files to be removed')

  // One CLI is enough; with neither, the error says how to sign in.
  process.env.FAKE_CLAUDE_SIGNED_OUT = '1'
  const codexOnly = new AgentsService({ cwd: directory, routes, clientFactory: factory(new CodexAccount(codexCommand), new ClaudeCodeAccount(claudeCommand), offlineOllama(), new GrokAccount(() => null)) })
  await codexOnly.command({ type: 'connect' })
  assert(codexOnly.snapshot().connected, codexOnly.snapshot().error)
  assert.deepEqual(codexOnly.snapshot().models.map(model => model.id), ['codex/gpt-6-luna'])
  assert.equal(codexOnly.snapshot().model, 'codex/gpt-6-luna')
  codexOnly.close()
  delete process.env.FAKE_CLAUDE_SIGNED_OUT
  const neither = new AgentsService({ cwd: directory, routes, clientFactory: factory(new CodexAccount(() => null), new ClaudeCodeAccount(() => null), offlineOllama(), new GrokAccount(() => null)) })
  await neither.command({ type: 'connect' })
  assert.equal(neither.snapshot().connected, false)
  assert.match(neither.snapshot().error, /None of Claude Code, Codex, Grok or Ollama is ready\. Claude Code was not found.*Codex was not found.*Grok was not found.*Ollama was not found/)
  neither.close()
  console.log('PASS: Agents connect with either CLI alone and explain how to sign in when none is ready')

  const candidate = (name: string, family: string, parameterSize: string, capabilities: string[], contextLength: number | null = 32768): OllamaCandidate => ({ name, family, parameterSize, capabilities, contextLength })
  assert.equal(suitableOllamaModel([
    candidate('llama3.1:70b', 'llama', '70.6B', ['completion', 'tools']),
    candidate('qwen3:14b', 'qwen3', '14.8B', ['completion', 'tools']),
    candidate('qwen3:8b', 'qwen3', '8.2B', ['completion', 'tools']),
    candidate('llama3.2:3b', 'llama', '3.2B', ['completion', 'tools'], 2048),
    candidate('nomic-embed-text', 'nomic-bert', '137M', ['embedding']),
  ])?.name, 'qwen3:8b', 'The suitable local model is the smallest tool-capable model in the 7B–14B band')
  assert.equal(suitableOllamaModel([
    candidate('qwen3-vl:8b', 'qwen3vl', '8.2B', ['completion', 'tools', 'vision']),
    candidate('qwen3:8b', 'qwen3', '8.2B', ['completion', 'tools']),
  ])?.name, 'qwen3:8b', 'A text twin beats a same-size vision model for Agents tools')
  assert.equal(suitableOllamaModel([candidate('qwen3-vl:8b', 'qwen3vl', '8.2B', ['completion', 'tools', 'vision'])])?.name, 'qwen3-vl:8b', 'A vision model is still used when it is the only tool-capable install')
  assert.equal(suitableOllamaModel([candidate('llama3.2:3b', 'llama', '3.2B', ['completion', 'tools'])])?.name, 'llama3.2:3b')
  assert.equal(suitableOllamaModel([candidate('nomic-embed-text', 'nomic-bert', '137M', ['embedding'])]), null)
  assert.deepEqual(filterOllamaTools([
    { name: 'terminal_show_page' }, { name: 'budget_terminal_portfolio_briefing' }, { name: 'budget_terminal_options' }, { name: 'terminal_trackers' },
  ]).map(tool => tool.name), ['terminal_show_page', 'budget_terminal_portfolio_briefing'], 'Ollama keeps everyday tools and drops the rest of the catalog')
  assert.equal(agentFailureReason(new Error(ollamaNoModel)), ollamaNoModel, 'Ollama setup failures stay readable in run details')
  assert.equal(agentFailureReason(new Error('Ollama returned HTTP 500.')), 'Ollama returned HTTP 500.')
  assert.equal(agentFailureReason(new Error('Ollama stopped responding. Select Check again.')), 'Ollama stopped responding. Select Check again.')
  assert.equal(agentFailureReason(new Error('Ollama completed without an answer.')), 'Ollama completed without an answer.')
  assert.equal(ollamaEndpoint({}).origin, 'http://127.0.0.1:11434')
  assert.equal(ollamaEndpoint({ OLLAMA_HOST: '127.0.0.1:11435' }).origin, 'http://127.0.0.1:11435')
  assert.equal(ollamaEndpoint({ OLLAMA_HOST: 'http://10.1.2.3:11434' }).origin, 'http://127.0.0.1:11434', 'A non-loopback Ollama host is ignored')
  assert.equal(ollamaEndpoint({ OLLAMA_HOST: 'https://127.0.0.1:11434' }).protocol, 'http:')
  const serveEnv = ollamaServeEnvironment(new URL('http://127.0.0.1:11435/'), { OLLAMA_KEEP_ALIVE: '-1', OLLAMA_HOST: 'http://10.1.2.3:11434', PATH: '/usr/bin', ANTHROPIC_API_KEY: 'secret', OPENAI_API_KEY: 'secret' })
  assert.equal(serveEnv.OLLAMA_HOST, '127.0.0.1:11435')
  assert.equal(serveEnv.OLLAMA_KEEP_ALIVE, '0', 'A server Budget Terminal starts does not keep models loaded')
  assert.equal(serveEnv.PATH, '/usr/bin')
  assert.equal(serveEnv.ANTHROPIC_API_KEY, undefined)
  assert.equal(serveEnv.OPENAI_API_KEY, undefined)
  assert.equal(findOllama({ platform: 'linux', environment: { PATH: '', HOME: '/home/me' }, exists: file => file === '/home/me/.local/bin/ollama' }), '/home/me/.local/bin/ollama')
  assert.equal(findOllama({ platform: 'win32', environment: { PATH: '', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', BUDGET_TERMINAL_OLLAMA_PATH: 'D:\\ollama.exe' }, exists: file => file === 'D:\\ollama.exe' }), 'D:\\ollama.exe')
  assert.equal(findOllama({ platform: 'linux', environment: { PATH: '' }, exists: () => false }), null)
  const discrete = (name: string, vendorId?: string) => hasDiscreteGpu([{ name, vendorId }])
  assert.equal(discrete('NVIDIA GeForce RTX 4070', '10de'), true)
  assert.equal(discrete('', '10de'), true, 'An unnamed NVIDIA adapter is still a discrete GPU')
  assert.equal(discrete('AMD Radeon RX 7800 XT', '1002'), true)
  assert.equal(discrete('AMD Radeon Pro W6800'), true)
  assert.equal(discrete('Intel Arc A770', '8086'), true)
  assert.equal(discrete('Intel(R) UHD Graphics 770', '8086'), false)
  assert.equal(discrete('Intel(R) Iris(R) Xe Graphics'), false)
  assert.equal(discrete('AMD Radeon(TM) Graphics', '1002'), false)
  assert.equal(discrete('', '1002'), false, 'An unnamed AMD adapter is not assumed to be discrete')
  assert.equal(discrete('Microsoft Basic Display Adapter'), false)
  assert.equal(discrete('VMware SVGA 3D'), false)
  assert.equal(hasDiscreteGpu([]), false)
  const windowsAdapters = `
HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0000
    DriverDesc    REG_SZ    Intel(R) UHD Graphics 770
    MatchingDeviceId    REG_SZ    PCI\\VEN_8086&DEV_A780&SUBSYS_00000000&REV_00
HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0001
    DriverDesc    REG_SZ    NVIDIA GeForce RTX 4070
    MatchingDeviceId    REG_SZ    PCI\\VEN_10DE&DEV_2782&SUBSYS_88701043&REV_A1
`
  assert.equal(hasDiscreteGpu(parseWindowsDisplayDrivers(windowsAdapters)), true)
  assert.equal(hasDiscreteGpu(parseWindowsDisplayDrivers(windowsAdapters.split('0001')[0])), false)
  const pciIds = '10de  NVIDIA Corporation\n\t2782  AD104 [GeForce RTX 4070]\n8086  Intel Corporation\n\ta780  Raptor Lake-S [UHD Graphics 770]\n1002  Advanced Micro Devices, Inc.\n\t164e  Raphael [Radeon Graphics]\n\t744c  Navi 31 [Radeon RX 7900 XT]\n'
  assert.match(pciDeviceName(pciIds, '0x10de', '2782'), /RTX 4070/)
  assert.equal(hasDiscreteGpu(gpusFromPci([{ vendorId: '8086', deviceId: 'a780' }, { vendorId: '1002', deviceId: '164e' }], pciIds)), false)
  assert.equal(hasDiscreteGpu(gpusFromPci([{ vendorId: '1002', deviceId: '744c' }], pciIds)), true)
  const sysfs = join(directory, 'pci')
  await mkdir(join(sysfs, '0000:00:02.0'), { recursive: true })
  await mkdir(join(sysfs, '0000:01:00.0'), { recursive: true })
  await writeFile(join(sysfs, '0000:00:02.0', 'class'), '0x030000\n')
  await writeFile(join(sysfs, '0000:00:02.0', 'vendor'), '0x8086\n')
  await writeFile(join(sysfs, '0000:00:02.0', 'device'), '0xa780\n')
  await writeFile(join(sysfs, '0000:01:00.0', 'class'), '0x030000\n')
  await writeFile(join(sysfs, '0000:01:00.0', 'vendor'), '0x10de\n')
  await writeFile(join(sysfs, '0000:01:00.0', 'device'), '0x2782\n')
  await writeFile(join(sysfs, '0000:01:00.0', 'unrelated'), 'skip')
  assert.equal(hasDiscreteGpu(await readLinuxGpus(sysfs, pciIds)), true)
  assert.equal(hasDiscreteGpu(await readLinuxGpus(join(sysfs, '0000:00:02.0'), '')), false, 'A directory that is not a PCI tree yields no discrete GPU')
  console.log('PASS: Ollama model choice, loopback-only endpoint, binary discovery and discrete GPU requirement on Windows and Linux')

  const chats: { model?: string; think?: boolean; keep_alive?: unknown; tools?: { function: { name: string } }[]; authorization?: string; host?: string; local?: boolean; webResearch?: boolean; everydayCatalog?: boolean; fullCatalog?: boolean; portfolioFirst?: boolean }[] = []
  const unloads: { model?: string; keep_alive?: unknown; prompt?: unknown; stream?: unknown }[] = []
  let stallChat = false
  let holdUnloads = false
  const parked: { chat: ServerResponse | null; unload: (() => void) | null } = { chat: null, unload: null }
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
      if (req.url === '/api/tags') {
        res.end(JSON.stringify({ models: [
          { name: 'llama3.1:70b', details: { family: 'llama', parameter_size: '70.6B' } },
          { name: 'qwen3:8b', details: { family: 'qwen3', parameter_size: '8.2B' } },
          { name: 'nomic-embed-text', details: { family: 'nomic-bert', parameter_size: '137M' } },
        ] }))
        return
      }
      if (req.url === '/api/show') {
        const embed = body.model === 'nomic-embed-text'
        res.end(JSON.stringify({ capabilities: embed ? ['embedding'] : ['completion', 'tools', 'thinking'], model_info: { 'qwen3.context_length': 32768 } }))
        return
      }
      if (req.url === '/api/generate') {
        unloads.push({ model: body.model, keep_alive: body.keep_alive, prompt: body.prompt, stream: body.stream })
        if (holdUnloads) { parked.unload = () => res.end('{}'); return }
        res.end('{}')
        return
      }
      if (req.url === '/api/chat') {
        const prompt = JSON.stringify(body.messages ?? [])
        chats.push({
          model: body.model, think: body.think, keep_alive: body.keep_alive, tools: body.tools, authorization: req.headers.authorization, host: req.headers.host,
          local: prompt.includes('local Ollama model'), webResearch: prompt.includes('Live public web research is available'),
          everydayCatalog: prompt.includes('everyday Budget Terminal tools'), fullCatalog: prompt.includes('full validated Budget Terminal MCP tool catalog'),
          portfolioFirst: prompt.includes('budget_terminal_portfolio with request {}') && prompt.includes('portfolio_briefing'),
        })
        if (stallChat) { parked.chat = res; return }
        const answer = JSON.stringify(body).includes('CLI_EVIDENCE')
        const lines = answer
          ? [{ message: { role: 'assistant', content: 'Evidence CLI_EVIDENCE confirmed.' }, done: false }, { done: true }]
          : [
            { message: { role: 'assistant', content: 'Checking the portfolio.' }, done: false },
            { message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'budget_terminal_portfolio', arguments: { request: {} } } }] }, done: false },
            { done: true },
          ]
        res.writeHead(200, { 'content-type': 'application/x-ndjson' })
        for (const line of lines) res.write(`${JSON.stringify(line)}\n`)
        res.end()
        return
      }
      res.writeHead(404).end()
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  try {
    const rtx = async () => ({ devices: [{ name: 'NVIDIA GeForce RTX 4070', vendorId: '10de' }], failed: false })
    let up = false
    const starts: string[] = []
    const coldFetch: typeof fetch = async (input, init) => {
      if (!up) throw new TypeError('fetch failed')
      return fetch(input, init)
    }
    const cold = new OllamaAccount({
      locate: () => '/usr/bin/ollama',
      endpoint: () => new URL(`http://127.0.0.1:${port}/`),
      gpus: rtx,
      fetch: coldFetch,
      serve: async binary => { starts.push(binary); up = true },
    })
    assert.deepEqual(await cold.status(), { installed: true, signedIn: true, local: true })
    assert.deepEqual(starts, ['/usr/bin/ollama'], 'A stopped Ollama server is started without user input')
    assert.equal(chats.length, 0, 'Starting Ollama does not run a model')
    assert.equal(unloads.length, 0, 'Starting Ollama does not load a model')
    cold.forget()
    assert.deepEqual(await cold.status(), { installed: true, signedIn: true, local: true })
    assert.equal(starts.length, 1, 'A server that is already up is not started again')
    let integratedStarts = 0
    const noGpu = await new OllamaAccount({
      locate: () => '/usr/bin/ollama',
      gpus: async () => ({ devices: [{ name: 'Intel(R) UHD Graphics 770', vendorId: '8086' }], failed: false }),
      fetch: async () => { throw new TypeError('fetch failed') },
      serve: async () => { integratedStarts++ },
    }).status()
    assert.equal(integratedStarts, 0, 'Integrated graphics do not start Ollama')
    assert.match(noGpu.error ?? '', /needs a discrete GPU/)
    let missingStarts = 0
    const missing = await new OllamaAccount({
      locate: () => null,
      gpus: rtx,
      fetch: async () => { throw new TypeError('fetch failed') },
      serve: async () => { missingStarts++ },
    }).status()
    assert.deepEqual(missing, { installed: false, signedIn: false, local: true })
    assert.equal(missingStarts, 0, 'A missing binary is not started')
    const ollama = new OllamaAccount({ locate: () => null, endpoint: () => new URL(`http://127.0.0.1:${port}/`), gpus: rtx })
    assert.deepEqual(await ollama.status(), { installed: true, signedIn: true, local: true })
    const integrated = new OllamaAccount({ locate: () => '/usr/bin/ollama', endpoint: () => new URL(`http://127.0.0.1:${port}/`), gpus: async () => ({ devices: [{ name: 'Intel(R) UHD Graphics 770', vendorId: '8086' }], failed: false }) })
    const blocked = await integrated.status()
    assert.equal(blocked.installed, true)
    assert.equal(blocked.signedIn, false)
    assert.match(blocked.error ?? '', /needs a discrete GPU/)
    const unreadable = await new OllamaAccount({ locate: () => '/usr/bin/ollama', endpoint: () => new URL(`http://127.0.0.1:${port}/`), gpus: async () => ({ devices: [], failed: true }) }).status()
    assert.match(unreadable.error ?? '', /could not be read/)
    const local = new AgentsService({ cwd: directory, routes, clientFactory: factory(new CodexAccount(() => null), new ClaudeCodeAccount(() => null), ollama, new GrokAccount(() => null)) })
    await local.command({ type: 'connect' })
    assert.equal(local.snapshot().error, '')
    assert.deepEqual(local.snapshot().models.map(model => [model.id, model.name]), [['ollama/qwen3:8b', 'Qwen3 8.2B · Ollama']])
    assert.equal(local.snapshot().model, 'ollama/qwen3:8b', 'With only Ollama ready, Agents start on the suitable local model')
    assert.equal(chats.length, 0, 'Connecting does not run inference')
    assert.equal(unloads.length, 0, 'Connecting does not load a model')
    const callsBefore = evidence.length
    await local.command({ type: 'send', text: 'Review my portfolio' })
    await wait(() => !local.snapshot().busy, 'the Ollama run')
    assert.equal(local.snapshot().error, '', local.snapshot().error)
    assert.equal(local.snapshot().messages.filter(message => message.role === 'assistant').at(-1)?.text, 'Evidence CLI_EVIDENCE confirmed.')
    assert.deepEqual(evidence.slice(callsBefore), [{}])
    assert.equal(chats[0]?.model, 'qwen3:8b')
    assert.equal(chats[0]?.think, false)
    assert.equal(chats[0]?.keep_alive, '2m')
    assert.equal(chats.length, 2, 'A tool call and the answer stay in one turn')
    assert.equal(unloads.length, 1, 'The model is unloaded once the reply finishes')
    assert.equal(unloads[0]?.model, 'qwen3:8b')
    assert.equal(unloads[0]?.keep_alive, 0)
    assert.equal(unloads[0]?.stream, false, 'Unload waits for a finished response instead of a stream')
    assert.equal(unloads[0]?.prompt, undefined, 'Unloading does not send a prompt')
    assert.equal(chats[0]?.authorization, undefined, 'No API key is sent to Ollama')
    assert.match(chats[0]?.host ?? '', /^127\.0\.0\.1:/)
    assert(chats[0]?.tools?.some(tool => tool.function.name === 'terminal_show_page'), 'Budget Terminal tools are offered as functions')
    assert(chats[0]?.tools?.some(tool => tool.function.name === 'budget_terminal_portfolio_briefing'), 'Everyday portfolio research stays loaded for Ollama')
    assert(!chats[0]?.tools?.some(tool => tool.function.name === 'budget_terminal_options'), 'Ollama does not receive the full MCP catalog')
    assert(chats[0]?.tools && chats[0].tools.length <= 30, 'Ollama keeps a small everyday tool list')
    assert.equal(chats[0]?.local, true, 'The local model is told it has no web search')
    assert.equal(chats[0]?.webResearch, false, 'Ollama is not told that live web research is available')
    assert.equal(chats[0]?.everydayCatalog, true, 'Ollama is told it has the everyday tool list, not the full catalog')
    assert.equal(chats[0]?.fullCatalog, false, 'Ollama is not told it has the full MCP catalog')
    assert.equal(chats[0]?.portfolioFirst, true, 'Ollama is told to read portfolio before portfolio_briefing')
    await local.command({ type: 'configure', model: 'ollama/qwen3:8b', thinking: 'on' })
    await local.command({ type: 'send', text: 'Think first' })
    await wait(() => !local.snapshot().busy && chats.some(chat => chat.think === true), 'the thinking Ollama run')
    assert.equal(local.snapshot().error, '')
    assert.equal(unloads.length, 2, 'Each finished reply unloads the model')
    assert.equal(unloads[1]?.keep_alive, 0)
    local.close()
    const vision = new OllamaClient(ollama, () => {}, () => {})
    await vision.start()
    await vision.request('account/read', {})
    const thread = await vision.request('thread/start', { model: 'qwen3:8b', baseInstructions: 'Be brief.', dynamicTools: [] })
    await assert.rejects(() => vision.request('turn/start', { threadId: thread.thread?.id, input: [{ type: 'text', text: 'Look' }, { type: 'image', url: 'data:image/png;base64,aaaa' }] }), /text only/)
    vision.close()
    stallChat = true
    holdUnloads = true
    const stopped = new AgentsService({ cwd: directory, routes, clientFactory: factory(new CodexAccount(() => null), new ClaudeCodeAccount(() => null), ollama, new GrokAccount(() => null)) })
    await stopped.command({ type: 'connect' })
    const chatsBefore = chats.length
    const unloadsBefore = unloads.length
    const held = stopped.command({ type: 'send', text: 'Hold this reply' })
    await wait(() => chats.length === chatsBefore + 1, 'the stalled Ollama chat')
    await stopped.command({ type: 'stop' })
    await held
    await wait(() => unloads.length === unloadsBefore + 1, 'the unload after Stop')
    parked.chat?.end()
    stallChat = false
    await stopped.command({ type: 'connect' })
    await stopped.command({ type: 'send', text: 'CLI_EVIDENCE after stop' })
    await new Promise(resolve => setTimeout(resolve, 80))
    assert.equal(chats.length, chatsBefore + 1, 'The next reply waits until the stopped turn finishes unloading')
    assert(parked.unload, 'The unload from Stop is still in flight')
    parked.unload()
    await wait(() => chats.length === chatsBefore + 2 && !stopped.snapshot().busy, 'the reply after Stop')
    assert.equal(stopped.snapshot().error, '')
    stopped.close()
    holdUnloads = false
    console.log('PASS: Ollama starts itself without inference, calls a Budget Terminal tool, streams the answer, unloads the model and stays on loopback')
  } finally { await new Promise<void>(resolve => server.close(() => resolve())) }
} finally {
  process.env.FAKE_CLI_LOG = saved.log
  if (saved.key === undefined) delete process.env.ANTHROPIC_API_KEY
  else process.env.ANTHROPIC_API_KEY = saved.key
  process.env.APPDATA = previous.APPDATA
  process.env.LOCALAPPDATA = previous.LOCALAPPDATA
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
}
