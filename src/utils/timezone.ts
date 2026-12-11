export const ZAMBIA_TIMEZONE = 'Africa/Lusaka';
export const ZAMBIA_UTC_OFFSET_MINUTES = 120; // UTC+2 year-round (Central Africa Time, no DST)
export const ZAMBIA_TZ_SHORT = 'CAT';

function toValidDate(input: number | string | Date | null | undefined): Date | null {
  if (input === null || input === undefined) return null;
  if (input instanceof Date) {
    return Number.isFinite(input.getTime()) ? input : null;
  }
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) return null;
    const d = new Date(input);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return null;
    // Normalize Twelve Data datetime strings ("YYYY-MM-DD HH:MM:SS" or "YYYY-MM-DD HH:MM:SS UTC") to UTC ISO
    let normalized = trimmed;
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      normalized = `${trimmed}T00:00:00Z`;
    } else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?(\s*UTC)?$/i.test(trimmed)) {
      normalized = trimmed.replace(/\s*UTC$/i, '').replace(' ', 'T') + 'Z';
    }
    const ms = Date.parse(normalized);
    if (!Number.isFinite(ms)) return null;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  return null;
}

/**
 * Returns the UTC epoch timestamp of the Nth Sunday (1-indexed) of a given UTC month (0-11).
 */
function nthSundayUtcMs(year: number, month0: number, nth: number, utcHour: number): number {
  const firstDay = new Date(Date.UTC(year, month0, 1, 0, 0, 0));
  const firstDow = firstDay.getUTCDay(); // 0 = Sunday
  const firstSundayDate = 1 + ((7 - firstDow) % 7);
  const targetDate = firstSundayDate + (nth - 1) * 7;
  return Date.UTC(year, month0, targetDate, utcHour, 0, 0);
}

/**
 * Determines whether US Eastern Time observes Daylight Saving Time (EDT, UTC-4) vs EST (UTC-5)
 * at a given timestamp. US DST begins on the 2nd Sunday in March at 02:00 EST (07:00 UTC)
 * and ends on the 1st Sunday in November at 02:00 EDT (06:00 UTC).
 */
export function isUsEasternDst(input: number | string | Date = Date.now()): boolean {
  const d = toValidDate(input) ?? new Date();
  const ms = d.getTime();
  const year = d.getUTCFullYear();
  if (year < 2007) {
    const month = d.getUTCMonth();
    return month >= 3 && month <= 9;
  }
  const dstStartUtcMs = nthSundayUtcMs(year, 2, 2, 7); // 2nd Sunday March 07:00 UTC
  const dstEndUtcMs = nthSundayUtcMs(year, 10, 1, 6); // 1st Sunday Nov 06:00 UTC
  return ms >= dstStartUtcMs && ms < dstEndUtcMs;
}

/**
 * Determines whether UK/London observes British Summer Time (BST, UTC+1) vs GMT (UTC+0).
 * Last Sunday in March 01:00 UTC -> Last Sunday in October 01:00 UTC.
 */
export function isLondonDst(input: number | string | Date = Date.now()): boolean {
  const d = toValidDate(input) ?? new Date();
  const ms = d.getTime();
  const year = d.getUTCFullYear();
  const lastSundayUtc = (month0: number): number => {
    const lastDay = new Date(Date.UTC(year, month0 + 1, 0, 1, 0, 0));
    const dow = lastDay.getUTCDay();
    return Date.UTC(year, month0, lastDay.getUTCDate() - dow, 1, 0, 0);
  };
  const start = lastSundayUtc(2); // March
  const end = lastSundayUtc(9); // October
  return ms >= start && ms < end;
}

/**
 * Formats an epoch/ISO timestamp strictly in Zambia Central Africa Time (CAT = UTC+2).
 * Uses deterministic UTC+120m offset math (Africa/Lusaka never observes DST).
 */
