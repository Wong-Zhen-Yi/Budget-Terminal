/** The service contract: no host imports, typed operations, and state-change events. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { Envelope, PortfolioPayload, QuotesPayload, QuotesRequest } from '../electron/shared/contract.js'
import { SERVICE_EVENT_TYPES, serviceEventsFor, type ServiceContract, type ServiceEvent, type ServiceOperationName, type ServiceRequest, type ServiceResponse } from '../electron/shared/contracts/index.js'
import { publishSavedDataChanged } from '../electron/services/savedDataEvents.js'
import { subscribeServiceEvents } from '../electron/services/serviceEvents.js'

// Compile-time: the contract follows DesktopApi, so a changed method changes every client.
type Same<A, B> = [A] extends [B] ? [B] extends [A] ? true : false : false
const typed: [
  Same<ServiceRequest<'quotes'>, QuotesRequest>,
  Same<ServiceResponse<'quotes'>, Envelope<QuotesPayload>>,
  Same<ServiceRequest<'portfolio'>, undefined>,
  Same<ServiceResponse<'portfolio'>, Envelope<PortfolioPayload>>,
  Same<keyof ServiceContract, ServiceOperationName>,
] = [true, true, true, true, true]
assert.equal(typed.length, 5)

// Follow every value and type import from the contracts module.
const seen = new Set<string>()
const pending = [
  resolve(import.meta.dirname, '../electron/shared/contracts/index.ts'),
  resolve(import.meta.dirname, '../electron/shared/savedSchemas.ts'),
]
while (pending.length) {
  const file = pending.pop()!
  if (seen.has(file)) continue
  seen.add(file)
  const source = readFileSync(file, 'utf8')
  for (const [, name] of source.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g)) {
    assert(!/^(electron|react|react-dom|node:.*)(\/.*)?$/.test(name), `${file} imports ${name}`)
    if (name.startsWith('.') && !name.endsWith('.json')) pending.push(join(dirname(file), name.replace(/\.js$/, '.ts')))
  }
}
assert(seen.size > 10, 'The import walk must cover the shared contract')

// Watchlists live in the portfolio document but have their own event.
const types = (...args: Parameters<typeof serviceEventsFor>) => serviceEventsFor(...args).map(event => event.type)
assert.deepEqual(types({ domains: ['portfolio', 'settings'] }, 'setCash'), ['portfolio.updated', 'settings.updated'])
assert.deepEqual(types({ domains: ['portfolio', 'settings'], portfolioMetadataOnly: true }, 'setChartsWatchlists'), ['watchlist.updated', 'settings.updated'])
assert.deepEqual(types({ domains: ['portfolio'] }), ['portfolio.updated', 'watchlist.updated'], 'An import or file edit may change both')
assert.deepEqual(serviceEventsFor({ domains: ['portfolio'], portfolioMetadataOnly: true }, 'rename'), [{ type: 'portfolio.updated', metadataOnly: true }])
assert.deepEqual(types({ domains: ['articles', 'cards', 'personalFinance'] }, 'add'), ['articles.updated', 'cards.updated', 'personalFinance.updated'])

// The live hub numbers events, carries no records, and stops when asked.
const events: ServiceEvent[] = []
const stop = subscribeServiceEvents(event => events.push(event))
const stopThrowing = subscribeServiceEvents(() => { throw new Error('fixture') })
const warn = console.warn
console.warn = () => {}
publishSavedDataChanged(['portfolio', 'settings'], true, 'rename')
publishSavedDataChanged(['cards'])
console.warn = warn
assert.deepEqual(events.map(event => event.type), ['portfolio.updated', 'settings.updated', 'cards.updated'])
assert.deepEqual(events.map(event => event.sequence - events[0].sequence), [0, 1, 2])
for (const event of events) {
  assert((SERVICE_EVENT_TYPES as readonly string[]).includes(event.type))
  assert(Object.keys(event).every(key => ['type', 'sequence', 'at', 'metadataOnly'].includes(key)), 'Events must not carry records')
}
stop()
stopThrowing()
publishSavedDataChanged(['cards'])
assert.equal(events.length, 3)

console.log(`PASS: service contract is free of React, Electron and Node imports (${seen.size} files), typed operations, and state-change events`)
