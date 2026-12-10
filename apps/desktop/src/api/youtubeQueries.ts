import type { YouTubeVideo } from '@shared/contract'
import { reads } from './reads'
import { useRead } from './useRead'

export function useYouTube(tickers: string[]) {
  return useRead(reads.youtube(tickers), { enabled: tickers.length > 0, refetchInterval: false, retry: false })
}

export function useYouTubeThumbnail(video: Pick<YouTubeVideo, 'videoId' | 'thumbnailUrl'> | null) {
  const videoId = video?.videoId ?? ''
  const thumbnailUrl = video?.thumbnailUrl ?? ''
  return useRead(reads.youtubeThumbnail({ videoId, thumbnailUrl }), {
    enabled: Boolean(video && (videoId || thumbnailUrl)),
    refetchInterval: false,
    retry: false,
  })
}
