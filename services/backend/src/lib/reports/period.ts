import {endOfDay, endOfMonth, format, startOfDay, startOfMonth, subMonths} from 'date-fns';
import {fromZonedTime, toZonedTime} from 'date-fns-tz';
import type {IReportPeriod} from './types';

/** Returns the last completed calendar month in the supplied timezone. */
export function getPreviousMonthPeriod(now: Date, timeZone: string): IReportPeriod {
  const zonedNow = toZonedTime(now, timeZone);
  const previousMonth = subMonths(zonedNow, 1);
  return monthPeriod(previousMonth, timeZone);
}

export function selectedMonthPeriod(key: string, timeZone: string) {
  const date = new Date(2000, 0, 1, 12);
  date.setFullYear(Number(key.slice(0, 4)), Number(key.slice(5)) - 1, 1);
  return monthPeriod(date, timeZone);
}
export function currentMonth(now: Date, timeZone: string) {
  return format(toZonedTime(now, timeZone), 'yyyy-MM');
}
function monthPeriod(previousMonth: Date, timeZone: string): IReportPeriod {
  const monthStart = startOfMonth(previousMonth);
  const monthEnd = endOfMonth(previousMonth);
  return {
    key: format(monthStart, 'yyyy-MM'),
    startDate: format(monthStart, 'yyyy-MM-dd'),
    endDate: format(monthEnd, 'yyyy-MM-dd'),
    from: fromZonedTime(startOfDay(monthStart), timeZone),
    to: fromZonedTime(endOfDay(monthEnd), timeZone),
  };
}

/** Formats a month key for email subjects without emitting financial data. */
export function formatReportMonth(periodKey: string, language: string): string {
  const [year, month] = periodKey.split('-').map(Number);
  const locale = language === 'de_DE' ? 'de-DE' : 'en-US';
  return new Intl.DateTimeFormat(locale, {month: 'long', year: 'numeric', timeZone: 'UTC'}).format(
    new Date(Date.UTC(year, (month ?? 1) - 1, 1)),
  );
}

/** Checks the spec rule that a period must end after the latest opt-in timestamp. */
export function isPeriodEligible(period: IReportPeriod, optedInAt: Date | null): boolean {
  if (!optedInAt) return false;
  return period.to.getTime() >= optedInAt.getTime();
}
