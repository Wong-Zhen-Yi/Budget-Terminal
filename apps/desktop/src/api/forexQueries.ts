import { useEffect, useState } from 'react'
import type { ForexPair, ForexRange } from '@shared/forex'
import { FOREX_MARKET_MS, FOREX_NEWS_MS } from '@shared/forex'
import { reads } from './reads'
import { useRead } from './useRead'

export function useForex(pair: ForexPair, range: ForexRange) {
  const [visible, setVisible] = useState(() => !document.hidden)
  useEffect(() => {
    const update = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  const common = { enabled: visible, refetchIntervalInBackground: false, retry: false } as const
  const quotes = useRead(reads.forexQuotes(), { ...common, refetchInterval: visible ? FOREX_MARKET_MS : false })
  const history = useRead(reads.forexHistory(pair, range), { ...common, refetchInterval: visible ? FOREX_MARKET_MS : false })
  const news = useRead(reads.forexNews(pair), { ...common, refetchInterval: visible ? FOREX_NEWS_MS : false })
  return { quotes, history, news }
}
