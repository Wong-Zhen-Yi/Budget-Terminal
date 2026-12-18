import { validateTickerSymbol } from '@shared/inputValidation'
import { create } from 'zustand'

export interface Destination {
  id: string
  symbol?: string
  action?: 'add' | 'exposure' | 'backup' | 'journal'
  label: string
  implemented: boolean
}

export const useCommand = create<{ pending?: Destination }>(() => ({}))

export function takeCommand(page: string) {
  const { pending } = useCommand.getState()
  if (pending?.id !== page) return
  useCommand.setState({ pending: undefined })
  return pending
}

const shortcuts: [string, string, string, Destination['action']?][] = [
  ['portfolio', 'Add holding', 'add position buy stock', 'add'],
  ['portfolio', 'Portfolio exposure', 'performance contribution sector stress', 'exposure'],
  ['settings', 'Backups & saved data', 'restore recovery import export', 'backup'],
  ['articles', 'Investment journal', 'thesis research notes', 'journal'],
  ['personal-finance', 'Net worth', 'budget debt cash'],
  ['calendar', 'Earnings calendar', 'events'],
]

const research = [
  ['stocks', 'Research'], ['fundamentals', 'Fundamentals'], ['charts', 'Charts'],
  ['valuation', 'Valuation'], ['options', 'Options'], ['articles', 'Journal'],
]

export function paletteCommands(text: string, tabs: Destination[]): Destination[] {
  const query = text.trim().toLowerCase()
  if (!query) return []
  const results: Destination[] = []
  const add = (entry: Destination) => {
    if (tabs.some(tab => tab.implemented && tab.id === entry.id)) results.push(entry)
  }
  for (const [id, label, keywords, action] of shortcuts) {
    if ((label.toLowerCase() + ' ' + keywords).includes(query)) add({ id, label, action, implemented: true })
  }
  const parts = query.split(/\s+/)
  if (parts.length <= 2) {
    for (const [id, label] of research) {
      const term = label.toLowerCase()
      const [ticker, verb] = parts.length === 2 && term.startsWith(parts[0]) && !term.startsWith(parts[1])
        ? [parts[1], parts[0]] : parts
      const parsed = validateTickerSymbol(ticker)
      if (!parsed.ok || (verb && !term.startsWith(verb))) continue
      const symbol = parsed.ticker
      add({ id, label: symbol + ' · ' + label, symbol, action: id === 'articles' ? 'journal' : undefined, implemented: true })
    }
  }
  return results
}