export function formatZambiaCat(
  input: number | string | Date | null | undefined,
  includeSeconds = false
): string {
  const d = toValidDate(input);
  if (!d) return '—';
  const catDate = new Date(d.getTime() + ZAMBIA_UTC_OFFSET_MINUTES * 60_000);
  const yyyy = catDate.getUTCFullYear();
  const mm = String(catDate.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(catDate.getUTCDate()).padStart(2, '0');
  const hh = String(catDate.getUTCHours()).padStart(2, '0');
  const mi = String(catDate.getUTCMinutes()).padStart(2, '0');
  const ss = String(catDate.getUTCSeconds()).padStart(2, '0');
  return includeSeconds
    ? `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} ${ZAMBIA_TZ_SHORT}`
    : `${yyyy}-${mm}-${dd} ${hh}:${mi} ${ZAMBIA_TZ_SHORT}`;
}

export function formatZambiaCatTime(
  input: number | string | Date | null | undefined,
  includeSeconds = true
): string {
  const d = toValidDate(input);
  if (!d) return '—';
  const catDate = new Date(d.getTime() + ZAMBIA_UTC_OFFSET_MINUTES * 60_000);
  const hh = String(catDate.getUTCHours()).padStart(2, '0');
  const mi = String(catDate.getUTCMinutes()).padStart(2, '0');
  const ss = String(catDate.getUTCSeconds()).padStart(2, '0');
  return includeSeconds ? `${hh}:${mi}:${ss} ${ZAMBIA_TZ_SHORT}` : `${hh}:${mi} ${ZAMBIA_TZ_SHORT}`;
}

export function formatUtcTimestampLabel(
  input: number | string | Date | null | undefined,
  includeSeconds = false
): string {
  const d = toValidDate(input);
  if (!d) return '—';
  const iso = d.toISOString();
  return includeSeconds ? `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC` : `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

export function formatUtcAndCatSummary(
  input: number | string | Date | null | undefined
): { utc: string; cat: string; shortCombined: string } {
  const d = toValidDate(input);
  if (!d) {
    return { utc: '—', cat: '—', shortCombined: 'Unavailable' };
  }
  const utc = formatUtcTimestampLabel(d, false);
  const cat = formatZambiaCat(d, false);
  return {
    utc,
    cat,
    shortCombined: `${cat} (${utc.slice(11)})`,
  };
}

export interface UsToZambiaConversionInfo {
  readonly isUsDst: boolean;
  readonly usTimezoneLabel: 'EDT (UTC-4)' | 'EST (UTC-5)';
  readonly hoursAhead: 6 | 7;
  readonly zambiaNowText: string;
  readonly utcNowText: string;
  readonly usEasternNowText: string;
  readonly typicalMacroWindowNote: string;
  readonly fomcWindowNote: string;
}

export function getUsToZambiaConversionInfo(ref: number | string | Date = Date.now()): UsToZambiaConversionInfo {
  const now = toValidDate(ref) ?? new Date();
  const isUsDst = isUsEasternDst(now);
  const usOffsetMinutes = isUsDst ? -240 : -300;
  const hoursAhead: 6 | 7 = isUsDst ? 6 : 7;
  const usTimezoneLabel: 'EDT (UTC-4)' | 'EST (UTC-5)' = isUsDst ? 'EDT (UTC-4)' : 'EST (UTC-5)';

  const usDate = new Date(now.getTime() + usOffsetMinutes * 60_000);
  const usHh = String(usDate.getUTCHours()).padStart(2, '0');
  const usMi = String(usDate.getUTCMinutes()).padStart(2, '0');
  const usEasternNowText = `${usHh}:${usMi} ${isUsDst ? 'EDT' : 'EST'}`;

  const zambiaNowText = formatZambiaCatTime(now, true);
  const utcNowText = `${now.toISOString().slice(11, 19)} UTC`;

  // US CPI / NFP typically release at 08:30 Eastern (= 14:30 CAT during EDT, 15:30 CAT during EST)
  const macroCatHour = isUsDst ? '14:30 CAT' : '15:30 CAT';
  // FOMC statement typically releases at 14:00 Eastern (= 20:00 CAT during EDT, 21:00 CAT during EST)
  const fomcCatHour = isUsDst ? '20:00 CAT' : '21:00 CAT';

  return Object.freeze({
    isUsDst,
    usTimezoneLabel,
    hoursAhead,
    zambiaNowText,
    utcNowText,
    usEasternNowText,
    typicalMacroWindowNote: `US 08:30 ${isUsDst ? 'EDT' : 'EST'} (CPI/NFP/GDP) = ${macroCatHour} (+${hoursAhead}h Zambia CAT)`,
    fomcWindowNote: `US 14:00 ${isUsDst ? 'EDT' : 'EST'} (FOMC) = ${fomcCatHour}`,
  });
}

export interface MarketSessionStatusSummary {
  readonly isWeekendClosed: boolean;
  readonly activeSessions: ReadonlyArray<'TOKYO' | 'LONDON' | 'NEW_YORK'>;
  readonly isOverlapLonNy: boolean;
  readonly bannerLabel: string;
  readonly sessionDetailCat: string;
}

/**
 * Evaluates true FX / Spot Gold market session schedule across UTC and Zambia CAT (UTC+2).
 * Spot XAU/USD trades roughly Sun 22:00/23:00 UTC -> Fri 22:00 UTC.
 */
export function getCurrentMarketSessionsStatus(ref: number | string | Date = Date.now()): MarketSessionStatusSummary {
  const now = toValidDate(ref) ?? new Date();
  const dow = now.getUTCDay(); // 0=Sun, 5=Fri, 6=Sat
  const utcMin = now.getUTCHours() * 60 + now.getUTCMinutes();

  const isWeekendClosed =
    dow === 6 || (dow === 5 && utcMin >= 22 * 60) || (dow === 0 && utcMin < 22 * 60);

  if (isWeekendClosed) {
    return Object.freeze({
      isWeekendClosed: true,
      activeSessions: [],
      isOverlapLonNy: false,
      bannerLabel: 'WEEKEND MARKET CLOSED · SPOT GOLD SUSPENDED UNTIL SUN 22:00 UTC (00:00 CAT)',
      sessionDetailCat: `Current Time: ${formatZambiaCat(now)} · Displaying last closing prices/candles.`,
    });
  }

  const ukDst = isLondonDst(now);
  const usDst = isUsEasternDst(now);

  // Standard financial sessions in UTC minutes
  const tokyoOpen = 0; // 00:00 UTC (02:00 CAT) -> 09:00 UTC (11:00 CAT)
  const tokyoClose = 9 * 60;
  const lonOpen = ukDst ? 7 * 60 : 8 * 60; // 07:00/08:00 UTC -> 09:00/10:00 CAT
  const lonClose = lonOpen + 9 * 60;
  const nyOpen = usDst ? 12 * 60 : 13 * 60; // 12:00/13:00 UTC -> 14:00/15:00 CAT
  const nyClose = nyOpen + 9 * 60;

  const active: Array<'TOKYO' | 'LONDON' | 'NEW_YORK'> = [];
  if (utcMin >= tokyoOpen && utcMin < tokyoClose) active.push('TOKYO');
  if (utcMin >= lonOpen && utcMin < lonClose) active.push('LONDON');
  if (utcMin >= nyOpen && utcMin < nyClose) active.push('NEW_YORK');

  const isOverlapLonNy = active.includes('LONDON') && active.includes('NEW_YORK');
  const activeText =
    active.length > 0
      ? `ACTIVE SESSIONS: ${active.map((s) => (s === 'NEW_YORK' ? 'NY' : s === 'LONDON' ? 'LON' : 'TYO')).join(' / ')}${isOverlapLonNy ? ' (PEAK OVERLAP)' : ''}`
      : 'OFF-PEAK TRANSITION WINDOW (SYD / PRE-ASIA)';

  return Object.freeze({
    isWeekendClosed: false,
    activeSessions: active,
    isOverlapLonNy,
    bannerLabel: activeText,
    sessionDetailCat: `Zambia Time: ${formatZambiaCat(now)} · US ${usDst ? 'EDT' : 'EST'} (+${usDst ? 6 : 7}h to CAT) · UK ${ukDst ? 'BST' : 'GMT'}`,
  });
}
