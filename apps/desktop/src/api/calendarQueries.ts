import { calendarToday } from '@shared/calendar'
import type { CalendarMonthRequest, EarningsCalendarRequest } from '@shared/contract'
import { reads } from './reads'
import { useRead } from './useRead'

/** Use the current US month and skip portfolio company lookups for Macro. */
export function macroCalendarRequest(today = calendarToday('est')): CalendarMonthRequest {
  const [year, month] = today.split('-').map(Number)
  return { tickers: [], year, month }
}

export function useCalendarMonth(request: Omit<CalendarMonthRequest, 'force'>, enabled = true) {
  return useRead(reads.calendarMonth(request), { enabled, refetchInterval: false, placeholderData: previous => previous })
}

export function useEarningsCalendar(request: Omit<EarningsCalendarRequest, 'force'>, enabled: boolean) {
  return useRead(reads.earningsCalendar(request), { enabled, refetchInterval: false, placeholderData: previous => previous })
}
