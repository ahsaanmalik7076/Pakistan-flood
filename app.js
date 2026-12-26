/* Pakistan Floods Dashboard — static (GitHub Pages) version.
 * Reads dashboard_data.json and renders all filters + 12 charts client-side with Plotly.
 * No Python server required. */
(() => {
  const STATE = {
    data: null,
    filters: null,
    defaults: null,
  };

  const RISK_COLORS = { Low: '#12a594', Moderate: '#1b6ca8', High: '#f59e0b', Extreme: '#e85d4a' };
  const REGION_COLORS = {
    'Punjab': '#1b6ca8', 'Sindh': '#12a594', 'Khyber Pakhtunkhwa': '#f59e0b',
    'Balochistan': '#e85d4a', 'AJK / Gilgit-Baltistan': '#6d5bd0', 'FATA (former)': '#0ea5e9', 'Islamabad': '#64748b'
  };
  const REGION_ORDER = ['Punjab','Sindh','Khyber Pakhtunkhwa','Balochistan','AJK / Gilgit-Baltistan','FATA (former)','Islamabad'];
  const PLOTLY_CONFIG = { responsive: true, displaylogo: false, modeBarButtonsToRemove: ['lasso2d','select2d'] };
  const BASE_LAYOUT = {
    paper_bgcolor: '#fff', plot_bgcolor: '#fff',
    font: { family: 'Inter, Segoe UI, sans-serif', color: '#0f2c4c', size: 11 },
    margin: { l: 55, r: 20, t: 20, b: 45 },
    legend: { orientation: 'h', y: -0.18, x: 0, font: { size: 10 } },
  };

  const $ = (id) => document.getElementById(id);
  const fmtNum = (n) => {
    const v = Number(n || 0);
    if (Math.abs(v) >= 1000000) return (v/1000000).toFixed(2) + 'M';
    if (Math.abs(v) >= 1000) return (v/1000).toFixed(1) + 'K';
    return v.toLocaleString(undefined, { maximumFractionDigits: 1 });
  };
  const fmtMetric = (value, metric) => {
    const v = Number(value || 0);
    if (metric === 'flood_area') return v >= 1000 ? fmtNum(v) + ' km²' : v.toFixed(0) + ' km²';
    if (metric === 'people_exposed') return fmtNum(v);
    if (metric === 'intensity') return v.toFixed(1) + '%';
    if (metric === 'risk') return v.toFixed(0);
    if (metric === 'economic_loss') return '$' + v.toFixed(1) + 'B';
    return fmtNum(v);
  };
  const uniq = (arr) => [...new Set(arr)];
  const sum = (arr) => arr.reduce((a,b) => a + (Number(b)||0), 0);
  const mean = (arr) => arr.length ? sum(arr) / arr.length : 0;
  const groupBy = (arr, key) => arr.reduce((m, r) => { const k = r[key]; (m[k] = m[k] || []).push(r); return m; }, {});

  async function init() {
    const res = await fetch('dashboard_data.json');
    STATE.data = await res.json();
    const years = STATE.data.meta.years;
    const maxArea = Math.ceil(Math.max(...STATE.data.records.map(r => Number(r.flooded_area_km2)||0)));
    STATE.defaults = {
      start_year: 2000, end_year: 2026, region: 'All', area_min: 0, area_max: maxArea,
      risk_levels: [], seasons: [], search: '', metric: 'flood_area', year: null
    };
    STATE.filters = { ...STATE.defaults, risk_levels: [], seasons: [] };
    buildControls();
    bindEvents();
    render();
  }

  function buildControls() {
    const d = STATE.data;
    const f = STATE.filters;
    const startSel = $('startYear');
    const endSel = $('endYear');
    d.meta.years.forEach(y => {
      startSel.add(new Option(y, y, false, y === f.start_year));
      endSel.add(new Option(y, y, false, y === f.end_year));
    });
    const regionSel = $('regionSelect');
    regionSel.add(new Option('All regions', 'All'));
    d.meta.regions.forEach(r => regionSel.add(new Option(r, r)));

    $('areaMin').max = f.area_max; $('areaMin').value = 0;
    $('areaMax').max = f.area_max; $('areaMax').value = f.area_max;
    syncAreaLabels();

    const riskWrap = $('riskChips');
    riskWrap.innerHTML = d.meta.risk_levels.map(l => `<button class="chip" data-risk="${l}">${l}</button>`).join('');
    const seasonWrap = $('seasonChips');
    seasonWrap.innerHTML = d.meta.seasons.map(s => `<button class="chip" data-season="${s}">${s}</button>`).join('');

    const metricWrap = $('metricButtons');
    metricWrap.innerHTML = d.meta.metrics.map(m =>
      `<button class="metric-btn ${m.key===f.metric?'active':''}" data-metric="${m.key}">${m.label}</button>`
    ).join('');

    const srcGrid = $('sourceGrid');
    srcGrid.innerHTML = d.meta.sources.map(s =>
      `<a class="source-card" href="${s.url}" target="_blank" rel="noreferrer">
        <div class="source-name">${s.name} ↗</div><div class="source-lic">Licence: ${s.license}</div>
      </a>`).join('');
  }

  function bindEvents() {
    $('startYear').addEventListener('change', e => { STATE.filters.start_year = +e.target.value; clampYears(); render(); });
    $('endYear').addEventListener('change', e => { STATE.filters.end_year = +e.target.value; clampYears(); render(); });
    $('regionSelect').addEventListener('change', e => { STATE.filters.region = e.target.value; STATE.filters.year = null; render(); });
    $('areaMin').addEventListener('input', e => { STATE.filters.area_min = Math.min(+e.target.value, STATE.filters.area_max); syncAreaLabels(); renderDebounced(); });
    $('areaMax').addEventListener('input', e => { STATE.filters.area_max = Math.max(+e.target.value, STATE.filters.area_min); syncAreaLabels(); renderDebounced(); });
    $('searchBox').addEventListener('input', e => { STATE.filters.search = e.target.value; renderDebounced(); });
    $('regionSearch').addEventListener('input', () => renderRegionDir());
    $('resetBtn').addEventListener('click', resetAll);
    $('clearYearBtn').addEventListener('click', () => { STATE.filters.year = null; render(); });
    $('mobileFilterToggle').addEventListener('click', () => {
      const sb = $('sidebar'); sb.classList.toggle('open');
      $('mobileFilterToggle').textContent = sb.classList.contains('open') ? '☰ Hide filters' : '☰ Show filters';
    });
    $('riskChips').addEventListener('click', e => {
      const btn = e.target.closest('[data-risk]'); if (!btn) return;
      toggleList('risk_levels', btn.dataset.risk); render();
    });
    $('seasonChips').addEventListener('click', e => {
      const btn = e.target.closest('[data-season]'); if (!btn) return;
      toggleList('seasons', btn.dataset.season); render();
    });
    $('metricButtons').addEventListener('click', e => {
      const btn = e.target.closest('[data-metric]'); if (!btn) return;
      STATE.filters.metric = btn.dataset.metric; render();
    });
    $('yearButtons').addEventListener('click', e => {
      const btn = e.target.closest('[data-year]'); if (!btn) return;
      const y = +btn.dataset.year;
      STATE.filters.year = STATE.filters.year === y ? null : y;
      render();
    });
    window.addEventListener('resize', () => {
      document.querySelectorAll('.chart-plot').forEach(el => { try { Plotly.Plots.resize(el); } catch(_){} });
    });
  }

  let debounceTimer = null;
  function renderDebounced() { clearTimeout(debounceTimer); debounceTimer = setTimeout(render, 180); }

  function clampYears() {
    if (STATE.filters.start_year > STATE.filters.end_year) STATE.filters.end_year = STATE.filters.start_year;
    $('startYear').value = STATE.filters.start_year;
    $('endYear').value = STATE.filters.end_year;
  }
  function syncAreaLabels() {
    $('areaMin').value = STATE.filters.area_min;
    $('areaMax').value = STATE.filters.area_max;
    $('areaMinLabel').textContent = fmtNum(STATE.filters.area_min);
    $('areaMaxLabel').textContent = fmtNum(STATE.filters.area_max) + ' km²';
  }
  function toggleList(key, val) {
    const arr = STATE.filters[key];
    STATE.filters[key] = arr.includes(val) ? arr.filter(v => v !== val) : [...arr, val];
  }
  function resetAll() {
    STATE.filters = { ...STATE.defaults, risk_levels: [], seasons: [] };
    $('startYear').value = STATE.filters.start_year;
    $('endYear').value = STATE.filters.end_year;
    $('regionSelect').value = 'All';
    $('searchBox').value = '';
    $('regionSearch').value = '';
    syncAreaLabels();
    render();
  }

  function applyFilters(ignoreYear=false) {
    const f = STATE.filters;
    const q = f.search.trim().toLowerCase();
    return STATE.data.records.filter(r => {
      if (r.year < f.start_year || r.year > f.end_year) return false;
      if (f.region !== 'All' && r.region !== f.region) return false;
      const area = Number(r.flooded_area_km2) || 0;
      if (area < f.area_min || area > f.area_max) return false;
      if (f.risk_levels.length && !f.risk_levels.includes(r.risk_level)) return false;
      if (f.seasons.length && !f.seasons.includes(r.season)) return false;
      if (q) {
        const hay = [r.region, r.event_id, r.main_cause, r.month_name, r.data_quality, r.year, r.risk_level].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (!ignoreYear && f.year != null && r.year !== f.year) return false;
      return true;
    });
  }

  function yearContext(rows) {
    // one row per year to avoid double-counting national context columns
    const byYear = {};
    rows.forEach(r => {
      if (!byYear[r.year]) byYear[r.year] = r;
    });
    return byYear;
  }

  function computeKPIs(filtered) {
    const f = STATE.filters;
    const ctx = yearContext(filtered);
    const years = Object.keys(ctx).map(Number);
    const totalArea = sum(filtered.map(r => r.flooded_area_km2));
    const totalExposed = sum(filtered.map(r => r.flooded_population));
    const areaByYear = {};
    filtered.forEach(r => { areaByYear[r.year] = (areaByYear[r.year]||0) + (Number(r.flooded_area_km2)||0); });
    const yearEntries = Object.entries(areaByYear);
    const peakYear = yearEntries.length ? yearEntries.sort((a,b)=>b[1]-a[1])[0][0] : null;
    const peakYearArea = peakYear ? areaByYear[peakYear] : 0;
    const byRegion = {};
    filtered.forEach(r => { byRegion[r.region] = (byRegion[r.region]||0) + (Number(r.flooded_area_km2)||0); });
    const regEntries = Object.entries(byRegion);
    const hotspot = regEntries.length && Math.max(...regEntries.map(e=>e[1])) > 0 ? regEntries.sort((a,b)=>b[1]-a[1])[0][0] : '—';
    const hotspotArea = hotspot !== '—' ? byRegion[hotspot] : 0;
    const fatalities = (f.region === 'All') ? sum(Object.values(ctx).map(r => r.dfo_fatalities)) : 0;
    const displaced = (f.region === 'All') ? sum(Object.values(ctx).map(r => r.dfo_displaced)) : 0;
    const loss = sum(Object.values(ctx).map(r => r.economic_loss_usd_B_year));
    const events = uniq(filtered.map(r => r.event_id)).length;
    return [
      { icon:'▤', label:'Event-Region Records', value: filtered.length.toLocaleString(), sub: `${events} distinct flood events` },
      { icon:'🌊', label:'Total Flooded Area', value: totalArea.toLocaleString(undefined,{maximumFractionDigits:0}) + ' km²', sub:'MODIS satellite estimate' },
      { icon:'👥', label:'People Exposed', value: fmtNum(totalExposed), sub:'MODIS × WorldPop estimate' },
      { icon:'📈', label:'Peak Flood Year', value: peakYear || '—', sub: peakYear ? `${Math.round(peakYearArea).toLocaleString()} km² that year` : 'No area recorded' },
      { icon:'📍', label:'Hardest-Hit Region', value: hotspot, sub: hotspot !== '—' ? `${Math.round(hotspotArea).toLocaleString()} km² flooded` : 'No region selected' },
      { icon:'⚠', label:'Reported Fatalities', value: fmtNum(fatalities), sub: f.region === 'All' ? 'DFO archive (national events)' : 'Not regionalised in DFO' },
      { icon:'⇄', label:'People Displaced', value: fmtNum(displaced), sub: f.region === 'All' ? 'DFO archive (national events)' : 'Not regionalised in DFO' },
      { icon:'$', label:'Economic Loss (Official)', value: '$' + loss.toFixed(2) + 'B', sub:'NDMA / World Bank PDNA, national' },
    ];
  }

  function metricBreakdown() {
    const base = applyFilters(true); // ignore year for the buttons
    const f = STATE.filters;
    const byYear = {};
    for (let y = 2000; y <= 2026; y++) byYear[y] = { year:y, flood_area:0, people_exposed:0, intensity_vals:[], risk_vals:[], events:new Set(), has:false, fatalities:0, displaced:0, economic_loss:0 };
    base.forEach(r => {
      const b = byYear[r.year]; if (!b) return;
      b.has = true;
      b.flood_area += Number(r.flooded_area_km2)||0;
      b.people_exposed += Number(r.flooded_population)||0;
      b.intensity_vals.push(Number(r.flood_intensity_pct)||0);
      b.risk_vals.push(Number(r.risk_score)||0);
      b.events.add(r.event_id);
    });
    // year context (deduped) — only where year is in the filtered base set
    const ctx = yearContext(base);
    Object.values(ctx).forEach(r => {
      const b = byYear[r.year]; if (!b) return;
      b.fatalities = Number(r.dfo_fatalities)||0;
      b.displaced = Number(r.dfo_displaced)||0;
      b.economic_loss = Number(r.economic_loss_usd_B_year)||0;
    });
    // When a specific region is selected, DFO national fatalities/displaced are not regionalised.
    // Keep behavior consistent with the Python side: show 0 for non-regionalisable metrics when region != All.
    if (f.region !== 'All') {
      Object.values(byYear).forEach(b => { b.fatalities = 0; b.displaced = 0; });
    }
    return Object.values(byYear).sort((a,b)=>a.year-b.year).map(b => {
      let value = 0;
      if (f.metric === 'flood_area') value = b.flood_area;
      else if (f.metric === 'people_exposed') value = b.people_exposed;
      else if (f.metric === 'intensity') value = b.intensity_vals.length ? mean(b.intensity_vals) : 0;
      else if (f.metric === 'risk') value = b.risk_vals.length ? mean(b.risk_vals) : 0;
      else if (f.metric === 'fatalities') value = b.fatalities;
      else if (f.metric === 'displaced') value = b.displaced;
      else if (f.metric === 'economic_loss') value = b.economic_loss;
      return { year:b.year, value, events:b.events.size, has_event_data:b.has };
    });
  }
  function render() {
    const filtered = applyFilters(false);
    renderKPIs(filtered);
    renderMetricButtons();
    renderYearBreakdown();
    renderActiveFilters();
    renderRegionDir();
    syncControls();
    renderCharts(filtered);
    renderDistrictSpotlight();
  }

  function syncControls() {
    const f = STATE.filters;
    $('startYear').value = f.start_year;
    $('endYear').value = f.end_year;
    $('regionSelect').value = f.region;
    $('searchBox').value = f.search;
    syncAreaLabels();
    document.querySelectorAll('[data-risk]').forEach(btn => btn.classList.toggle('active', f.risk_levels.includes(btn.dataset.risk)));
    document.querySelectorAll('[data-season]').forEach(btn => btn.classList.toggle('active', f.seasons.includes(btn.dataset.season)));
    document.querySelectorAll('[data-metric]').forEach(btn => btn.classList.toggle('active', f.metric === btn.dataset.metric));
    const ml = STATE.data.meta.metrics.find(m => m.key === f.metric);
    $('activeMetricLabel').textContent = ml ? ml.label : f.metric;
    const cy = $('clearYearBtn');
    cy.style.display = f.year != null ? 'inline-flex' : 'none';
    cy.textContent = f.year != null ? `? Clear year ${f.year}` : '';
  }

  function renderKPIs(filtered) {
    const kpis = computeKPIs(filtered);
    $('kpiGrid').innerHTML = kpis.map(k => `
      <div class="kpi-card">
        <div class="kpi-icon">${k.icon}</div>
        <div class="kpi-label">${k.label}</div>
        <div class="kpi-value">${k.value}</div>
        <div class="kpi-sub">${k.sub}</div>
      </div>`).join('');
    $('recordPill').textContent = `${filtered.length.toLocaleString()} records in view`;
  }

  function renderMetricButtons() {
    // active state handled in syncControls
  }

  function renderYearBreakdown() {
    const rows = metricBreakdown();
    const f = STATE.filters;
    const max = Math.max(1, ...rows.map(r => Math.abs(r.value || 0)));
    $('yearButtons').innerHTML = rows.map(y => {
      const active = f.year === y.year ? 'active' : '';
      const nodata = (!y.has_event_data && !y.value) ? 'no-data' : '';
      const label = (y.has_event_data || y.value) ? fmtMetric(y.value, f.metric) : '�';
      const w = (Math.abs(y.value) / max) * 100;
      return `<button class="year-btn ${active} ${nodata}" data-year="${y.year}" title="${y.year}: ${fmtMetric(y.value,f.metric)} � ${y.events} events">
        <span class="year-num">${y.year}</span>
        <span class="year-val">${label}</span>
        <span class="year-bar" style="width:${w}%"></span>
      </button>`;
    }).join('');
  }

  function renderActiveFilters() {
    const f = STATE.filters;
    const chips = [`${f.start_year}�${f.end_year}`, f.region === 'All' ? 'All regions' : f.region];
    if (f.area_min > 0 || f.area_max < STATE.defaults.area_max) chips.push(`Area ${fmtNum(f.area_min)}�${fmtNum(f.area_max)} km�`);
    f.risk_levels.forEach(v => chips.push(`${v} risk`));
    f.seasons.forEach(v => chips.push(v));
    if (f.search.trim()) chips.push(`�${f.search.trim()}�`);
    let html = '<span class="af-label">Active:</span>' + chips.map(c => `<span class="af-chip">${escapeHtml(c)}</span>`).join('');
    if (f.year != null) html += `<span class="af-chip highlight">Year ${f.year}</span>`;
    $('activeFilters').innerHTML = html;
  }

  function renderRegionDir() {
    const q = $('regionSearch').value.trim().toLowerCase();
    // compute counts for directory from current filters EXCEPT region/year? keep like python: show overall directory
    const base = STATE.data.records;
    const counts = {};
    base.forEach(r => {
      if (!counts[r.region]) counts[r.region] = { region:r.region, records:0, area:0 };
      counts[r.region].records += 1;
      counts[r.region].area += Number(r.flooded_area_km2)||0;
    });
    let items = REGION_ORDER.filter(r => counts[r]).map(r => counts[r]);
    if (q) items = items.filter(r => r.region.toLowerCase().includes(q));
    const dir = $('regionDir');
    if (!items.length) { dir.innerHTML = '<p class="dir-empty">No matching region</p>'; return; }
    dir.innerHTML = items.map(r => `
      <button class="dir-item ${STATE.filters.region===r.region?'selected':''}" data-region-dir="${escapeHtml(r.region)}">
        <span class="dir-name">${r.region}</span>
        <span class="dir-meta">${r.records} rec � ${fmtNum(r.area)} km�</span>
      </button>`).join('');
    dir.querySelectorAll('[data-region-dir]').forEach(btn => {
      btn.onclick = () => {
        const reg = btn.dataset.regionDir;
        STATE.filters.region = STATE.filters.region === reg ? 'All' : reg;
        STATE.filters.year = null;
        render();
      };
    });
  }

  function escapeHtml(s){ return String(s).replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m])); }

  function emptyPlot(id, msg='No records match the current filters') {
    const el = $(id);
    el.innerHTML = `<div class="empty-msg">${escapeHtml(msg)}</div>`;
  }
  function plot(id, data, layout, extra={}) {
    const el = $(id);
    el.innerHTML = '';
    const l = Object.assign({}, BASE_LAYOUT, layout);
    Plotly.react(el, data, l, Object.assign({}, PLOTLY_CONFIG, extra));
  }

  function renderCharts(filtered) {
    renderPie(filtered);
    renderHistogram(filtered);
    renderLine(filtered);
    renderBar(filtered);
    renderScatter(filtered);
    renderBox(filtered);
    renderHeatmap(filtered);
    renderBubble(filtered);
    renderArea(filtered);
    renderCount(filtered);
    renderViolin(filtered);
    renderDistrictSpotlight();
  }

  function renderPie(filtered) {
    const by = groupBy(filtered, 'region');
    let entries = Object.entries(by).map(([k,v]) => ({region:k, n:v.length})).sort((a,b)=>b.n-a.n);
    if (!entries.length) return emptyPlot('chartPie');
    if (entries.length > 5) {
      const top = entries.slice(0,4);
      const other = entries.slice(4).reduce((s,e)=>s+e.n,0);
      entries = [...top, {region:'Other regions', n:other}];
    }
    plot('chartPie', [{
      type:'pie', labels: entries.map(e=>e.region), values: entries.map(e=>e.n),
      marker:{ colors: entries.map(e=>REGION_COLORS[e.region] || '#64748b'), line:{color:'#fff', width:2} },
      textinfo:'label+percent', hovertemplate:'%{label}: %{value} records (%{percent})<extra></extra>'
    }], { margin:{l:10,r:10,t:10,b:10}, showlegend:true, legend:{orientation:'v', x:1.02, y:0.5} });
  }

  function renderHistogram(filtered) {
    const vals = filtered.map(r=>Number(r.flooded_area_km2)||0);
    if (!vals.length) return emptyPlot('chartHist');
    const p97 = percentile(vals, 97);
    const clipped = vals.map(v => Math.min(v, p97));
    const meanV = mean(vals);
    plot('chartHist', [{
      type:'histogram', x: clipped, nbinsx: 22, marker:{color:'#1b6ca8', line:{color:'#fff', width:0.6}},
      hovertemplate:'Area: %{x:,.0f} km�<br>Records: %{y}<extra></extra>', name:'Records'
    }], {
      xaxis:{title:'Flooded area (km�, 97th-percentile view)', gridcolor:'#eef2f7'},
      yaxis:{title:'Number of records', gridcolor:'#eef2f7'},
      shapes:[{type:'line', x0:Math.min(meanV,p97), x1:Math.min(meanV,p97), y0:0, y1:1, yref:'paper', line:{color:'#e85d4a', width:2, dash:'dash'}}],
      annotations:[{x:Math.min(meanV,p97), y:1, yref:'paper', text:`Mean: ${Math.round(meanV).toLocaleString()} km�`, showarrow:false, yanchor:'bottom', font:{color:'#e85d4a',size:10}}]
    });
  }

  function percentile(arr, p) {
    if (!arr.length) return 0;
    const s = [...arr].sort((a,b)=>a-b);
    const idx = (p/100) * (s.length-1);
    const lo = Math.floor(idx), hi = Math.ceil(idx);
    if (lo === hi) return s[lo];
    return s[lo] + (s[hi]-s[lo])*(idx-lo);
  }

  function renderLine(filtered) {
    const byYear = groupBy(filtered,'year');
    const years = Object.keys(byYear).map(Number).sort((a,b)=>a-b);
    if (!years.length) return emptyPlot('chartLine');
    const totals = years.map(y => sum(byYear[y].map(r=>r.flooded_population)) / 1e6);
    const peakIdx = totals.indexOf(Math.max(...totals));
    plot('chartLine', [
      {type:'scatter', mode:'lines+markers', x:years, y:totals, name:'People exposed (millions)',
       line:{color:'#1b6ca8', width:2.5}, marker:{size:6, color:'#1b6ca8'},
       fill:'tozeroy', fillcolor:'rgba(27,108,168,0.08)',
       hovertemplate:'%{x}: %{y:.2f}M people<extra></extra>'},
      {type:'scatter', mode:'markers+text', x:[years[peakIdx]], y:[totals[peakIdx]], name:'Peak',
       marker:{size:11, color:'#e85d4a'}, text:[String(years[peakIdx])], textposition:'top center',
       textfont:{color:'#e85d4a', size:10}, hovertemplate:'Peak %{x}: %{y:.2f}M<extra></extra>'}
    ], {
      xaxis:{title:'Year', dtick:3, gridcolor:'#eef2f7'},
      yaxis:{title:'People exposed (millions)', gridcolor:'#eef2f7'},
      showlegend:true
    });
  }

  function renderBar(filtered) {
    const by = groupBy(filtered,'region');
    const rows = Object.entries(by).map(([region, recs]) => ({region, area: sum(recs.map(r=>r.flooded_area_km2))}))
      .filter(r=>r.area>0).sort((a,b)=>a.area-b.area);
    if (!rows.length) return emptyPlot('chartBar');
    const max = Math.max(...rows.map(r=>r.area));
    const colors = rows.map(r => r.area === max ? '#e85d4a' : '#1b6ca8');
    plot('chartBar', [{
      type:'bar', orientation:'h', x: rows.map(r=>r.area), y: rows.map(r=>r.region),
      marker:{color:colors}, text: rows.map(r=>Math.round(r.area).toLocaleString()),
      textposition:'outside', cliponaxis:false, hovertemplate:'%{y}: %{x:,.0f} km�<extra></extra>'
    }], {
      margin:{l:130,r:60,t:10,b:45},
      xaxis:{title:'Cumulative flooded area (km�)', gridcolor:'#eef2f7'},
      yaxis:{title:'', automargin:true}
    });
  }

  function renderScatter(filtered) {
    const rows = filtered.filter(r => (Number(r.flooded_area_km2)||0) > 0);
    if (!rows.length) return emptyPlot('chartScatter');
    const traces = ['Low','Moderate','High','Extreme'].map(level => {
      const s = rows.filter(r => r.risk_level === level);
      return {
        type:'scatter', mode:'markers', name:level,
        x: s.map(r=>r.flooded_area_km2), y: s.map(r=>r.flooded_population),
        marker:{ size: s.map(r=>8 + (Number(r.duration_days)||0)*0.9), color:RISK_COLORS[level], opacity:0.72, line:{color:'#fff', width:0.7} },
        text: s.map(r=>`${r.region} � ${r.year} � ${r.duration_days} days`),
        hovertemplate:'%{text}<br>Area: %{x:,.0f} km�<br>Exposed: %{y:,.0f}<extra>'+level+'</extra>'
      };
    }).filter(t=>t.x.length);
    plot('chartScatter', traces, {
      xaxis:{title:'Flooded area (km�)', gridcolor:'#eef2f7'},
      yaxis:{title:'People exposed', gridcolor:'#eef2f7'},
      legend:{orientation:'h', y:-0.2}
    });
  }

  function renderBox(filtered) {
    if (!filtered.length) return emptyPlot('chartBox');
    const by = groupBy(filtered,'region');
    const ordered = Object.keys(by).sort((a,b)=>median(by[b].map(r=>r.flood_intensity_pct)) - median(by[a].map(r=>r.flood_intensity_pct)));
    const traces = ordered.map(region => ({
      type:'box', name:region, x: by[region].map(r=>r.flood_intensity_pct), orientation:'h',
      marker:{color:'#1b6ca8'}, line:{color:'#1b6ca8'}, fillcolor:'rgba(27,108,168,0.45)',
      boxpoints:'outliers', hovertemplate: region + ': %{x:.1f}%<extra></extra>'
    }));
    plot('chartBox', traces, {
      margin:{l:130,r:20,t:10,b:45},
      xaxis:{title:'Flooded share of region (%)', gridcolor:'#eef2f7', rangemode:'tozero'},
      yaxis:{automargin:true}, showlegend:false
    });
  }

  function median(arr){ const s=[...arr].map(Number).sort((a,b)=>a-b); if(!s.length) return 0; const m=Math.floor(s.length/2); return s.length%2?s[m]:(s[m-1]+s[m])/2; }

  function renderHeatmap(filtered) {
    if (!filtered.length) return emptyPlot('chartHeat');
    const cols = ['flooded_area_km2','flooded_population','flood_intensity_pct','exposure_rate_pct','risk_score','duration_days','year','dfo_fatalities','economic_loss_usd_B_year'];
    const labels = ['Area (km�)','Exposed pop.','Intensity %','Exposure %','Risk score','Duration (days)','Year','DFO fatalities','Econ. loss ($B)'];
    const matrix = cols.map(c => filtered.map(r => Number(r[c])));
    // correlation
    const corr = matrix.map((rowA, i) => matrix.map((rowB, j) => pearson(rowA, rowB)));
    const zText = corr.map(row => row.map(v => isFinite(v) ? v.toFixed(2) : ''));
    plot('chartHeat', [{
      type:'heatmap', z:corr, x:labels, y:labels, colorscale:'RdBu', zmid:0, zmin:-1, zmax:1,
      text:zText, texttemplate:'%{text}', textfont:{size:9},
      hovertemplate:'%{y} vs %{x}: %{z:.2f}<extra></extra>'
    }], { margin:{l:110,r:20,t:10,b:100}, xaxis:{tickangle:-35}, yaxis:{automargin:true} });
  }

  function pearson(a,b){
    const n = a.length; if(!n) return 0;
    const ma = mean(a), mb = mean(b);
    let num=0, da=0, db=0;
    for(let i=0;i<n;i++){ const xa=(a[i]||0)-ma, xb=(b[i]||0)-mb; num+=xa*xb; da+=xa*xa; db+=xb*xb; }
    if(da===0||db===0) return 0;
    return num/Math.sqrt(da*db);
  }

  function renderBubble(filtered) {
    // year-level context, deduped
    const ctx = yearContext(filtered);
    const rows = Object.values(ctx).filter(r => r.economic_loss_usd_B_year != null).sort((a,b)=>a.year-b.year);
    if (!rows.length) return emptyPlot('chartBubble', 'No official damage figures for the selected filters');
    const fatalities = rows.map(r=>Number(r.dfo_fatalities)||0);
    const maxFat = Math.max(1, ...fatalities);
    plot('chartBubble', [
      {type:'scatter', mode:'lines', x: rows.map(r=>r.year), y: rows.map(r=>r.economic_loss_usd_B_year),
       line:{color:'#94a3b8', width:1, dash:'dot'}, hoverinfo:'skip', showlegend:false},
      {type:'scatter', mode:'markers+text', x: rows.map(r=>r.year), y: rows.map(r=>r.economic_loss_usd_B_year),
       text: rows.map(r=>r.year===2022?'2022':''), textposition:'top center',
       marker:{ size: fatalities.map(f=>10 + (f/maxFat)*38), color: rows.map(r=>Number(r.official_severity_year)||1),
         colorscale:[[0,'#fde68a'],[0.5,'#f59e0b'],[1,'#b91c1c']], cmin:1, cmax:5,
         showscale:true, colorbar:{title:'Severity (1�5)', thickness:12},
         line:{color:'#0f2c4c', width:0.8}, opacity:0.85 },
       hovertemplate:'%{x}<br>Loss: $%{y:.2f}B<br>Fatalities: %{marker.size:.0f} (scaled)<extra></extra>'}
    ], {
      xaxis:{title:'Year', dtick:2, gridcolor:'#eef2f7'},
      yaxis:{title:'Economic loss (USD billions, official PDNA / NDMA)', gridcolor:'#eef2f7'},
      showlegend:false
    });
  }

  function renderArea(filtered) {
    if (!filtered.length) return emptyPlot('chartArea');
    const years = uniq(filtered.map(r=>r.year)).sort((a,b)=>a-b);
    const regions = uniq(filtered.map(r=>r.region));
    const totalsByRegion = {};
    regions.forEach(reg => { totalsByRegion[reg] = sum(filtered.filter(r=>r.region===reg).map(r=>r.flooded_population)); });
    const top = Object.entries(totalsByRegion).sort((a,b)=>b[1]-a[1]).slice(0,4).map(e=>e[0]);
    const groups = [...top];
    const hasOther = regions.some(r => !top.includes(r));
    if (hasOther) groups.push('Other regions');
    const traces = groups.map(g => {
      let cum = 0;
      const y = years.map(yr => {
        const val = sum(filtered.filter(r => r.year===yr && (g==='Other regions' ? !top.includes(r.region) : r.region===g)).map(r=>r.flooded_population));
        cum += val; return cum / 1e6;
      });
      return { type:'scatter', mode:'lines', stackgroup:'one', name:g, x:years, y,
        line:{width:0.5, color:REGION_COLORS[g] || '#64748b'}, fillcolor: (REGION_COLORS[g] || '#64748b') + 'cc',
        hovertemplate:`${g}<br>%{x}: %{y:.2f}M cumulative<extra></extra>` };
    });
    plot('chartArea', traces, {
      xaxis:{title:'Year', gridcolor:'#eef2f7'},
      yaxis:{title:'Cumulative people exposed (millions)', gridcolor:'#eef2f7'},
      legend:{orientation:'h', y:-0.2}
    });
  }

  function renderCount(filtered) {
    if (!filtered.length) return emptyPlot('chartCount');
    const seasons = ['Winter','Spring','Monsoon','Post-Monsoon'];
    const risks = ['Low','Moderate','High','Extreme'];
    const traces = risks.map(risk => ({
      type:'bar', name:risk,
      x: seasons,
      y: seasons.map(s => filtered.filter(r => r.season===s && r.risk_level===risk).length),
      marker:{color:RISK_COLORS[risk]},
      hovertemplate:`${risk}<br>%{x}: %{y} records<extra></extra>`
    }));
    plot('chartCount', traces, {
      barmode:'stack',
      xaxis:{title:'Season'},
      yaxis:{title:'Number of event-region records', gridcolor:'#eef2f7'},
      legend:{orientation:'h', y:-0.2}
    });
  }

  function renderViolin(filtered) {
    if (!filtered.length) return emptyPlot('chartViolin');
    const by = groupBy(filtered,'region');
    const ordered = Object.keys(by).sort((a,b)=>median(by[b].map(r=>r.exposure_rate_pct)) - median(by[a].map(r=>r.exposure_rate_pct)));
    const traces = ordered.map(region => ({
      type:'violin', name:region, x: by[region].map(r=>r.exposure_rate_pct), orientation:'h',
      side:'positive', width:1.6, points:'outliers', box:{visible:true}, meanline:{visible:true},
      line:{color:'#12a594'}, fillcolor:'rgba(18,165,148,0.45)',
      hovertemplate: region + ': %{x:.3f}%<extra></extra>'
    }));
    plot('chartViolin', traces, {
      margin:{l:130,r:20,t:10,b:45},
      xaxis:{title:'Share of regional population exposed (%)', gridcolor:'#eef2f7', rangemode:'tozero'},
      yaxis:{automargin:true}, showlegend:false, violingap:0.15
    });
  }

  function renderDistrictSpotlight() {
    const f = STATE.filters;
    // district 2022 spotlight follows region/search/area context like python side
    let rows = STATE.data.districts2022 || [];
    // only show if 2022 is within selected range and (year null or 2022)
    if (!(f.start_year <= 2022 && 2022 <= f.end_year) || (f.year != null && f.year !== 2022)) {
      emptyPlot('chartDistrict', 'No 2022 district records for the selected filters');
      $('districtTableBody').innerHTML = '<tr><td colspan="6" style="color:#64748b;padding:16px;">No 2022 district records for the selected filters.</td></tr>';
      return;
    }
    if (f.region !== 'All') rows = rows.filter(r => r.region === f.region);
    if (f.search.trim()) {
      const q = f.search.trim().toLowerCase();
      rows = rows.filter(r => [r.district, r.region].join(' ').toLowerCase().includes(q));
    }
    // area filter loosely: keep if district peak extent is within range? python used total_flood_extent_4w_km2.
    rows = rows.filter(r => (Number(r.total_flood_extent_4w_km2)||0) >= f.area_min && (Number(r.total_flood_extent_4w_km2)||0) <= Math.max(f.area_max, Number(r.total_flood_extent_4w_km2)||0));

    if (!rows.length) {
      emptyPlot('chartDistrict', 'No 2022 district records for the selected filters');
      $('districtTableBody').innerHTML = '<tr><td colspan="6" style="color:#64748b;padding:16px;">No 2022 district records for the selected filters.</td></tr>';
      return;
    }
    const top = [...rows].sort((a,b)=>(Number(b.peak_pop_exposed)||0)-(Number(a.peak_pop_exposed)||0)).slice(0,15);
    const plotRows = [...top].reverse();
    plot('chartDistrict', [{
      type:'bar', orientation:'h',
      x: plotRows.map(r => (Number(r.peak_pop_exposed)||0)/1000),
      y: plotRows.map(r => `${r.district} (${(r.region||'').slice(0,3)})`),
      marker:{ color: plotRows.map(r => (Number(r.peak_exposure_share_pct)||0) >= 50 ? '#e85d4a' : '#1b6ca8') },
      hovertemplate:'%{y}<br>Peak exposed: %{x:,.0f}K<extra></extra>',
      text: plotRows.map(r => fmtNum(r.peak_pop_exposed)), textposition:'outside', cliponaxis:false
    }], {
      margin:{l:170,r:60,t:10,b:45},
      xaxis:{title:'Peak exposed population (thousands)', gridcolor:'#eef2f7'},
      yaxis:{automargin:true}
    });

    const tableRows = [...rows].sort((a,b)=>(Number(b.peak_pop_exposed)||0)-(Number(a.peak_pop_exposed)||0)).slice(0,12);
    $('districtTableBody').innerHTML = tableRows.map(d => `
      <tr>
        <td><strong>${escapeHtml(d.district)}</strong></td>
        <td>${escapeHtml(d.region)}</td>
        <td>${fmtNum(d.total_flood_extent_4w_km2)}</td>
        <td>${fmtNum(d.peak_pop_exposed)}</td>
        <td>${Number(d.peak_exposure_share_pct||0).toFixed(1)}%</td>
        <td><span class="risk-pill ${(d.risk_level||'').toLowerCase()}">${escapeHtml(d.risk_level||'')}</span></td>
      </tr>`).join('');
  }

  // boot
  init().catch(err => {
    console.error(err);
    document.body.innerHTML = '<div style="padding:40px;font-family:Segoe UI,sans-serif;color:#0f2c4c"><h2>Dashboard could not load.</h2><p>'+escapeHtml(String(err.message||err))+'</p><p>If you opened this file directly (file://), use a local server or GitHub Pages. On GitHub Pages this loads automatically.</p></div>';
  });
})();
