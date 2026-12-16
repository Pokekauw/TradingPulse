import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  BellPlus,
  ChartNoAxesColumn,
  Copy,
  Crosshair,
  Edit3,
  Eye,
  EyeOff,
  History,
  Layers,
  Lock,
  Maximize,
  Minimize,
  Minus,
  RotateCcw,
  ShieldAlert,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  Unlock,
} from 'lucide-react';
import type { MarketInfo } from '../lib/aster';
import type { Drawing } from '../lib/drawings';
import { formatPrice } from '../lib/format';
import type { Kind, Position, Side } from '../lib/paper';
import { cn } from '../utils/cn';

export interface ChartMenuState {
  clientX: number;
  clientY: number;
  price: number | null;
  time: number | null;
  drawing: Drawing | null;
}

export interface QuickTradeDraft {
  side: Side;
  kind: Kind;
  limit?: number;
}

interface Props {
  menu: ChartMenuState;
  market: MarketInfo;
  currentPrice: number | null;
  openPosition: Position | null;
  drawingCount: number;
  drawingsHidden: boolean;
  drawingsLocked: boolean;
  showVolume: boolean;
  heatmapEnabled: boolean;
  heatmapSupported: boolean;
  indicatorCount: number;
  replayStatus: 'off' | 'loading' | 'pick' | 'active' | 'exiting';
  focus: boolean;
  onClose: () => void;
  onQuickTrade: (draft: QuickTradeDraft) => void;
  onSetStop: (price: number) => void;
  onSetTakeProfit: (price: number) => void;
  onQuickAlert: (price: number) => void;
  onAddHLine: (price: number) => void;
  onCopyPrice: (price: number) => void;
  onEditDrawingText: (drawing: Drawing) => void;
  onDuplicateDrawing: (drawing: Drawing) => void;
  onToggleDrawingLock: (drawing: Drawing) => void;
  onDeleteDrawing: (drawing: Drawing) => void;
  onToggleDrawingsHidden: () => void;
  onToggleDrawingsLocked: () => void;
  onClearDrawings: () => void;
  onResetView: () => void;
  onStartReplayHere: (time: number | null) => void;
  onReselectReplay: () => void;
  onExitReplay: () => void;
  onToggleVolume: () => void;
  onToggleHeatmap: () => void;
  onClearIndicators: () => void;
  onToggleFocus: () => void;
}

