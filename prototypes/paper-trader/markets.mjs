export const assets = {
  'BTC-USD':'Bitcoin', 'ETH-USD':'Ethereum', AAPL:'Apple', NVDA:'NVIDIA',
  MSFT:'Microsoft', TSLA:'Tesla', AMZN:'Amazon', GOOGL:'Alphabet', META:'Meta', AMD:'AMD'
}
export const cryptoAsset = symbol => symbol.endsWith('-USD')
export const ticker = symbol => symbol.replace('-USD','')
export const day = 86400
export function validateCandle(b, previous) {
  const {time,open,high,low,close,volume} = b
  if (![time,open,high,low,close,volume].every(Number.isFinite) || low <= 0 || volume < 0 ||
      high < Math.max(open,close) || low > Math.min(open,close) || time <= (previous?.time ?? 0)) {
    throw Error('Invalid OHLCV at ' + time)
  }
  return b
}
