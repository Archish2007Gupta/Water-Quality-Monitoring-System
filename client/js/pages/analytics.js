import { api } from '../api.js';
import { WS_EVENTS } from '../config.js';
import {
  realtime,
  initThemeToggle,
  bindLiveBadge,
  bindPollerHeaderIndicators,
  formatShortTime,
} from '../realtime.js';

const RANGE_LABELS = {
  '1h': '1 Hour',
  '24h': '24 Hours',
  '7d': '7 Days',
  '30d': '30 Days',
};

const SUMMARY_META = {
  tds: { key: 'tds_ppm', unit: 'ppm', decimals: 1, note: 'Dissolved ionic solids' },
  turbidity: { key: 'turbidity_ntu', unit: 'NTU', decimals: 2, note: 'Suspended particulate turbidity' },
  temp: { key: 'temperature_c', unit: '°C', decimals: 1, note: 'Water thermal profile' },
};

let activeRange = '24h';
let activeSummary = 'turbidity';
let cachedAnalytics = null;

function setTabActive(tabs, selectedAttr, selectedValue) {
  tabs.forEach((t) => {
    const isSelected = t.getAttribute(selectedAttr) === selectedValue;
    t.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    if (isSelected) {
      t.classList.add(
        'bg-light-surface-container-lowest',
        'dark:bg-dark-surface-container-high',
        'text-light-primary',
        'dark:text-dark-primary',
        'border',
        'border-light-outline-variant',
        'dark:border-dark-outline-variant'
      );
      t.classList.remove('text-light-on-surface-variant', 'dark:text-dark-on-surface-variant');
    } else {
      t.classList.remove(
        'bg-light-surface-container-lowest',
        'dark:bg-dark-surface-container-high',
        'text-light-primary',
        'dark:text-dark-primary',
        'border',
        'border-light-outline-variant',
        'dark:border-dark-outline-variant'
      );
      t.classList.add('text-light-on-surface-variant', 'dark:text-dark-on-surface-variant');
    }
  });
}