export default function ChartContextMenu({
  menu,
  market,
  currentPrice,
  openPosition,
  drawingCount,
  drawingsHidden,
  drawingsLocked,
  showVolume,
  heatmapEnabled,
  heatmapSupported,
  indicatorCount,
  replayStatus,
  focus,
  onClose,
  onQuickTrade,
  onSetStop,
  onSetTakeProfit,
  onQuickAlert,
  onAddHLine,
  onCopyPrice,
  onEditDrawingText,
  onDuplicateDrawing,
  onToggleDrawingLock,
  onDeleteDrawing,
  onToggleDrawingsHidden,
  onToggleDrawingsLocked,
  onClearDrawings,
  onResetView,
  onStartReplayHere,
  onReselectReplay,
  onExitReplay,
  onToggleVolume,
  onToggleHeatmap,
  onClearIndicators,
  onToggleFocus,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: menu.clientX, top: menu.clientY, ready: false });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = menu.clientX;
    let top = menu.clientY;
    if (left + rect.width + pad > vw) left = Math.max(pad, vw - rect.width - pad);
    if (top + rect.height + pad > vh) top = Math.max(pad, vh - rect.height - pad);
    setPos({ left, top, ready: true });
  }, [menu.clientX, menu.clientY]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const onDismiss = () => onClose();
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onDismiss);
    window.addEventListener('blur', onDismiss);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onDismiss);
      window.removeEventListener('blur', onDismiss);
    };
  }, [onClose]);

  const dec = market.decimals;
  const price = menu.price;
  const priceText = price !== null ? formatPrice(price, dec) : null;
  const distPct = price !== null && currentPrice && currentPrice > 0
    ? ((price - currentPrice) / currentPrice) * 100
    : null;
  const isFutures = market.marketType === 'futures';
  const inReplay = replayStatus !== 'off';

  const canBuyLimit = price !== null && currentPrice !== null && price < currentPrice;
  const canSellLimit = isFutures && price !== null && currentPrice !== null && price > currentPrice;

  const canSetSl = !inReplay && openPosition !== null && price !== null && (
    (openPosition.side === 'long' && price < openPosition.entry) ||
    (openPosition.side === 'short' && price > openPosition.entry)
  );
  const canSetTp = !inReplay && openPosition !== null && price !== null && (
    (openPosition.side === 'long' && price > openPosition.entry) ||
    (openPosition.side === 'short' && price < openPosition.entry)
  );

  const run = (fn: () => void) => {
    fn();
    onClose();
  };

  const content = (
    <div
      ref={ref}
      role="menu"
      aria-label="Grafmenu"
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      style={{ left: pos.left, top: pos.top, visibility: pos.ready ? 'visible' : 'hidden' }}
      className="chart-ctx-menu"
    >
      {/* Header med aktivt marked og klikket pris */}
      <div className="ctx-head">
        <span className="ctx-symbol">{market.base}/{market.quote}</span>
        {priceText !== null && (
          <span className="ctx-price">
            {priceText}
            {distPct !== null && (
              <em className={distPct >= 0 ? 'text-positive' : 'text-negative'}>
                {distPct >= 0 ? '+' : '−'}{Math.abs(distPct).toFixed(2)}%
              </em>
            )}
          </span>
        )}
      </div>

      {/* Kontekst: hvis der blev højreklikket på en tegning */}
      {menu.drawing && (
        <>
          <div className="ctx-section">Tegning</div>
          {menu.drawing.type === 'text' && (
            <Item icon={<Edit3 size={14} />} label="Redigér tekst" onClick={() => run(() => onEditDrawingText(menu.drawing!))} />
          )}
          <Item icon={<Copy size={14} />} label="Duplikér tegning" onClick={() => run(() => onDuplicateDrawing(menu.drawing!))} />
          <Item
            icon={menu.drawing.locked ? <Unlock size={14} /> : <Lock size={14} />}
            label={menu.drawing.locked ? 'Lås tegning op' : 'Lås tegning'}
            onClick={() => run(() => onToggleDrawingLock(menu.drawing!))}
          />
          <Item
            icon={<Trash2 size={14} />}
            label="Slet tegning"
            hint="Del"
            tone="danger"
            onClick={() => run(() => onDeleteDrawing(menu.drawing!))}
          />
          <div className="ctx-sep" />
        </>
      )}

      {/* Paper trading */}
      {!inReplay && (
        <>
          <div className="ctx-section">Paper trading</div>
          {canBuyLimit && price !== null && (
            <Item
              icon={<TrendingUp size={14} />}
              label={isFutures ? 'Long limit' : 'Køb limit'}
              hint={priceText ?? undefined}
              tone="long"
              onClick={() => run(() => onQuickTrade({ side: 'long', kind: 'limit', limit: price }))}
            />
          )}
          {canSellLimit && price !== null && (
            <Item
              icon={<TrendingDown size={14} />}
              label="Short limit"
              hint={priceText ?? undefined}
              tone="short"
              onClick={() => run(() => onQuickTrade({ side: 'short', kind: 'limit', limit: price }))}
            />
          )}
          <Item
            icon={<TrendingUp size={14} />}
            label={isFutures ? 'Long (marked)' : 'Køb (marked)'}
            tone="long"
            onClick={() => run(() => onQuickTrade({ side: 'long', kind: 'market' }))}
          />
          {isFutures && (
            <Item
              icon={<TrendingDown size={14} />}
              label="Short (marked)"
              tone="short"
              onClick={() => run(() => onQuickTrade({ side: 'short', kind: 'market' }))}
            />
          )}
          {canSetTp && price !== null && (
            <Item
              icon={<Target size={14} />}
              label="Sæt Take-profit"
              hint={priceText ?? undefined}
              tone="long"
              onClick={() => run(() => onSetTakeProfit(price))}
            />
          )}
          {canSetSl && price !== null && (
            <Item
              icon={<ShieldAlert size={14} />}
              label="Sæt Stop-loss"
              hint={priceText ?? undefined}
              tone="short"
              onClick={() => run(() => onSetStop(price))}
            />
          )}
          <div className="ctx-sep" />
        </>
      )}

      {/* Pris-handlinger */}
      {price !== null && priceText !== null && (
        <>
          <Item
            icon={<BellPlus size={14} />}
            label="Tilføj prisalarm"
            hint={priceText}
            onClick={() => run(() => onQuickAlert(price))}
          />
          <Item
            icon={<Minus size={14} />}
            label="Vandret linje"
            hint={priceText}
            onClick={() => run(() => onAddHLine(price))}
          />
          <Item
            icon={<Copy size={14} />}
            label="Kopiér pris"
            hint={priceText}
            onClick={() => run(() => onCopyPrice(price))}
          />
          <div className="ctx-sep" />
        </>
      )}

      {/* Tegninger */}
      <Item
        icon={drawingsHidden ? <Eye size={14} /> : <EyeOff size={14} />}
        label={drawingsHidden ? 'Vis alle tegninger' : 'Skjul alle tegninger'}
        disabled={drawingCount === 0 && !drawingsHidden}
        onClick={() => run(onToggleDrawingsHidden)}
      />
      <Item
        icon={drawingsLocked ? <Unlock size={14} /> : <Lock size={14} />}
        label={drawingsLocked ? 'Lås alle tegninger op' : 'Lås alle tegninger'}
        disabled={drawingCount === 0 && !drawingsLocked}
        onClick={() => run(onToggleDrawingsLocked)}
      />
      <Item
        icon={<Trash2 size={14} />}
        label="Fjern alle tegninger"
        hint={drawingCount > 0 ? String(drawingCount) : undefined}
        tone={drawingCount > 0 ? 'danger' : undefined}
        disabled={drawingCount === 0}
        onClick={() => run(onClearDrawings)}
      />

      <div className="ctx-sep" />

      {/* Graf & lag */}
      <Item
        icon={<RotateCcw size={14} />}
        label="Nulstil grafvisning"
        onClick={() => run(onResetView)}
      />
      {replayStatus === 'off' && (
        <Item
          icon={<History size={14} />}
          label="Start Replay herfra"
          onClick={() => run(() => onStartReplayHere(menu.time))}
        />
      )}
      {replayStatus === 'active' && (
        <>
          <Item icon={<Crosshair size={14} />} label="Skift Replay-startpunkt" onClick={() => run(onReselectReplay)} />
          <Item icon={<History size={14} />} label="Afslut Replay" onClick={() => run(onExitReplay)} />
        </>
      )}
      {(replayStatus === 'pick' || replayStatus === 'loading') && (
        <Item icon={<History size={14} />} label="Annullér Replay" onClick={() => run(onExitReplay)} />
      )}
      <Item
        icon={<ChartNoAxesColumn size={14} />}
        label={showVolume ? 'Skjul volumen' : 'Vis volumen'}
        onClick={() => run(onToggleVolume)}
      />
      {heatmapSupported && !inReplay && (
        <Item
          icon={<Layers size={14} />}
          label={heatmapEnabled ? 'Skjul heatmap' : 'Vis heatmap'}
          onClick={() => run(onToggleHeatmap)}
        />
      )}
      {indicatorCount > 0 && (
        <Item
          icon={<Activity size={14} />}
          label="Fjern alle indikatorer"
          hint={String(indicatorCount)}
          onClick={() => run(onClearIndicators)}
        />
      )}
      <Item
        icon={focus ? <Minimize size={14} /> : <Maximize size={14} />}
        label={focus ? 'Afslut fokusvisning' : 'Udvid graf'}
        onClick={() => run(onToggleFocus)}
      />
    </div>
  );

  return createPortal(content, document.body);
}

function Item({
  icon,
  label,
  hint,
  tone,
  disabled,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  tone?: 'long' | 'short' | 'danger';
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={cn('ctx-item', tone && `is-${tone}`)}
    >
      <span className="ctx-icon">{icon}</span>
      <span className="ctx-label">{label}</span>
      {hint && <span className="ctx-hint">{hint}</span>}
    </button>
  );
}
