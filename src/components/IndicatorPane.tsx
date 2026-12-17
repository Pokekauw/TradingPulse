import { useEffect, useRef } from 'react';
import {
  ColorType,
  HistogramSeries,
  LineSeries,
  createChart,
  type HistogramData,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type LogicalRange,
  type MouseEventParams,
  type UTCTimestamp,
  type WhitespaceData,
} from 'lightweight-charts';
import { X } from 'lucide-react';
import type { MainSeries } from '../lib/drawings';
import { alignSeriesToTimes, inferPanePrecision, type PaneSpec } from '../lib/technicals';

interface Props {
  pane: PaneSpec;
  /** Præcise timestamps (UTC-sekunder) for hovedgrafens viste lysestager. */
  times: number[];
  mainChart: { current: IChartApi | null };
  mainSeries?: { current: MainSeries | null };
  /** Nulstiller synkroniseret prisakse-bredde ved skift af marked/timeframe. */
  syncKey?: string;
  onClose?: () => void;
}

type Api = ISeriesApi<'Line'> | ISeriesApi<'Histogram'>;
type SeriesPriceLine = ReturnType<Api['createPriceLine']>;

/** Samme minimums-prisakse-bredde som hovedgrafen. */
const BASE_PRICE_SCALE_WIDTH = 74;

/** Delte synkroniserings-tællere så hovedgraf og alle paner ikke skaber feedback-loops. */
let rangeSyncDepth = 0;
let crosshairSyncDepth = 0;

function formatLegendValue(value: number, precision: number, isVolume: boolean): string {
  if (!Number.isFinite(value)) return '-';
  if (isVolume) {
    const abs = Math.abs(value);
    const sign = value > 0 ? '+' : value < 0 ? '−' : '';
    const f = (n: number, d: number) => n.toLocaleString('da-DK', { minimumFractionDigits: d, maximumFractionDigits: d });
    if (abs >= 1e9) return `${sign}${f(abs / 1e9, 2)}B`;
    if (abs >= 1e6) return `${sign}${f(abs / 1e6, 2)}M`;
    if (abs >= 1e3) return `${sign}${f(abs / 1e3, 1)}K`;
    return `${sign}${f(abs, 0)}`;
  }
  return value.toLocaleString('da-DK', { minimumFractionDigits: precision, maximumFractionDigits: precision });
}

/**
 * Egen indikator-pane under hovedgrafen.
 * - Hver serie polstres 1:1 med whitespace ({ time }) for hovedgrafens candle-timestamps,
 *   så logisk indeks i altid er samme lysestage (ingen forskydning pga. opvarmningsperioder).
 * - Højre prisakse-bredde (inkl. 1px kantlinje) holdes identisk med hovedgrafen.
 * - Tidsakse, zoom/pan og crosshair synkroniseres begge veje.
 */
