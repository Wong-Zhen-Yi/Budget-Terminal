import { useEffect } from 'react'
import { useSp500Incorporation } from '@/api/sp500Queries'
import type { PanelStatus } from '@/components/chrome/StatusBar'
import { IncorporationMap } from '@/components/sp500/IncorporationMap'

export function Sp500MapPage({ onStatusChange }: { onStatusChange: (panels: PanelStatus[], sourcePath: string) => void }) {
  const { data, error, isFetching, isEnabled } = useSp500Incorporation()
  useEffect(() => {
    onStatusChange([{ label: 'S&P500 incorporation', envelope: data, error, enabled: isEnabled, loading: isFetching }], '')
  }, [onStatusChange, data, error, isEnabled, isFetching])

  return <div className="sp-incorporation-page flex min-h-0 flex-1 flex-col overflow-auto p-2 text-text">
    <IncorporationMap data={data?.data.incorporation} source={data?.data.source} />
  </div>
}
