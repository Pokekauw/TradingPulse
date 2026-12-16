import assert from 'node:assert/strict';
import test from 'node:test';
import type { Kline } from '../src/lib/aster';
import {
  DEFAULT_HEATMAP_SETTINGS,
  computeLiquidationHeatmap,
  heatmapColorRgba,
  queryHeatmapAtPrice,
  sweptHeatmapColorRgba,
} from '../src/lib/heatmap';

function makeBar(i: number, open: number, high: number, low: number, close: number, quoteVolume = 1_000_000): Kline {
  return {
    time: 1_700_000_000 + i * 300,
    open,
    high,
    low,
    close,
    volume: quoteVolume / close,
    quoteVolume,
    takerBuyVolume: (quoteVolume * 0.5) / close,
    takerBuyQuoteVolume: quoteVolume * 0.5,
  };
}

test('default heatmap settings enable liquidated zones and omit orderbook mode', () => {
  assert.equal(DEFAULT_HEATMAP_SETTINGS.showLiquidated, true);
  assert.equal('mode' in DEFAULT_HEATMAP_SETTINGS, false);
});

test('separates swept (liquidated) zones from alive zones when price moves through them', () => {
  // Først 40 rolige barer omkring 100 (bygger 50x/100x likvidationer op omkring ~98-99 og ~101-102).
  // Derefter falder prisen til 94 (sweeper alle 50x/100x longs fra den første periode!).
  // Derefter 20 rolige barer omkring 94 (nye longs ved ~92-93 overlever).
  const candles: Kline[] = [];
  for (let i = 0; i < 40; i++) candles.push(makeBar(i, 100, 100.3, 99.7, 100));
  for (let i = 40; i < 50; i++) {
    const p = 100 - (i - 39) * 0.6;
    candles.push(makeBar(i, p + 0.4, p + 0.5, p - 0.3, p));
  }
  for (let i = 50; i < 70; i++) candles.push(makeBar(i, 94, 94.3, 93.7, 94));

  const model = computeLiquidationHeatmap(candles, 50_000_000, 0.0001, [10, 25, 50, 100], 140);
  assert.ok(model);

  // Der skal være faktiske likviderede beløb efter faldet fra 100 til 94.
  assert.ok(model.totalLiquidatedUsd > 0, 'Forventede likviderede beløb efter prisfald');
  assert.ok(model.totalLiquidatedLongUsd > 0, 'Forventede likviderede longs');

  // Ved kolonne 25 (før faldet) omkring pris ~98.5 (long liq for ~50x/100x fra 100) skal sweptGrid > 0 og aliveGrid === 0.
  const r98 = Math.floor((98.5 - model.minPrice) / model.step);
  let sweptAt25 = 0;
  let aliveAt25 = 0;
  for (let r = Math.max(0, r98 - 2); r <= Math.min(model.rows - 1, r98 + 2); r++) {
    sweptAt25 += model.sweptGrid[25 * model.rows + r];
    aliveAt25 += model.aliveGrid[25 * model.rows + r];
  }
  assert.ok(sweptAt25 > 0, 'Long-likvidationer ved ~98.5 før faldet skal markeres som likviderede');
  assert.equal(aliveAt25, 0, 'Allerede likviderede long-niveauer må ikke være i aliveGrid');

  // Sidste kolonne har ingen fremtidige barer, så sweptGrid skal være 0 overalt.
  const lastCol = (model.cols - 1) * model.rows;
  let sweptLast = 0;
  let aliveLast = 0;
  for (let r = 0; r < model.rows; r++) {
    sweptLast += model.sweptGrid[lastCol + r];
    aliveLast += model.aliveGrid[lastCol + r];
  }
  assert.equal(sweptLast, 0, 'Sidste kolonne må ikke have likviderede (fremtidige) celler');
  assert.ok(aliveLast > 0, 'Sidste kolonne skal have overlevende likvidationer');

  // aliveGrid + sweptGrid === grid for hver celle.
  for (let i = 0; i < model.grid.length; i++) {
    assert.ok(Math.abs(model.aliveGrid[i] + model.sweptGrid[i] - model.grid[i]) < 1e-1);
  }

  // Crosshair-opslag på en historisk likvideret bar returnerer sweptAtCursorUsd > 0.
  const readout = queryHeatmapAtPrice(model, 98.5, 94, candles[25].time);
  assert.ok(readout.sweptAtCursorUsd >= 0);
  // Find præcis række med swept ved kolonne 25 for eksakt opslag
  let peakRow = -1;
  let peakVal = 0;
  for (let r = 0; r < model.rows; r++) {
    const v = model.sweptGrid[25 * model.rows + r];
    if (v > peakVal) { peakVal = v; peakRow = r; }
  }
  assert.ok(peakRow >= 0);
  const peakPrice = model.minPrice + (peakRow + 0.5) * model.step;
  const peakReadout = queryHeatmapAtPrice(model, peakPrice, 94, candles[25].time);
  assert.ok(peakReadout.sweptAtCursorUsd > 0);
});

test('swept color scale is reddish and distinct from the active scale', () => {
  const [sr, sg, sb, sa] = sweptHeatmapColorRgba(0.75, 0.8);
  assert.ok(sa > 0);
  assert.ok(sr > sg * 2 && sr > sb * 2, `Forventede rødlig farve, fik rgba(${sr},${sg},${sb},${sa})`);

  const [ar, ag, , aa] = heatmapColorRgba(0.72, 0.8);
  assert.ok(aa > 0);
  assert.ok(ag > ar, 'Aktiv farveskala ved 0.72 skal være grøn/cyan, ikke rød');
});
