import type { OptionsSource } from './adapter.js'
import { optionsSource } from './registry.js'

export const getOptions: OptionsSource['top'] = (symbol, force) => optionsSource().top(symbol, force)
export const getOptionsChain: OptionsSource['chain'] = (...request) => optionsSource().chain(...request)
export const getOptionsExpirations: OptionsSource['expirations'] = (...request) => optionsSource().expirations(...request)
export const getOptionQuotes: OptionsSource['marks'] = request => optionsSource().marks(request)
