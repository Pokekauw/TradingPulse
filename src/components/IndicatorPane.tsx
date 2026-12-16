import { useEffect, useRef } from 'react';
import {
  ColorType,
  HistogramSeries,
  LineSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type LogicalRange,
  type UTCTimestamp,
} from 'lightweight-charts';
import { X } from 'lucide-react';
import type { PaneSpec } from '../lib/technicals';

interface Props {
  pane: PaneSpec;
  mainChart: { current: IChartApi | null };
  onClose?: () => void;
}

type Api = ISeriesApi<'Line'> | ISeriesApi<'Histogram'>;

/** Samme prisakse-bredde som hovedgrafen, så tidsaksen flugter præcist. */
const PRICE_SCALE_WIDTH = 74;

/** Egen pane under hovedgrafen. Tidsaksen følger hovedgrafen præcist, fordi prisaksens bredde er fast. */
export default function IndicatorPane({ pane, mainChart, onClose }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<{ kind: 'line' | 'hist'; api: Api }[]>([]);
  const lines = useRef<{ api: ISeriesApi<'Line'>; line: ReturnType<ISeriesApi<'Line'>['createPriceLine']> }[]>([]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const c = createChart(el, {
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#8a93a6', fontSize: 10, fontFamily: 'Inter, system-ui, sans-serif' },
      grid: { vertLines: { visible: false }, horzLines: { color: 'rgba(111,130,159,0.08)' } },
      rightPriceScale: { minimumWidth: PRICE_SCALE_WIDTH, borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.12 } },
      leftPriceScale: { visible: false },
      timeScale: { visible: false, borderVisible: false, rightOffset: el.clientWidth < 550 ? 4 : 9 },
      crosshair: {
        mode: 0,
        vertLine: { color: 'rgba(148,163,184,0.35)', style: 2, labelVisible: false },
        horzLine: { visible: false, labelVisible: false },
      },
      handleScroll: false,
      handleScale: false,
    });
    chart.current = c;

    const resize = () => {
      const { clientWidth, clientHeight } = el;
      if (clientWidth > 0 && clientHeight > 0) c.applyOptions({ width: clientWidth, height: clientHeight });
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    let unsubscribe: (() => void) | null = null;
    const attach = () => {
      const m = mainChart.current;
      if (!m || unsubscribe) return;
      const handler = (range: LogicalRange | null) => {
        if (!range) return;
        try {
          c.timeScale().setVisibleLogicalRange(range);
        } catch {
          /* Intervallet kan være ugyldigt midt i en opdatering. */
        }
      };
      m.timeScale().subscribeVisibleLogicalRangeChange(handler);
      const current = m.timeScale().getVisibleLogicalRange();
      if (current) handler(current);
      unsubscribe = () => m.timeScale().unsubscribeVisibleLogicalRangeChange(handler);
    };
    attach();
    const poll = window.setInterval(attach, 500);

    return () => {
      window.clearInterval(poll);
      unsubscribe?.();
      ro.disconnect();
      c.remove();
      chart.current = null;
      series.current = [];
      lines.current = [];
    };
  }, [mainChart]);

  // Serierne genoprettes kun når panens type ændrer sig.
  const seriesKey = pane.series.map(s => `${s.kind}:${s.color}`).join('|') + `:${pane.key}`;

  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    for (const s of series.current) c.removeSeries(s.api);
    series.current = pane.series.map(spec => {
      const api: Api = spec.kind === 'line'
        ? c.addSeries(LineSeries, { color: spec.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false })
        : c.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false });
      return { kind: spec.kind, api };
    });
    lines.current = [];
  }, [seriesKey]);

  useEffect(() => {
    series.current.forEach((s, i) => {
      const spec = pane.series[i];
      if (!spec) return;
      if (s.kind === 'hist') {
        (s.api as ISeriesApi<'Histogram'>).setData(spec.data.map(p => ({
          time: p.time as UTCTimestamp,
          value: p.value,
          color: p.color ?? spec.color,
        })));
      } else {
        (s.api as ISeriesApi<'Line'>).setData(spec.data.map(p => ({ time: p.time as UTCTimestamp, value: p.value })));
      }
      const range = pane.range;
      s.api.applyOptions({
        autoscaleInfoProvider: range ? () => ({ priceRange: { minValue: range[0], maxValue: range[1] } }) : null,
      });
    });

    for (const l of lines.current) l.api.removePriceLine(l.line);
    lines.current = [];
    const first = series.current[0];
    if (first && first.kind === 'line') {
      const api = first.api as ISeriesApi<'Line'>;
      for (const lv of pane.levels) {
        lines.current.push({
          api,
          line: api.createPriceLine({ price: lv.value, color: lv.color, lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' }),
        });
      }
    }
  }, [pane]);

  return (
    <section className="indicator-pane" aria-label={pane.title}>
      <div className="pane-head">
        <b>{pane.title}</b>
        <span>{pane.legend}</span>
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
