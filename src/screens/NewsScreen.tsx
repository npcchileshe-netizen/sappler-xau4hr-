import { useEffect, useMemo, useState } from 'react';
import { Calendar, Clock, ExternalLink, Newspaper, RefreshCw } from 'lucide-react';
import { MarketSentimentWidget } from '../components/widgets/MarketSentimentWidget';
import { ModuleConclusionBar } from '../components/conclusions/ModuleConclusionBar';
import { buildNewsConclusion } from '../engine/conclusions/deskConclusions';
import { useArgonStore } from '../store/useArgonStore';
import type { MarketCategory } from '../types/argon';
import {
  formatZambiaCat,
  getUsToZambiaConversionInfo,
} from '../utils/timezone';

export function NewsScreen() {
  const news = useArgonStore((s) => s.news);
  const newsLoading = useArgonStore((s) => s.newsLoading);
  const newsLoadState = useArgonStore((s) => s.newsLoadState);
  const newsError = useArgonStore((s) => s.newsError);
  const fetchNewsRss = useArgonStore((s) => s.fetchNewsRss);

  const [category, setCategory] = useState<'ALL' | MarketCategory>('ALL');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const safeNews = useMemo(() => (Array.isArray(news) ? news : []), [news]);
  const catClockStr = useMemo(() => formatZambiaCat(nowMs, false), [nowMs]);
  const dstInfo = useMemo(() => getUsToZambiaConversionInfo(nowMs), [nowMs]);

  const filteredNews = useMemo(() => {
    if (category === 'ALL') return safeNews;
    return safeNews.filter((n) => n.category === category);
  }, [safeNews, category]);

  const newsConclusion = useMemo(
    () =>
      buildNewsConclusion({
        news: safeNews,
        loadState: newsLoadState,
        newsError,
      }),
    [safeNews, newsLoadState, newsError]
  );

  return (
    <div className="space-y-5 pb-10">
      {/* Header Banner */}
      <section className="rounded-xl border border-[#1E283D] bg-[#111827] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#11CDEF]/15 border border-[#11CDEF]/30 flex items-center justify-center">
            <Newspaper className="w-5 h-5 text-[#11CDEF]" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base font-bold text-[#F8FAFC]">MACRO &amp; MARKET WIRE</h1>
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${
                  newsLoadState === 'ERROR'
                    ? 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/35'
                    : newsLoadState === 'LOADING'
                      ? 'bg-[#11CDEF]/15 text-[#11CDEF] border-[#11CDEF]/35'
                      : newsLoadState === 'EMPTY'
                        ? 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/35'
                        : 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35'
                }`}
              >
                {newsLoadState === 'ERROR'
                  ? 'NEWS DATA UNAVAILABLE'
                  : newsLoadState === 'LOADING'
                    ? 'LOADING WIRE'
                    : newsLoadState === 'EMPTY'
                      ? 'NO MATCHING ITEMS'
                      : 'LIVE MACRO RSS'}
              </span>
            </div>
            <p className="text-xs text-[#94A3B8]">
              Verified Federal Reserve, Yahoo Gold/DXY, CNBC &amp; MarketWatch headlines · All times converted to Zambia CAT
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#CBD5E1]">
              <span className="inline-flex items-center gap-1 text-[#11CDEF]">
                <Clock className="w-3 h-3" />
                <span>{catClockStr}</span>
              </span>
              <span className="text-[#475569]">·</span>
              <span className="text-[#94A3B8]">{dstInfo.typicalMacroWindowNote}</span>
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={newsLoading}
          onClick={() => void fetchNewsRss()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#283548] bg-[#1E293B] hover:border-[#11CDEF]/50 text-xs font-bold text-[#F8FAFC] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#11CDEF] ${newsLoading ? 'animate-spin' : ''}`} />
          <span>Refresh Wire</span>
        </button>
      </section>

      {/* Economic News Risk Conclusion */}
      <ModuleConclusionBar conclusion={newsConclusion} />

      {/* Explicit Calendar vs. RSS Verification Disclosure */}
      <div className="rounded-xl border border-[#FFD700]/35 bg-[#FFD700]/8 px-4 py-3 text-xs text-[#FDE68A] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <span className="font-mono font-extrabold uppercase tracking-wider text-[#FFD700] mr-2">
            [CALENDAR DATA UNAVAILABLE · RSS HEADLINES ONLY]
          </span>
          <span className="text-[#E2E8F0]">
            The live feed below supplies verified macro RSS news headlines, not a structured economic calendar with pre-release Forecast/Previous/Actual figures. Event risk before FOMC, CPI, or NFP cannot be verified automatically — confirm your external calendar in Zambia CAT before trading.
          </span>
        </div>
        <span className="font-mono text-[10px] font-bold uppercase px-2 py-1 rounded border border-[#FFD700]/40 bg-[#090D1A] text-[#FFD700] whitespace-nowrap shrink-0">
          {safeNews.filter((n) => n.isCalendarEvent === true).length} Verified Releases · {safeNews.length} RSS Headlines
        </span>
      </div>

      {newsLoadState === 'ERROR' && (
        <div className="rounded-xl border border-[#FF3366]/40 bg-[#FF3366]/10 px-4 py-2.5 text-xs text-[#FCA5A5]">
          <span className="font-mono font-bold uppercase mr-2">[NEWS DATA UNAVAILABLE]</span>
          {newsError ?? 'Live macro RSS sources could not be reached.'}{' '}
          {safeNews.length > 0
            ? 'Displaying previously fetched headlines — timestamps show age.'
            : 'No fabricated or fallback calendar releases are displayed.'}
        </div>
      )}

      {/* Shared Macro Market Sentiment Scanner */}
      <MarketSentimentWidget />

      {/* Category Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'ALL', label: 'All Asset Classes' },
            { id: 'FOREX', label: 'Forex' },
            { id: 'METALS', label: 'Metals' },
            { id: 'BONDS', label: 'Bonds' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setCategory(tab.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
              category === tab.id
                ? 'bg-[#5E72E4] border-[#5E72E4] text-white'
                : 'bg-[#111827] border-[#1E283D] text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Explicit empty/loading state when no headlines match */}
      {filteredNews.length === 0 && (
        <div className="rounded-xl border border-[#1E283D] bg-[#111827] p-6 text-center text-xs text-[#94A3B8]">
          {newsLoadState === 'LOADING'
            ? 'Loading live macro headlines...'
            : newsLoadState === 'ERROR'
              ? 'Unable to load headlines right now. Retry using Refresh Wire.'
              : `No headlines found for category "${category}".`}
        </div>
      )}

      {/* Full NewsCard Feed */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {filteredNews.map((item) => {
          const isSafeUrl = item.url && /^https?:\/\//i.test(item.url);
          const catTimeStr = item.publishedAtUtc ? formatZambiaCat(item.publishedAtUtc, false) : null;
          const utcTimeStr = item.publishedAtUtc ? `${item.publishedAtUtc.slice(0, 16).replace('T', ' ')} UTC` : null;
          return (
            <article
              key={item.id}
              className="rounded-xl border border-[#1E283D] bg-[#111827] p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded bg-[#1E293B] text-[#11CDEF] font-bold">
                      {item.source}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border font-bold ${
                        item.isCalendarEvent
                          ? 'bg-[#5E72E4]/20 border-[#5E72E4]/45 text-[#93C5FD]'
                          : item.isCommentaryOnly
                            ? 'bg-[#0B1120] border-[#283548] text-[#94A3B8]'
                            : 'bg-[#00E676]/10 border-[#00E676]/30 text-[#00E676]'
                      }`}
                    >
                      {item.isCalendarEvent
                        ? 'MACRO RELEASE'
                        : item.isCommentaryOnly
                          ? 'COMMENTARY'
                          : 'VERIFIED WIRE'}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded font-bold ${
                        item.impact === 'HIGH'
                          ? 'bg-[#FF3366]/15 text-[#FF3366]'
                          : item.impact === 'MEDIUM'
                            ? 'bg-[#FFD700]/15 text-[#FFD700]'
                            : 'bg-[#1E293B] text-[#94A3B8]'
                      }`}
                    >
                      {item.impact} IMPACT
                    </span>
                  </div>
                  <span className="text-[#CBD5E1] tabular-nums" title={utcTimeStr ?? undefined}>
                    {catTimeStr ?? item.publishedTime}
                  </span>
                </div>

                {catTimeStr && (
                  <div className="text-[10px] font-mono text-[#64748B] flex flex-wrap items-center gap-2">
                    <span>{catTimeStr}</span>
                    {utcTimeStr && (
                      <>
                        <span>·</span>
                        <span>{utcTimeStr}</span>
                      </>
                    )}
                    <span>·</span>
                    <span>{item.publishedTime}</span>
                  </div>
                )}

                <h2 className="text-sm font-bold text-[#F8FAFC] leading-snug">{item.title}</h2>
                <p className="text-xs text-[#94A3B8] leading-relaxed">{item.summary}</p>

                {item.goldImplication && (
                  <div className="rounded-lg border border-[#1E293B] bg-[#0B1120]/80 px-2.5 py-1.5 text-[11px] text-[#CBD5E1]">
                    <span className="font-mono font-bold uppercase text-[10px] text-[#FFD700] mr-1.5">
                      XAU/USD Implication:
                    </span>
                    {item.goldImplication}
                  </div>
                )}

                {/* Economic Calendar Actual / Forecast / Previous Strip */}
                {item.isCalendarEvent && (
                  <div className="rounded-lg border border-[#283548] bg-[#0B1120] p-2.5 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase text-[#FFD700]">
                      <Calendar className="w-3 h-3" />
                      <span>Economic Calendar Release ({item.currency})</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                      <div>
                        <span className="text-[10px] text-[#64748B] block">ACTUAL</span>
                        <strong className="text-[#11CDEF]">{item.actual ?? 'Pending'}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#64748B] block">FORECAST</span>
                        <strong className="text-[#F8FAFC]">{item.forecast ?? 'Unavailable'}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#64748B] block">PREVIOUS</span>
                        <strong className="text-[#94A3B8]">{item.previous ?? 'Unavailable'}</strong>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-[#1E283D] flex items-center justify-between text-[11px] font-mono">
                <div className="flex items-center gap-2">
                  <span className="text-[#64748B]">Currency: {item.currency}</span>
                  <span
                    className={`font-bold ${
                      item.sentiment === 'BULLISH'
                        ? 'text-[#00E676]'
                        : item.sentiment === 'BEARISH'
                          ? 'text-[#FF3366]'
                          : 'text-[#94A3B8]'
                    }`}
                  >
                    {item.sentiment}
                  </span>
                </div>

                {isSafeUrl && (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#11CDEF] hover:text-[#38BDF8] font-semibold"
                  >
                    <span>Source</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