function buildPoints(series, key, minVal, maxVal, xStart, xEnd, yTop, yBottom) {
  if (!series.length) return '';
  const span = Math.max(maxVal - minVal, 0.001);
  if (series.length === 1) {
    const r = Math.max(0, Math.min(1, (series[0][key] - minVal) / span));
    const y = yBottom - r * (yBottom - yTop);
    return `${xStart},${y.toFixed(1)} ${xEnd},${y.toFixed(1)}`;
  }
  return series
    .map((pt, idx) => {
      const x = xStart + (idx / (series.length - 1)) * (xEnd - xStart);
      const r = Math.max(0, Math.min(1, (pt[key] - minVal) / span));
      const y = yBottom - r * (yBottom - yTop);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function formatTickLabel(iso, range) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  if (range === '7d' || range === '30d') {
    return `${d.toISOString().slice(5, 10)}`;
  }
  return formatShortTime(iso);
}

function renderChart({
  seriesA,
  seriesB,
  key,
  threshold,
  defaultMin,
  defaultMax,
  decimals,
  xStart,
  xEnd,
  lineAId,
  lineBId,
  threshLineId,
  yMaxId,
  yThreshId,
  yMidId,
  yMinId,
  emptyId,
}) {
  const all = [...seriesA, ...seriesB];
  const values = all.map((p) => p[key]).filter((v) => typeof v === 'number');
  const limitVal = threshold ? threshold.max_normal : defaultMax / 2;
  const minVal = Math.min(defaultMin, ...values);
  const maxVal = Math.max(defaultMax, limitVal * 1.25, ...values);
  const yTop = 20;
  const yBottom = 164;
  const span = Math.max(maxVal - minVal, 0.001);

  const threshY = yBottom - Math.max(0, Math.min(1, (limitVal - minVal) / span)) * (yBottom - yTop);
  const tLine = document.getElementById(threshLineId);
  if (tLine) {
    tLine.setAttribute('y1', threshY.toFixed(1));
    tLine.setAttribute('y2', threshY.toFixed(1));
  }

  const yMaxEl = document.getElementById(yMaxId);
  const yThreshEl = document.getElementById(yThreshId);
  const yMidEl = document.getElementById(yMidId);
  const yMinEl = document.getElementById(yMinId);

  if (yMaxEl) yMaxEl.textContent = maxVal.toFixed(decimals);
  if (yThreshEl) {
    yThreshEl.textContent = limitVal.toFixed(decimals);
    yThreshEl.setAttribute('y', (threshY + 4).toFixed(1));
  }
  if (yMidEl) yMidEl.textContent = ((maxVal + minVal) / 2).toFixed(decimals);
  if (yMinEl) yMinEl.textContent = minVal.toFixed(decimals);

  const lineA = document.getElementById(lineAId);
  const lineB = document.getElementById(lineBId);
  if (lineA) lineA.setAttribute('points', buildPoints(seriesA, key, minVal, maxVal, xStart, xEnd, yTop, yBottom));
  if (lineB) lineB.setAttribute('points', buildPoints(seriesB, key, minVal, maxVal, xStart, xEnd, yTop, yBottom));

  const emptyEl = document.getElementById(emptyId);
  if (emptyEl) emptyEl.style.display = all.length > 0 ? 'none' : 'block';
}

function renderSummaryStrip() {
  if (!cachedAnalytics) return;
  const meta = SUMMARY_META[activeSummary] || SUMMARY_META.turbidity;
  const statsA = cachedAnalytics.nodes?.NODE_1?.summary?.[meta.key];
  const statsB = cachedAnalytics.nodes?.NODE_2?.summary?.[meta.key];
  const threshMap = Object.fromEntries((cachedAnalytics.thresholds || []).map((t) => [t.parameter, t]));
  const thresh = threshMap[meta.key];

  const aEl = document.getElementById('sum-loc-a');
  const aRangeEl = document.getElementById('sum-loc-a-range');
  const bEl = document.getElementById('sum-loc-b');
  const bRangeEl = document.getElementById('sum-loc-b-range');
  const deltaEl = document.getElementById('sum-delta');
  const deltaNoteEl = document.getElementById('sum-delta-note');
  const threshEl = document.getElementById('sum-threshold');
  const threshNoteEl = document.getElementById('sum-threshold-note');

  if (statsA && statsA.count > 0) {
    if (aEl) aEl.textContent = `${statsA.avg.toFixed(meta.decimals)} ${meta.unit} mean`;
    if (aRangeEl) {
      aRangeEl.textContent = `Min ${statsA.min.toFixed(meta.decimals)} · Max ${statsA.max.toFixed(meta.decimals)} · σ ${statsA.std_dev.toFixed(meta.decimals)}`;
    }
  } else {
    if (aEl) aEl.textContent = `— ${meta.unit}`;
    if (aRangeEl) aRangeEl.textContent = 'No samples in window';
  }

  if (statsB && statsB.count > 0) {
    if (bEl) bEl.textContent = `${statsB.avg.toFixed(meta.decimals)} ${meta.unit} mean`;
    if (bRangeEl) {
      bRangeEl.textContent = `Min ${statsB.min.toFixed(meta.decimals)} · Max ${statsB.max.toFixed(meta.decimals)} · σ ${statsB.std_dev.toFixed(meta.decimals)}`;
    }
  } else {
    if (bEl) bEl.textContent = `— ${meta.unit}`;
    if (bRangeEl) bRangeEl.textContent = 'No samples in window';
  }

  if (statsA && statsB && statsA.count > 0 && statsB.count > 0) {
    const delta = statsB.avg - statsA.avg;
    const prefix = delta > 0 ? '+' : '';
    if (deltaEl) deltaEl.textContent = `${prefix}${delta.toFixed(meta.decimals)} ${meta.unit}`;
    if (deltaNoteEl) {
      deltaNoteEl.textContent =
        Math.abs(delta) < 0.01
          ? 'Balanced across both nodes'
          : delta > 0
            ? 'Higher at NODE_2 (Storage Tank)'
            : 'Higher at NODE_1 (Intake)';
    }
  } else {
    if (deltaEl) deltaEl.textContent = '—';
    if (deltaNoteEl) deltaNoteEl.textContent = 'Awaiting readings from both nodes';
  }

  if (thresh) {
    if (threshEl) threshEl.textContent = `${thresh.min_normal}–${thresh.max_normal} ${meta.unit}`;
    if (threshNoteEl) threshNoteEl.textContent = `Critical above ${thresh.max_warning} ${meta.unit}`;
  }
}

function renderAnalytics(data) {
  cachedAnalytics = data;
  const n1 = data.nodes?.NODE_1 || { sample_count: 0, series: [], summary: {} };
  const n2 = data.nodes?.NODE_2 || { sample_count: 0, series: [], summary: {} };
  const threshMap = Object.fromEntries((data.thresholds || []).map((t) => [t.parameter, t]));

  const tdsT = threshMap.tds_ppm;
  const ntuT = threshMap.turbidity_ntu;
  const tmpT = threshMap.temperature_c;

  const tdsBadge = document.getElementById('tds-threshold-badge');
  const ntuBadge = document.getElementById('ntu-threshold-badge');
  const tmpBadge = document.getElementById('temp-threshold-badge');
  if (tdsBadge && tdsT) tdsBadge.textContent = `Threshold: ${tdsT.max_normal} ppm`;
  if (ntuBadge && ntuT) ntuBadge.textContent = `Threshold: ${ntuT.max_normal} NTU`;
  if (tmpBadge && tmpT) tmpBadge.textContent = `Reference: ${tmpT.max_normal} °C max`;

  const refSeries = n1.series.length >= n2.series.length ? n1.series : n2.series;
  for (let i = 0; i < 5; i += 1) {
    const label =
      refSeries.length > 0
        ? formatTickLabel(
            refSeries[Math.min(refSeries.length - 1, Math.round((i / 4) * (refSeries.length - 1)))].bucket_start,
            activeRange
          )
        : '—';
    document.querySelectorAll(`.x-tick-${i}`).forEach((el) => {
      el.textContent = label;
    });
  }

  renderChart({
    seriesA: n1.series,
    seriesB: n2.series,
    key: 'tds_ppm',
    threshold: tdsT,
    defaultMin: 0,
    defaultMax: 550,
    decimals: 0,
    xStart: 48,
    xEnd: 544,
    lineAId: 'tds-line-a',
    lineBId: 'tds-line-b',
    threshLineId: 'tds-thresh-line',
    yMaxId: 'tds-y-max',
    yThreshId: 'tds-y-thresh',
    yMidId: 'tds-y-mid',
    yMinId: 'tds-y-min',
    emptyId: 'tds-empty',
  });

  renderChart({
    seriesA: n1.series,
    seriesB: n2.series,
    key: 'turbidity_ntu',
    threshold: ntuT,
    defaultMin: 0,
    defaultMax: 2.0,
    decimals: 1,
    xStart: 48,
    xEnd: 544,
    lineAId: 'ntu-line-a',
    lineBId: 'ntu-line-b',
    threshLineId: 'ntu-thresh-line',
    yMaxId: 'ntu-y-max',
    yThreshId: 'ntu-y-thresh',
    yMidId: 'ntu-y-mid',
    yMinId: 'ntu-y-min',
    emptyId: 'ntu-empty',
  });

  renderChart({
    seriesA: n1.series,
    seriesB: n2.series,
    key: 'temperature_c',
    threshold: tmpT,
    defaultMin: 10,
    defaultMax: 35,
    decimals: 0,
    xStart: 48,
    xEnd: 624,
    lineAId: 'temp-line-a',
    lineBId: 'temp-line-b',
    threshLineId: 'temp-thresh-line',
    yMaxId: 'temp-y-max',
    yThreshId: 'temp-y-thresh',
    yMidId: 'temp-y-mid',
    yMinId: 'temp-y-min',
    emptyId: 'temp-empty',
  });

  const fmtCell = (stat, decimals, unit) =>
    stat && stat.count > 0 ? `${stat.avg.toFixed(decimals)} ${unit}` : `— ${unit}`;

  const rangeBadge = document.getElementById('table-range-badge');
  if (rangeBadge) rangeBadge.textContent = RANGE_LABELS[activeRange] || activeRange;

  const setEl = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  setEl('tbl-tds-a', fmtCell(n1.summary?.tds_ppm, 1, 'ppm'));
  setEl('tbl-tds-b', fmtCell(n2.summary?.tds_ppm, 1, 'ppm'));
  setEl('tbl-ntu-a', fmtCell(n1.summary?.turbidity_ntu, 2, 'NTU'));
  setEl('tbl-ntu-b', fmtCell(n2.summary?.turbidity_ntu, 2, 'NTU'));
  setEl('tbl-tmp-a', fmtCell(n1.summary?.temperature_c, 1, '°C'));
  setEl('tbl-tmp-b', fmtCell(n2.summary?.temperature_c, 1, '°C'));
  if (tdsT) setEl('tbl-tds-limit', `≤ ${tdsT.max_normal}`);
  if (ntuT) setEl('tbl-ntu-limit', `≤ ${ntuT.max_normal}`);
  if (tmpT) setEl('tbl-tmp-limit', `≤ ${tmpT.max_normal}`);

  const totalSamples = (n1.sample_count || 0) + (n2.sample_count || 0);
  setEl('tbl-sample-count', `${totalSamples} samples`);
  setEl('analytics-source-label', `· ${totalSamples} live samples (${RANGE_LABELS[activeRange]})`);

  renderSummaryStrip();
}

async function fetchAnalytics() {
  try {
    const data = await api.getAnalytics({ range: activeRange });
    renderAnalytics(data);
  } catch (_err) {}
}

function initAnalyticsPage() {
  initThemeToggle();
  bindLiveBadge();
  bindPollerHeaderIndicators(() => api.getPollerStatus());

  const rangeTabs = document.querySelectorAll('.range-tab');
  rangeTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const next = tab.getAttribute('data-range');
      if (!RANGE_LABELS[next]) return;
      activeRange = next;
      setTabActive(rangeTabs, 'data-range', activeRange);
      fetchAnalytics();
    });
  });

  const summaryTabs = document.querySelectorAll('.summary-tab');
  summaryTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const next = tab.getAttribute('data-summary');
      if (!SUMMARY_META[next]) return;
      activeSummary = next;
      setTabActive(summaryTabs, 'data-summary', activeSummary);
      renderSummaryStrip();
    });
  });

  const exportBtn = document.getElementById('analytics-export-btn');
  if (exportBtn) {
    exportBtn.addEventListener('click', () => {
      window.location.href = api.getAnalyticsExportUrl({ range: activeRange });
    });
  }

  let pending = null;
  function scheduleFetch() {
    if (pending) return;
    pending = window.setTimeout(() => {
      pending = null;
      fetchAnalytics();
    }, 300);
  }

  window.addEventListener(WS_EVENTS.TELEMETRY_UPDATE, scheduleFetch);
  window.addEventListener(WS_EVENTS.THRESHOLDS_UPDATED, scheduleFetch);

  realtime.connect();
  fetchAnalytics();
}

initAnalyticsPage();