export default function IndicatorPane({ pane, times, mainChart, mainSeries, syncKey = '', onClose }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const legendRef = useRef<HTMLSpanElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<{ kind: 'line' | 'hist'; api: Api }[]>([]);
  const lines = useRef<{ api: Api; line: SeriesPriceLine }[]>([]);
  const valueMapsRef = useRef<Map<number, number>[]>([]);
  const paneRef = useRef(pane);
  const precisionRef = useRef(1);
  const mainSeriesRef = useRef(mainSeries);
  paneRef.current = pane;
  mainSeriesRef.current = mainSeries;

  const updateLegendAt = (time: number | null) => {
    const el = legendRef.current;
    if (!el) return;
    const current = paneRef.current;
    if (time === null) {
      el.textContent = current.legend;
      return;
    }
    const isVolume = current.format === 'volume';
    const prec = precisionRef.current;
    const parts: string[] = [];
    current.series.forEach((spec, idx) => {
      const val = valueMapsRef.current[idx]?.get(time);
      if (val === undefined) return;
      const prefix = spec.label ? `${spec.label} ` : '';
      parts.push(`${prefix}${formatLegendValue(val, prec, isVolume)}`);
    });
    el.textContent = parts.length ? parts.join(' · ') : current.legend;
  };

  const syncPriceScaleAndOptions = () => {
    const c = chart.current;
    const m = mainChart.current;
    if (!c || !m) return;
    const mainRightOffset = m.timeScale().options().rightOffset;
    if (typeof mainRightOffset === 'number' && c.timeScale().options().rightOffset !== mainRightOffset) {
      c.timeScale().applyOptions({ rightOffset: mainRightOffset });
    }
    const mainW = Math.ceil(m.priceScale('right').width());
    const ownW = Math.ceil(c.priceScale('right').width());
    if (mainW <= 0 || ownW <= 0) return;
    const target = Math.max(BASE_PRICE_SCALE_WIDTH, mainW, ownW);
    if (ownW < target) {
      c.priceScale('right').applyOptions({ minimumWidth: target });
    }
    if (mainW < target) {
      m.priceScale('right').applyOptions({ minimumWidth: target });
    }
  };

  const syncRangeFromMain = () => {
    const c = chart.current;
    const m = mainChart.current;
    if (!c || !m || series.current.length === 0) return;
    const range = m.timeScale().getVisibleLogicalRange();
    if (!range || !Number.isFinite(range.from) || !Number.isFinite(range.to)) return;
    rangeSyncDepth++;
    try {
      c.timeScale().setVisibleLogicalRange(range);
    } catch {
      /* Intervallet kan være ugyldigt midt i en opdatering. */
    } finally {
      rangeSyncDepth--;
    }
  };

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const c = createChart(el, {
      localization: { locale: 'da-DK' },
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#8a93a6', fontSize: 10, fontFamily: 'Inter, system-ui, sans-serif' },
      grid: { vertLines: { color: 'rgba(111,130,159,0.06)' }, horzLines: { color: 'rgba(111,130,159,0.08)' } },
      rightPriceScale: {
        minimumWidth: BASE_PRICE_SCALE_WIDTH,
        borderVisible: true,
        borderColor: '#212732',
        scaleMargins: { top: 0.12, bottom: 0.12 },
      },
      leftPriceScale: { visible: false },
      timeScale: {
        visible: false,
        borderVisible: false,
        rightOffset: el.clientWidth < 550 ? 4 : 9,
        minBarSpacing: 2,
      },
      crosshair: {
        mode: 0,
        vertLine: { color: 'rgba(148,163,184,0.4)', style: 2, labelVisible: false },
        horzLine: { color: 'rgba(148,163,184,0.25)', style: 2, labelVisible: true, labelBackgroundColor: '#232a38' },
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, vertTouchDrag: false, horzTouchDrag: true },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: false },
    });
    chart.current = c;

    const resize = () => {
      const { clientWidth, clientHeight } = el;
      if (clientWidth > 0 && clientHeight > 0) {
        c.applyOptions({ width: clientWidth, height: clientHeight });
        syncPriceScaleAndOptions();
        syncRangeFromMain();
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    // Synkronisér pan/zoom fra denne pane tilbage til hovedgrafen.
    const onOwnRange = (range: LogicalRange | null) => {
      if (rangeSyncDepth > 0 || !range) return;
      const m = mainChart.current;
      if (!m) return;
      rangeSyncDepth++;
      try {
        m.timeScale().setVisibleLogicalRange(range);
      } catch {
        /* Ignorér under opdatering. */
      } finally {
        rangeSyncDepth--;
      }
    };
    const onOwnSize = () => {
      syncPriceScaleAndOptions();
      syncRangeFromMain();
    };
    const onOwnCrosshair = (param: MouseEventParams) => {
      if (crosshairSyncDepth > 0) return;
      const t = typeof param.time === 'number' ? param.time : null;
      updateLegendAt(t);
      const m = mainChart.current;
      const ms = mainSeriesRef.current?.current;
      if (!m || !ms) return;
      crosshairSyncDepth++;
      try {
        if (t !== null && param.point) {
          const idx = param.logical;
          const bar = idx !== undefined && idx !== null ? ms.dataByIndex(idx) : null;
          const price = bar && 'close' in bar ? bar.close : bar && 'value' in bar ? bar.value : null;
          if (typeof price === 'number' && Number.isFinite(price)) {
            m.setCrosshairPosition(price, t as UTCTimestamp, ms);
          } else {
            m.clearCrosshairPosition();
          }
        } else {
          m.clearCrosshairPosition();
        }
      } catch {
        /* Ignorér ved manglende punkt. */
      } finally {
        crosshairSyncDepth--;
      }
    };
    c.timeScale().subscribeVisibleLogicalRangeChange(onOwnRange);
    c.timeScale().subscribeSizeChange(onOwnSize);
    c.subscribeCrosshairMove(onOwnCrosshair);

    let unsubscribe: (() => void) | null = null;
    const attach = () => {
      const m = mainChart.current;
      if (!m || unsubscribe) return;
      const onMainRange = (range: LogicalRange | null) => {
        if (rangeSyncDepth > 0 || !range) return;
        syncPriceScaleAndOptions();
        rangeSyncDepth++;
        try {
          c.timeScale().setVisibleLogicalRange(range);
        } catch {
          /* Intervallet kan være ugyldigt midt i en opdatering. */
        } finally {
          rangeSyncDepth--;
        }
      };
      const onMainSize = () => {
        syncPriceScaleAndOptions();
        syncRangeFromMain();
      };
      const onMainCrosshair = (param: MouseEventParams) => {
        if (crosshairSyncDepth > 0) return;
        const t = typeof param.time === 'number' ? param.time : null;
        updateLegendAt(t);
        const first = series.current[0];
        if (!first) return;
        crosshairSyncDepth++;
        try {
          if (t !== null && param.point) {
            let val: number | undefined;
            let targetApi = first.api;
            for (let i = 0; i < valueMapsRef.current.length; i++) {
              const v = valueMapsRef.current[i]?.get(t);
              if (v !== undefined) {
                val = v;
                targetApi = series.current[i]?.api ?? first.api;
                break;
              }
            }
            if (val !== undefined) {
              c.setCrosshairPosition(val, t as UTCTimestamp, targetApi);
            } else {
              c.clearCrosshairPosition();
            }
          } else {
            c.clearCrosshairPosition();
          }
        } catch {
          /* Ignorér ved whitespace-punkt. */
        } finally {
          crosshairSyncDepth--;
        }
      };
      m.timeScale().subscribeVisibleLogicalRangeChange(onMainRange);
      m.timeScale().subscribeSizeChange(onMainSize);
      m.subscribeCrosshairMove(onMainCrosshair);
      syncPriceScaleAndOptions();
      syncRangeFromMain();
      unsubscribe = () => {
        m.timeScale().unsubscribeVisibleLogicalRangeChange(onMainRange);
        m.timeScale().unsubscribeSizeChange(onMainSize);
        m.unsubscribeCrosshairMove(onMainCrosshair);
      };
    };
    attach();
    const poll = window.setInterval(attach, 250);

    return () => {
      window.clearInterval(poll);
      unsubscribe?.();
      c.timeScale().unsubscribeVisibleLogicalRangeChange(onOwnRange);
      c.timeScale().unsubscribeSizeChange(onOwnSize);
      c.unsubscribeCrosshairMove(onOwnCrosshair);
      ro.disconnect();
      c.remove();
      chart.current = null;
      series.current = [];
      lines.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainChart]);

  // Nulstil minimums-bredde ved skift af marked/timeframe så prisaksen kan krympe igen.
  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    c.priceScale('right').applyOptions({ minimumWidth: BASE_PRICE_SCALE_WIDTH });
    const raf = window.requestAnimationFrame(() => {
      syncPriceScaleAndOptions();
      syncRangeFromMain();
    });
    return () => window.cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey]);

  // Serierne genoprettes kun når panens type eller serie-struktur ændrer sig.
  const seriesKey = pane.series.map(s => `${s.kind}:${s.color}`).join('|') + `:${pane.key}:${pane.format ?? 'price'}`;

  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    for (const s of series.current) {
      try { c.removeSeries(s.api); } catch { /* allerede fjernet */ }
    }
    series.current = pane.series.map(spec => {
      const api: Api = spec.kind === 'line'
        ? c.addSeries(LineSeries, {
            color: spec.color,
            lineWidth: 2,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
          })
        : c.addSeries(HistogramSeries, {
            priceLineVisible: false,
            lastValueVisible: false,
          });
      return { kind: spec.kind, api };
    });
    lines.current = [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seriesKey]);

  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    const isVolume = pane.format === 'volume';
    const precision = inferPanePrecision(pane);
    precisionRef.current = precision;
    const minMove = Math.pow(10, -precision);
    const priceFormat = isVolume
      ? ({ type: 'volume' } as const)
      : ({ type: 'price', precision, minMove } as const);

    c.priceScale('right').applyOptions({
      autoScale: true,
      scaleMargins: pane.range ? { top: 0.08, bottom: 0.08 } : { top: 0.14, bottom: 0.14 },
    });

    const maps: Map<number, number>[] = [];
    series.current.forEach((s, i) => {
      const spec = pane.series[i];
      if (!spec) return;
      const map = new Map<number, number>();
      for (const p of spec.data) {
        if (Number.isFinite(p.value)) map.set(p.time, p.value);
      }
      maps.push(map);

      const aligned = alignSeriesToTimes(times, spec.data);
      const range = pane.range;
      s.api.applyOptions({
        priceFormat,
        autoscaleInfoProvider: range ? () => ({ priceRange: { minValue: range[0], maxValue: range[1] } }) : undefined,
      });
      if (s.kind === 'hist') {
        const histData: (HistogramData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[] = aligned.map(p =>
          p.value === undefined
            ? { time: p.time as UTCTimestamp }
            : { time: p.time as UTCTimestamp, value: p.value, color: p.color ?? spec.color },
        );
        (s.api as ISeriesApi<'Histogram'>).setData(histData);
      } else {
        const lineData: (LineData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[] = aligned.map(p =>
          p.value === undefined
            ? { time: p.time as UTCTimestamp }
            : { time: p.time as UTCTimestamp, value: p.value },
        );
        (s.api as ISeriesApi<'Line'>).setData(lineData);
      }
    });
    valueMapsRef.current = maps;

    // Niveaulinjer (f.eks. 70/30 for RSI, 0 for MACD/Taker, 60/0/-60 for MCB) virker på både linje og histogram.
    for (const l of lines.current) {
      try { l.api.removePriceLine(l.line); } catch { /* allerede fjernet */ }
    }
    lines.current = [];
    const first = series.current[0];
    if (first && times.length > 0) {
      const showAxisLabel = pane.levels.length <= 3 && !isVolume;
      for (const lv of pane.levels) {
        lines.current.push({
          api: first.api,
          line: first.api.createPriceLine({
            price: lv.value,
            color: lv.color,
            lineWidth: 1,
            lineStyle: 2,
            axisLabelVisible: showAxisLabel,
            title: '',
          }),
        });
      }
    }

    if (legendRef.current) legendRef.current.textContent = pane.legend;

    // Efter setData skal prisakse-bredde og synligt interval gensynkroniseres med det samme og i næste frame.
    syncPriceScaleAndOptions();
    syncRangeFromMain();
    const raf = window.requestAnimationFrame(() => {
      syncPriceScaleAndOptions();
      syncRangeFromMain();
    });
    return () => window.cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane, times]);

  return (
    <section className="indicator-pane" aria-label={pane.title}>
      <div className="pane-head">
        <b>{pane.title}</b>
        <span ref={legendRef}>{pane.legend}</span>
        {onClose && (
          <button type="button" className="pane-close" onClick={onClose} aria-label={`Fjern ${pane.title}`} title="Fjern indikator">
            <X size={13} />
          </button>
        )}
      </div>
      <div ref={host} className="pane-plot" />
    </section>
  );
}
