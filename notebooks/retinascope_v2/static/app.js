(() => {
'use strict';
const MAX_BYTES = 25 * 1024 * 1024;
const VIEWS = ['welcome', 'dashboard', 'analysis', 'compare', 'results'];
const state = { info: null, results: null, target: 0.9, fitToData: false, guideStep: null };
let initialized = false;
let startBusy = false;

const $ = (s, r = document) => r.querySelector(s);
const pct = v => (v * 100).toFixed(1) + '%';
const num = (v, n = 3) => Number(v).toFixed(n);
const clamp01 = v => Math.min(1, Math.max(0, v));

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (typeof v === 'boolean') e[k] = v;
    else e.setAttribute(k, v);
  }
  kids.flat().forEach(k => e.append(k));
  return e;
}
function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

async function api(path, opts) {
  let r;
  try { r = await fetch(path, opts); }
  catch (e) { throw new Error('Could not reach the server. Check that app_v2.py is still running.'); }
  let data = null;
  try { data = await r.json(); } catch (e) { /* not JSON */ }
  if (!r.ok || (data && data.error)) throw new Error((data && data.error) || 'Request failed (' + r.status + ').');
  return data;
}

/* ---------- routing ---------- */
function route() {
  const id = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'welcome';
  VIEWS.forEach(v => { $('#' + v).hidden = v !== id; });
  document.querySelectorAll('header [data-view]').forEach(a => {
    if (a.dataset.view === id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.title = 'RetinaScope | ' + $('#' + id + ' h1').textContent;
  window.scrollTo(0, 0);
}
addEventListener('hashchange', route);

/* ---------- upload widget ---------- */
function upload(form, opts = {}) {
  const input = $('input[type=file]', form), zone = $('.drop', form), preview = $('.preview', form);
  const msg = $('.upmsg', form), btn = $('button.primary', form), fname = $('.fname', form);
  const clearBtn = $('.clear-btn', form);
  const api_ = { file: null, url: '' };
  const changeListeners = [];
  const busyListeners = [];
  if (opts.onChange) changeListeners.push(opts.onChange);
  if (opts.onBusy) busyListeners.push(opts.onBusy);
  const notifyChange = f => changeListeners.forEach(fn => fn(f));
  const notifyBusy = b => busyListeners.forEach(fn => fn(b));
  function resetSelection() {
    if (api_.url) { URL.revokeObjectURL(api_.url); api_.url = ''; }
    api_.file = null;
    input.value = '';
    preview.hidden = true;
    preview.removeAttribute('src');
    fname.textContent = '';
    btn.disabled = true;
    if (clearBtn) clearBtn.hidden = true;
    notifyChange(null);
  }
  function set(f) {
    msg.textContent = '';
    if (!f) return;
    const validType = f.type ? /^image\/(jpeg|png)$/.test(f.type) : /\.(jpe?g|png)$/i.test(f.name);
    if (!validType) { resetSelection(); msg.textContent = 'Please choose a JPG or PNG image.'; return; }
    if (f.size > MAX_BYTES) { resetSelection(); msg.textContent = 'File is larger than 25 MB.'; return; }
    if (api_.url) URL.revokeObjectURL(api_.url);
    api_.file = f; api_.url = URL.createObjectURL(f);
    preview.src = api_.url; preview.hidden = false;
    fname.textContent = f.name + ' (' + (f.size / 1048576).toFixed(1) + ' MB)';
    btn.disabled = false;
    if (clearBtn) clearBtn.hidden = false;
    notifyChange(f);
  }
  input.addEventListener('change', () => set(input.files[0]));
  ['dragenter', 'dragover'].forEach(e => zone.addEventListener(e, ev => { ev.preventDefault(); zone.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(e => zone.addEventListener(e, ev => { ev.preventDefault(); zone.classList.remove('over'); }));
  zone.addEventListener('drop', ev => {
    const f = ev.dataTransfer.files[0];
    if (f) { try { const dt = new DataTransfer(); dt.items.add(f); input.files = dt.files; } catch (e) { /* ignore */ } set(f); }
  });
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      msg.textContent = '';
      resetSelection();
      if (opts.onClear) opts.onClear();
    });
  }
  api_.setFile = f => {
    try { const dt = new DataTransfer(); dt.items.add(f); input.files = dt.files; } catch (e) { /* ignore */ }
    set(f);
  };
  api_.setBusy = (busy, label) => {
    btn.disabled = busy || !api_.file;
    if (label) btn.textContent = label;
    if (clearBtn) clearBtn.disabled = busy;
    notifyBusy(busy);
  };
  api_.setError = text => { msg.textContent = text; };
  api_.onChange = fn => changeListeners.push(fn);
  api_.onBusy = fn => busyListeners.push(fn);
  return api_;
}

/* ---------- demo samples ---------- */
function demoImageUrl(file) {
  return '/static/demo/' + file.split('/').map(encodeURIComponent).join('/');
}

async function loadDemoSamples() {
  let r;
  try { r = await fetch('/static/demo/demo.json'); }
  catch (e) { return null; }
  if (!r.ok) return null;
  let data;
  try { data = await r.json(); }
  catch (e) { return null; }
  if (!Array.isArray(data)) return null;
  const samples = data.filter(item =>
    item && typeof item.file === 'string' && item.file.trim() &&
    typeof item.title === 'string' && typeof item.label === 'string'
  );
  return samples.length ? samples : null;
}

function attachDemoStrip(container, up, samples) {
  if (!container || !up || !samples || !samples.length) return;
  clear(container);
  const grid = h('div', { class: 'demo-grid' });
  const buttons = [];
  let pendingFile = null;
  let loadSeq = 0;
  let isBusy = false;

  const clearSelected = () => {
    buttons.forEach(b => b.setAttribute('aria-pressed', 'false'));
  };

  samples.forEach(sample => {
    const imgUrl = demoImageUrl(sample.file);
    const btn = h('button', { type: 'button', class: 'demo-btn', 'aria-pressed': 'false' },
      h('img', { src: imgUrl, alt: 'Retinal photograph: ' + sample.title, loading: 'lazy', width: '96', height: '96' }),
      h('span', { class: 'demo-cap-title', text: sample.title }),
      h('span', { class: 'demo-cap-label', text: sample.label }));
    btn.addEventListener('click', async () => {
      if (isBusy) return;
      const seq = ++loadSeq;
      up.setError('');
      let r;
      try { r = await fetch(imgUrl); }
      catch (e) {
        if (seq === loadSeq) up.setError('Could not load sample image.');
        return;
      }
      if (seq !== loadSeq) return;
      if (!r.ok) { up.setError('Could not load sample image.'); return; }
      let blob;
      try { blob = await r.blob(); }
      catch (e) {
        if (seq === loadSeq) up.setError('Could not load sample image.');
        return;
      }
      if (seq !== loadSeq || isBusy) return;
      const mime = /^image\/(png|jpeg)$/.test(blob.type)
        ? blob.type
        : (/\.jpe?g$/i.test(sample.file) ? 'image/jpeg' : 'image/png');
      const name = sample.file.split('/').pop();
      const file = new File([blob], name, { type: mime });
      pendingFile = file;
      up.setFile(file);
      pendingFile = null;
      if (up.file === file) {
        buttons.forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      } else {
        clearSelected();
      }
    });
    buttons.push(btn);
    grid.append(btn);
  });

  up.onChange(f => {
    if (!f || f !== pendingFile) {
      loadSeq++;
      clearSelected();
    }
  });
  up.onBusy(busy => {
    isBusy = busy;
    buttons.forEach(b => { b.disabled = busy; });
  });

  container.append(
    h('div', { class: 'demo-head' },
      h('h2', { text: 'Demo samples' }),
      h('p', { class: 'muted small', text: 'Dataset images for demonstration. Research use only.' })),
    grid);
  container.hidden = false;
}

function loading(text) { return h('p', {}, h('span', { class: 'spinner' }), text); }
function errorBox(text) { return h('div', { class: 'msg-error', role: 'alert', text }); }

function meter(score, thr) {
  const m = h('div', { class: 'meter', role: 'img', 'aria-label': 'Score ' + num(score) + ' against threshold ' + num(thr) });
  m.append(h('span', { class: 'tick', style: 'left:' + clamp01(thr) * 100 + '%' }),
           h('span', { class: 'mark', style: 'left:' + clamp01(score) * 100 + '%' }));
  return [m, h('div', { class: 'meter-key' }, h('span', { text: '0' }), h('span', { text: 'black line = threshold, blue = score' }), h('span', { text: '1' }))];
}

/* ---------- dashboard ---------- */
function renderInfo() {
  const info = state.info;
  $('#backbone-line').textContent = 'Backbone: ' + info.backbone + ', input ' + info.input_size + ' x ' + info.input_size + ' pixels.';
  const dl = $('#model-list'); clear(dl);
  info.models.forEach(m => {
    const dt = h('dt', {}, h('span', { class: 'model-name', text: m.label }));
    if (typeof m.threshold === 'number') {
      dt.append(' ', h('span', { class: 'model-thr', text: 'Cutoff ' + num(m.threshold, 3) }));
    }
    dl.append(dt, h('dd', { text: m.description }));
  });
  const sel = $('#model-select');
  const prev = sel.value;
  clear(sel);
  info.models.forEach(m => {
    const thrText = typeof m.threshold === 'number' ? ' (Cutoff ' + num(m.threshold, 3) + ')' : '';
    sel.append(h('option', { value: m.id, text: m.label + thrText }));
  });
  if (prev && info.models.some(m => m.id === prev)) sel.value = prev;
  const upd = () => {
    const m = info.models.find(x => x.id === sel.value);
    const cutoff = m && typeof m.threshold === 'number' ? 'Cutoff ' + num(m.threshold, 3) + ' — ' : '';
    $('#model-desc').textContent = m ? cutoff + m.description : '';
  };
  sel.onchange = upd; upd();
}

function renderHeadline() {
  const note = $('#headline-note'), box = $('#headline-table'); clear(box);
  const r = state.results;
  if (!r || !r.available) { note.textContent = 'Results are not available. Check the results file on the server.'; return; }
  const rows = r.summary.filter(x => Math.abs(x.target - 0.9) < 1e-6);
  if (!rows.length) { note.textContent = 'No results at the 90% target.'; return; }
  note.textContent = 'RFMiD eyes labelled no-DR, each model set to catch 90% of DR cases in IDRiD. Mean over ' + r.n_seeds + ' seeds.';
  box.append(h('table', {},
    h('thead', {}, h('tr', {}, h('th', { text: 'Model' }), h('th', { class: 'num', text: 'Myopia-associated flagged' }), h('th', { class: 'num', text: 'Truly normal flagged' }))),
    h('tbody', {}, rows.map(x => h('tr', {}, h('td', { text: x.model }), h('td', { class: 'num', text: pct(x.myopic_fpr_mean) }), h('td', { class: 'num', text: pct(x.normal_fpr_mean) }))))));
}

/* ---------- welcome ---------- */
function renderWelcomeStats() {
  const wrap = $('#welcome-stats'), grid = $('#welcome-stat-grid'), note = $('#welcome-stats-note');
  if (!wrap || !grid || !note) return;
  const r = state.results;
  if (!r || !r.available || !Array.isArray(r.summary)) { wrap.hidden = true; return; }
  const rows = r.summary.filter(x => Math.abs(x.target - 0.9) < 1e-6);
  const defs = [
    { id: 'D1', cls: 'stat-d1', caption: 'Baseline' },
    { id: 'D3', cls: 'stat-d3', caption: 'Trained with myopic eyes' },
    { id: 'D3ctrl', cls: 'stat-d3ctrl', caption: 'Control' }
  ];
  const cards = defs.map(d => {
    const row = rows.find(x => x.model === d.id);
    if (!row || typeof row.myopic_fpr_mean !== 'number') return null;
    return h('div', { class: 'welcome-stat ' + d.cls },
      h('div', { class: 'welcome-stat-model', text: d.id }),
      h('div', { class: 'welcome-stat-val', text: pct(row.myopic_fpr_mean) }),
      h('p', { class: 'welcome-stat-cap', text: d.caption }));
  });
  if (cards.some(c => !c)) { wrap.hidden = true; return; }
  clear(grid);
  grid.append(...cards);
  note.textContent = 'Lower is better. Mean of ' + r.n_seeds + ' seeds.';
  wrap.hidden = false;
}

/* ---------- image analysis ---------- */
function whereRespondedBlock(explain, compact = false) {
  if (!explain || typeof explain !== 'object') return null;
  const c = Math.max(0, Number(explain.centre_pct) || 0);
  const m = Math.max(0, Number(explain.mid_pct) || 0);
  const o = Math.max(0, Number(explain.outer_pct) || 0);
  const zones = [
    { cls: 'zone-c', label: 'Centre', val: c },
    { cls: 'zone-m', label: 'Mid-field', val: m },
    { cls: 'zone-o', label: 'Outer field', val: o }
  ];
  const bar = h('div', {
    class: 'zone-bar',
    role: 'img',
    'aria-label': 'Response distribution: Centre ' + c + '%, Mid-field ' + m + '%, Outer field ' + o + '%'
  });
  zones.forEach(z => {
    if (z.val > 0) bar.append(h('span', { class: 'zone-seg ' + z.cls, style: 'flex-grow:' + z.val }));
  });
  const labels = h('div', { class: 'zone-labels' },
    zones.map(z => h('span', { class: 'zone-lab' },
      h('span', { class: 'zone-dot ' + z.cls, 'aria-hidden': 'true' }),
      z.label + ' ' + z.val + '%')));
  const part = h('div', { class: compact ? 'explain-part compact' : 'explain-part' },
    h('h4', { text: 'Where the score responded' }));
  if (typeof explain.summary === 'string' && explain.summary) {
    part.append(h('p', { class: 'explain-summary', text: explain.summary }));
  }
  part.append(bar, labels);
  if (explain.strong_area_pct !== undefined && explain.strong_area_pct !== null) {
    const areaPct = Number(explain.strong_area_pct);
    const areaText = Number.isFinite(areaPct) ? areaPct.toFixed(1) : String(explain.strong_area_pct);
    part.append(h('p', { class: 'small muted zone-area', text: 'Strong zone covers ' + areaText + '% of the visible retina.' }));
  }
  return part;
}

function explainCard(explain) {
  const card = h('section', { class: 'explain-card', role: 'note', 'aria-label': 'How the model reached this' },
    h('h3', { text: 'How the model reached this' }));
  const partA = whereRespondedBlock(explain, false);
  if (partA) card.append(partA);
  card.append(
    h('div', { class: 'explain-part' },
      h('h4', { text: 'How the score is made' }),
      h('ol', { class: 'explain-steps' },
        h('li', { text: 'The photo is cropped, resized to 512 px and masked to the retina.' }),
        h('li', { text: 'EfficientNet-B0 turns it into image features.' }),
        h('li', { text: 'These are combined into one number, the score.' }),
        h('li', { text: 'The score is compared with the model\'s cutoff: at or above is flagged.' }))),
    h('p', { class: 'muted small explain-disclaimer', text: 'This shows where the score responded, not why a doctor would call it DR. It does not prove how the model reasons. A flag is not a diagnosis.' }));
  return card;
}

function myopicFpr90(modelName) {
  const r = state.results;
  if (!r || !r.available || !Array.isArray(r.summary)) return null;
  const row = r.summary.find(x => x.model === modelName && Math.abs(x.target - 0.9) < 1e-6);
  if (!row || typeof row.myopic_fpr_mean !== 'number') return null;
  return Math.round(row.myopic_fpr_mean * 100);
}

function whyFlaggedCard(results) {
  const byModel = Object.fromEntries(results.map(r => [r.model || r.label, r]));
  const d1Flagged = Boolean(byModel.D1 && byModel.D1.flagged);
  const d3Flagged = Boolean(byModel.D3 && byModel.D3.flagged);
  const allFlagged = results.length > 0 && results.every(r => Boolean(r.flagged));
  const noneFlagged = results.length > 0 && results.every(r => !r.flagged);

  let title, text, tone;
  if (d1Flagged && !d3Flagged) {
    title = 'Possible baseline false alarm';
    const x = myopicFpr90('D1');
    const y = myopicFpr90('D3');
    const nums = (x !== null && y !== null)
      ? ' In our test set this pattern was common for myopia-associated eyes without DR: D1 flagged ' + x + '% of them and D3 flagged ' + y + '%.'
      : '';
    text = 'The baseline model (D1) flags this eye, but D3, trained with myopia-associated eyes, does not.' +
      nums + ' This does not show that this eye is myopic or free of DR.';
    tone = 'why-warn';
  } else if (allFlagged) {
    title = 'All models flag this eye';
    text = 'This could be DR, but the models also flag some other eye diseases. A flag is not a diagnosis.';
    tone = 'why-flag';
  } else if (noneFlagged) {
    title = 'No model flags this eye';
    text = 'A missing flag is not proof that no disease is present.';
    tone = 'why-clear';
  } else {
    title = 'Models disagree';
    text = 'Treat this result as uncertain.';
    tone = 'why-warn';
  }
  return h('section', { class: 'card why-card ' + tone, role: 'note', 'aria-label': 'Why was this flagged?' },
    h('h2', { text: 'Why was this flagged?' }),
    h('h3', { text: title }),
    h('p', { text }));
}

function resultFacts(d) {
  const info = state.info, backbone = info ? info.backbone : '';
  return h('dl', { class: 'facts' },
    h('dt', { text: 'Predicted class' }), h('dd', { text: d.predicted_class }),
    h('dt', { text: 'Model score' }), h('dd', { text: num(d.score) }),
    h('dt', { text: 'Threshold' }), h('dd', { text: num(d.threshold) }),
    h('dt', { text: 'Configuration' }), h('dd', { text: d.label + ': ' + d.description + (backbone ? ' (' + backbone + ')' : '') }));
}

function initAnalysis(compareCtrl) {
  const form = $('#form-analysis'), out = $('#analysis-out');
  const resetOut = () => { clear(out); out.append(h('p', { class: 'muted', text: 'The result will appear here.' })); };
  const up = upload(form, { onClear: resetOut });
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (!up.file) return;
    up.setBusy(true, 'Analysing...'); clear(out); out.append(loading('Analysing image...'));
    const fd = new FormData(); fd.append('image', up.file); fd.append('model', $('#model-select').value);
    try {
      const d = await api('/api/predict', { method: 'POST', body: fd });
      clear(out);
      out.append(
        h('div', { class: 'verdict ' + (d.flagged ? 'flag' : 'clear') }, h('div', { class: 'big', text: d.predicted_class })),
        resultFacts(d), ...meter(d.score, d.threshold));
      const heat = h('img', { class: 'heat', src: d.heatmap, alt: 'Grad-CAM heatmap' });
      const slider = h('input', { type: 'range', min: '0', max: '100', value: '45', id: 'op', 'aria-label': 'Heatmap opacity' });
      slider.addEventListener('input', () => { heat.style.opacity = slider.value / 100; });
      const handoffBtn = h('button', { type: 'button', class: 'secondary', id: 'btn-compare-handoff', text: 'Compare this image on all 3 models' });
      handoffBtn.addEventListener('click', () => {
        if (!up.file || !compareCtrl) return;
        location.hash = '#compare';
        route();
        compareCtrl.runWithFile(up.file);
      });
      out.append(h('div', { class: 'imgs' },
        h('figure', {}, h('img', { src: up.url, alt: 'Uploaded image' }), h('figcaption', { text: 'Original upload' })),
        h('figure', {}, h('img', { src: d.input, alt: 'Model input' }), h('figcaption', { text: 'Model input (cropped, masked)' })),
        h('figure', {}, h('div', { class: 'stack' }, h('img', { src: d.input, alt: '' }), heat),
          h('div', { class: 'slider' }, h('span', { text: 'Opacity' }), slider),
          h('figcaption', { text: 'Grad-CAM blended on model input' }))),
        explainCard(d.explain),
        h('p', { class: 'muted small', text: 'A flag is not a diagnosis. Hazy, dark or myopic eyes may cause false alarms. The heatmap is illustrative only.' }),
        handoffBtn);
    } catch (e) { clear(out); out.append(errorBox(e.message)); }
    finally { up.setBusy(false, 'Analyse image'); }
  });
  return up;
}

/* ---------- model comparison ---------- */
function initCompare() {
  const form = $('#form-compare'), out = $('#compare-out');
  let busy = false;
  const up = upload(form, { onClear: () => clear(out) });
  async function runCompare() {
    if (!up.file || busy) return;
    busy = true;
    up.setBusy(true, 'Comparing...'); clear(out); out.append(loading('Running all three models...'));
    const fd = new FormData(); fd.append('image', up.file);
    try {
      const d = await api('/api/compare', { method: 'POST', body: fd });
      clear(out);
      const baseImgs = [];
      const heatImgs = [];
      const hasInteractive = Boolean(d.input && d.results.some(r => r.heatmap));
      const grid = h('div', { class: 'compare-grid' });
      d.results.forEach(r => {
        let media;
        if (d.input && r.heatmap) {
          const base = h('img', { src: d.input, alt: 'Model input for ' + r.label });
          const heat = h('img', { class: 'heat', src: r.heatmap, alt: 'Grad-CAM heatmap for ' + r.label });
          baseImgs.push(base);
          heatImgs.push(heat);
          media = h('div', { class: 'stack' }, base, heat);
        } else {
          media = h('img', { src: r.overlay, alt: 'Grad-CAM overlay for ' + r.label });
        }
        const card = h('div', { class: 'card' },
          h('h3', { text: r.label }), h('p', { class: 'muted small', text: r.description }),
          h('span', { class: 'tag ' + (r.flagged ? 'flag' : 'clear'), text: r.flagged ? 'Flagged' : 'Not flagged' }),
          h('p', { class: 'small', text: 'Score ' + num(r.score) + ' against threshold ' + num(r.threshold) }),
          ...meter(r.score, r.threshold),
          media,
          h('p', { class: 'muted small', text: 'Grad-CAM overlay (illustrative)' }));
        const partA = whereRespondedBlock(r.explain, true);
        if (partA) card.append(partA);
        grid.append(card);
      });
      if (hasInteractive) {
        let mode = 'overlay';
        const modes = [
          { id: 'input', label: 'Input' },
          { id: 'heatmap', label: 'Heatmap' },
          { id: 'overlay', label: 'Overlay' }
        ];
        const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Comparison image layer' });
        const modeBtns = modes.map(m => {
          const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(m.id === mode), text: m.label });
          b.addEventListener('click', () => { mode = m.id; sync(); });
          seg.append(b);
          return { id: m.id, btn: b };
        });
        const slider = h('input', { type: 'range', id: 'compare-op', min: '0', max: '100', value: '45' });
        const opOut = h('output', { for: 'compare-op', text: '45%' });
        const sync = () => {
          modeBtns.forEach(({ id, btn }) => btn.setAttribute('aria-checked', String(id === mode)));
          const isOverlay = mode === 'overlay';
          const baseOp = mode === 'heatmap' ? 0 : 1;
          const heatOp = mode === 'input' ? 0 : (mode === 'heatmap' ? 1 : slider.value / 100);
          slider.disabled = !isOverlay;
          opOut.textContent = mode === 'input' ? '0%' : (mode === 'heatmap' ? '100%' : slider.value + '%');
          baseImgs.forEach(img => { img.style.opacity = baseOp; });
          heatImgs.forEach(img => { img.style.opacity = heatOp; });
        };
        slider.addEventListener('input', sync);
        sync();
        out.append(h('div', { class: 'compare-controls' },
          seg,
          h('div', { class: 'slider' }, h('label', { for: 'compare-op', text: 'Heatmap opacity' }), slider, opOut)));
      }
      out.append(grid);
      const flags = d.results.filter(r => r.flagged).length;
      out.append(
        h('p', { class: 'muted', text: flags === 0 || flags === d.results.length
          ? 'All three models gave the same decision for this image.'
          : 'The models disagree on this image: ' + flags + ' of ' + d.results.length + ' flagged it.' }),
        whyFlaggedCard(d.results));
    } catch (e) { clear(out); out.append(errorBox(e.message)); }
    finally { busy = false; up.setBusy(false, 'Compare models'); }
  }
  form.addEventListener('submit', ev => {
    ev.preventDefault();
    runCompare();
  });
  return {
    up,
    runWithFile(file) {
      if (busy || !file) return;
      up.setFile(file);
      if (up.file) runCompare();
    }
  };
}

/* ---------- research results ---------- */
const NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, text) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}

function chart(key, target) {
  const r = state.results, models = [...new Set(r.summary.map(x => x.model))];
  const rows = r.summary.filter(x => Math.abs(x.target - target) < 1e-6);
  const seedRows = r.per_seed.filter(x => Math.abs(x.target - target) < 1e-6);
  let yMax = 1;
  let ticks = [0, 0.25, 0.5, 0.75, 1];
  if (state.fitToData) {
    const vals = [];
    rows.forEach(row => vals.push(row[key + '_mean'], row[key + '_min'], row[key + '_max']));
    seedRows.forEach(row => vals.push(row[key]));
    const dataMax = vals.length ? Math.max(0, ...vals) : 0;
    const steps = [1, 2, 2.5, 3, 4, 5, 10, 15, 20, 25];
    const stepPct = steps.find(st => 4 * st >= dataMax * 100 * 1.1) || 25;
    yMax = Math.min(1, (4 * stepPct) / 100);
    ticks = [0, 1, 2, 3, 4].map(i => (i * stepPct) / 100);
  }
  const fmtTick = t => (Math.round(t * 1000) / 10) + '%';
  const W = 560, H = 280, m = { l: 44, r: 12, t: 16, b: 34 }, pw = W - m.l - m.r, ph = H - m.t - m.b;
  const y = v => m.t + ph * (1 - v / yMax), band = pw / models.length, bw = band * 0.42;
  const s = svg('svg', { class: 'chart', viewBox: '0 0 ' + W + ' ' + H, role: 'img',
    'aria-label': 'Bar chart of ' + key.replace('_', ' ') + ' by model at ' + Math.round(target * 100) + ' percent sensitivity target' });
  ticks.forEach(t => {
    s.append(svg('line', { class: 'axis', x1: m.l, x2: W - m.r, y1: y(t), y2: y(t) }),
             svg('text', { class: 'lab', x: m.l - 6, y: y(t) + 4, 'text-anchor': 'end' }, fmtTick(t)));
  });
  models.forEach((name, i) => {
    const row = rows.find(x => x.model === name);
    if (!row) return;
    const cx = m.l + band * (i + 0.5), mean = row[key + '_mean'], lo = row[key + '_min'], hi = row[key + '_max'];
    const g = svg('g', {});
    g.append(svg('title', {}, name + ': mean ' + pct(mean) + ', range ' + pct(lo) + ' to ' + pct(hi)));
    g.append(svg('rect', { class: 'm' + Math.min(i, 2), x: cx - bw / 2, y: y(mean), width: bw, height: Math.max(0, y(0) - y(mean)) }));
    g.append(svg('line', { class: 'whisk', x1: cx, x2: cx, y1: y(lo), y2: y(hi) }),
             svg('line', { class: 'whisk', x1: cx - 6, x2: cx + 6, y1: y(lo), y2: y(lo) }),
             svg('line', { class: 'whisk', x1: cx - 6, x2: cx + 6, y1: y(hi), y2: y(hi) }));
    const seeds = seedRows.filter(x => x.model === name);
    seeds.forEach((x, j) => {
      const dot = svg('circle', { class: 'dot', cx: cx + (j - (seeds.length - 1) / 2) * 7, cy: y(x[key]), r: 3.5 });
      dot.append(svg('title', {}, 'Seed ' + x.seed + ': ' + pct(x[key])));
      g.append(dot);
    });
    g.append(svg('text', { class: 'val', x: cx, y: Math.max(11, y(hi) - 6), 'text-anchor': 'middle' }, pct(mean)));
    g.append(svg('text', { class: 'lab', x: cx, y: H - 10, 'text-anchor': 'middle' }, name));
    s.append(g);
  });
  return s;
}

const CAPTIONS = {
  'fig_matched_sensitivity.png': 'False alarms at matched DR sensitivity.',
  'fig_paired_seeds.png': 'Myopic false-alarm rate per training seed at 90% DR sensitivity.',
  'fig_myopic_vs_normal.png': 'Myopia-associated versus truly normal eyes at each model\'s own threshold.',
  'fig_myopic_fpr.png': 'Myopic false alarms at own threshold and at a matched 5% rate (exploratory).',
  'augmentation_examples.png': 'Training augmentation examples. Left column: mask only.'
};

function figureCaption(name, nSeeds) {
  const base = CAPTIONS[name] || name;
  if (name === 'augmentation_examples.png') return base;
  return base + ' Figure from an earlier analysis. The table above is the current ' + nSeeds + '-seed result.';
}

function wholePct(v) {
  return Math.round(v * 100);
}

function summarizeTargetRows(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const byModel = Object.fromEntries(rows.map(x => [x.model, x]));
  const d1 = byModel.D1, d3 = byModel.D3, d3ctrl = byModel.D3ctrl;
  const required = [d1, d3, d3ctrl];
  if (required.some(x => !x ||
      typeof x.rf_sens_mean !== 'number' ||
      typeof x.myopic_fpr_mean !== 'number' ||
      typeof x.normal_fpr_mean !== 'number')) {
    return null;
  }
  const sensMeans = required.map(x => x.rf_sens_mean);
  const sensMinRaw = Math.min(...sensMeans);
  const sensMaxRaw = Math.max(...sensMeans);
  const roughlyHalves = d1.myopic_fpr_mean > 0 &&
    d3.myopic_fpr_mean <= 0.7 * d1.myopic_fpr_mean &&
    d3ctrl.myopic_fpr_mean <= 0.7 * d1.myopic_fpr_mean;
  const nD1 = wholePct(d1.normal_fpr_mean);
  const nD3 = wholePct(d3.normal_fpr_mean);
  const nD3ctrl = wholePct(d3ctrl.normal_fpr_mean);
  const bothNormalHigher = d3.normal_fpr_mean > d1.normal_fpr_mean &&
    d3ctrl.normal_fpr_mean > d1.normal_fpr_mean &&
    nD3 > nD1 && nD3ctrl > nD1;
  return {
    d1, d3, d3ctrl,
    sensAvgPct: wholePct(sensMeans.reduce((a, b) => a + b, 0) / sensMeans.length),
    sensSpreadPts: (sensMaxRaw - sensMinRaw) * 100,
    sensMinPct: wholePct(sensMinRaw),
    sensMaxPct: wholePct(sensMaxRaw),
    mD1: wholePct(d1.myopic_fpr_mean),
    mD3: wholePct(d3.myopic_fpr_mean),
    mD3ctrl: wholePct(d3ctrl.myopic_fpr_mean),
    roughlyHalves,
    nD1, nD3, nD3ctrl,
    bothNormalHigher
  };
}

function renderPlainResults(r, rows) {
  const card = $('#results-plain'), body = $('#results-plain-body');
  if (!card || !body) return;
  const s = r && r.available ? summarizeTargetRows(rows) : null;
  if (!s) {
    card.hidden = true;
    clear(body);
    return;
  }

  const line1Text = (s.sensSpreadPts > 3 && s.sensMinPct !== s.sensMaxPct)
    ? 'How many real DR cases each model catches: ' + s.sensMinPct + '% to ' + s.sensMaxPct + '%.'
    : 'How many real DR cases each model catches: about ' + s.sensAvgPct + '% for all three models.';

  const myopicDefs = [
    { val: s.mD1, label: 'Baseline (D1)', cls: 'pw-stat-d1' },
    { val: s.mD3, label: 'D3', cls: 'pw-stat-d3' },
    { val: s.mD3ctrl, label: 'D3ctrl (control)', cls: 'pw-stat-d3ctrl' }
  ];
  const statGrid = h('div', { class: 'pw-grid' }, myopicDefs.map(item =>
    h('div', { class: 'pw-stat ' + item.cls },
      h('div', { class: 'pw-stat-label', text: item.label }),
      h('div', { class: 'pw-stat-val', text: item.val + '%' }))));

  const line3Text = s.roughlyHalves
    ? 'Training with extra images cuts these false alarms by a large share.'
    : 'Compare the three numbers above.';

  const line4Text = 'Normal eyes wrongly flagged: D1 ' + s.nD1 + '%, D3 ' + s.nD3 + '%, D3ctrl ' + s.nD3ctrl + '%.';
  const tradeOff = h('div', { class: 'pw-tradeoff' },
    h('p', { class: 'pw-tradeoff-line', text: line4Text }));
  if (s.bothNormalHigher) {
    tradeOff.append(h('p', { class: 'pw-tradeoff-cap', text: 'A small cost: the trained models flag slightly more normal eyes.' }));
  }

  const nSeeds = typeof r.n_seeds === 'number' ? r.n_seeds : '?';
  const mutedText = 'Each model was trained ' + nSeeds + ' times. Exploratory results. A flag is not a diagnosis.';

  clear(body);
  body.append(
    h('p', { class: 'pw-catch', text: line1Text }),
    h('div', { class: 'pw-main' },
      statGrid,
      h('p', { class: 'pw-main-cap', text: 'of myopia-associated eyes without DR wrongly flagged. Lower is better.' })),
    h('p', { class: 'pw-takeaway', text: line3Text }),
    tradeOff,
    h('p', { class: 'pw-foot muted small', text: mutedText })
  );
  card.hidden = false;
}

function clearTableHighlight() {
  const tw = $('#results-table');
  if (!tw) return;
  tw.querySelectorAll('.guide-hl, .guide-hl-val').forEach(el => {
    el.classList.remove('guide-hl', 'guide-hl-val');
  });
}

function highlightTableColumn(colIndex, emphasizeValues = false) {
  clearTableHighlight();
  if (colIndex === null || colIndex === undefined) return;
  const tw = $('#results-table');
  if (!tw) return;
  const table = tw.querySelector('table');
  if (!table) return;
  table.querySelectorAll('tr').forEach(tr => {
    const cell = tr.children[colIndex];
    if (!cell) return;
    cell.classList.add('guide-hl');
    if (emphasizeValues && cell.tagName === 'TD') {
      cell.classList.add('guide-hl-val');
    }
  });
  const headRow = table.querySelector('thead tr');
  const th = headRow && headRow.children[colIndex];
  if (th && tw.scrollWidth > tw.clientWidth) {
    const left = th.offsetLeft;
    const right = left + th.offsetWidth;
    if (left < tw.scrollLeft) tw.scrollLeft = Math.max(0, left - 12);
    else if (right > tw.scrollLeft + tw.clientWidth) tw.scrollLeft = right - tw.clientWidth + 12;
  }
}

function tableGuideSteps(rows) {
  const s = summarizeTargetRows(rows);
  let step5Text = 'Results for the selected sensitivity target.';
  if (s) {
    const parts = [
      'D1 wrongly flags ' + s.mD1 + '% of myopic eyes. D3 flags ' + s.mD3 + '% and D3ctrl ' + s.mD3ctrl + '%, while catching about ' + s.sensAvgPct + '% of real DR.',
      s.roughlyHalves
        ? 'Training with extra images cuts these false alarms by a large share.'
        : 'Compare the three numbers.'
    ];
    if (s.bothNormalHigher) {
      parts.push('The trained models flag slightly more normal eyes (' + s.nD3 + '%, ' + s.nD3ctrl + '% vs ' + s.nD1 + '%).');
    }
    step5Text = parts.join(' ');
  }
  return [
    {
      title: '1. Models (rows)',
      col: 0,
      emphasizeValues: false,
      text: 'D1 is the baseline, trained on APTOS only. D3 adds extra images that include myopic eyes. D3ctrl adds the same amount of extra images without myopia, as a control.'
    },
    {
      title: '2. Myopic eyes wrongly flagged',
      col: 1,
      emphasizeValues: false,
      text: 'Myopic eyes wrongly flagged: eyes the dataset labels no-DR and associates with myopia. Lower is better.'
    },
    {
      title: '3. Normal eyes wrongly flagged',
      col: 2,
      emphasizeValues: false,
      text: 'Normal eyes wrongly flagged: ordinary eyes with no disease label. Lower is better.'
    },
    {
      title: '4. Real DR cases caught',
      col: 3,
      emphasizeValues: false,
      text: 'Real DR cases caught: the share of true DR cases we still find. Higher is better. This shows the models are compared fairly.'
    },
    {
      title: '5. What the numbers show',
      col: 1,
      emphasizeValues: true,
      text: step5Text
    },
    {
      title: '6. Limits of these results',
      col: null,
      emphasizeValues: false,
      text: 'D3 and D3ctrl overlap, so we cannot say that myopic images beat non-myopic ones. These results are exploratory and are not clinical validation.'
    }
  ];
}

function closeTableGuide(restoreFocus = false) {
  state.guideStep = null;
  const panel = $('#table-guide-panel'), startBtn = $('#table-guide-btn');
  if (panel) panel.hidden = true;
  if (startBtn) startBtn.setAttribute('aria-expanded', 'false');
  clearTableHighlight();
  if (restoreFocus && startBtn && !startBtn.hidden) startBtn.focus();
}

function renderTableGuide(r, rows) {
  const card = $('#table-guide'), seedsEl = $('#table-guide-seeds');
  const startBtn = $('#table-guide-btn'), panel = $('#table-guide-panel');
  if (!card || !panel) return;
  if (!r || !r.available || !Array.isArray(rows) || !rows.length) {
    card.hidden = true;
    closeTableGuide(false);
    return;
  }
  const nSeeds = typeof r.n_seeds === 'number' ? r.n_seeds : '?';
  if (seedsEl) {
    seedsEl.textContent = 'Each row is one model, trained ' + nSeeds + ' times. Numbers are averages. The brackets show the best and worst run.';
  }
  card.hidden = false;

  if (state.guideStep === null) {
    panel.hidden = true;
    clearTableHighlight();
    if (startBtn) startBtn.setAttribute('aria-expanded', 'false');
    return;
  }

  const steps = tableGuideSteps(rows);
  const idx = Math.min(Math.max(1, state.guideStep), steps.length) - 1;
  state.guideStep = idx + 1;
  const step = steps[idx];

  $('#table-guide-step-heading').textContent = step.title;
  $('#table-guide-count').textContent = 'Step ' + state.guideStep + ' of ' + steps.length;
  $('#table-guide-text').textContent = step.text;
  $('#table-guide-back').disabled = state.guideStep === 1;
  $('#table-guide-next').textContent = state.guideStep === steps.length ? 'Done' : 'Next';

  panel.hidden = false;
  if (startBtn) startBtn.setAttribute('aria-expanded', 'true');
  highlightTableColumn(step.col, step.emphasizeValues);
}

function initTableGuide() {
  const startBtn = $('#table-guide-btn'), panel = $('#table-guide-panel');
  const backBtn = $('#table-guide-back'), nextBtn = $('#table-guide-next'), closeBtn = $('#table-guide-close');
  if (!startBtn || !panel || !backBtn || !nextBtn || !closeBtn) return;

  const currentRows = () => {
    const r = state.results;
    if (!r || !r.available || !Array.isArray(r.summary)) return [];
    return r.summary.filter(x => Math.abs(x.target - state.target) < 1e-6);
  };

  startBtn.addEventListener('click', () => {
    state.guideStep = 1;
    renderTableGuide(state.results, currentRows());
    panel.focus();
  });

  backBtn.addEventListener('click', () => {
    if (state.guideStep === null || state.guideStep <= 1) return;
    state.guideStep -= 1;
    renderTableGuide(state.results, currentRows());
  });

  nextBtn.addEventListener('click', () => {
    if (state.guideStep === null) return;
    if (state.guideStep >= 6) {
      closeTableGuide(true);
      return;
    }
    state.guideStep += 1;
    renderTableGuide(state.results, currentRows());
  });

  closeBtn.addEventListener('click', () => closeTableGuide(true));

  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && state.guideStep !== null && !$('#results').hidden) {
      ev.preventDefault();
      closeTableGuide(true);
    }
  });
}

function renderResults() {
  const r = state.results, def = $('#results-def'), body = $('#results-body');
  if (!r || !r.available) {
    def.textContent = 'Results are not available. Check that the results file exists on the server.';
    body.hidden = true;
    const plain = $('#results-plain');
    if (plain) plain.hidden = true;
    renderTableGuide(null, []);
    return;
  }
  def.textContent = r.definition + ' Mean over ' + r.n_seeds + ' training seeds.';
  body.hidden = false;
  const targets = [...new Set(r.summary.map(x => x.target))].sort((a, b) => a - b);
  if (!targets.includes(state.target)) state.target = targets.includes(0.9) ? 0.9 : targets[0];
  const tb = $('#target-buttons'); clear(tb);
  const seg = h('div', { class: 'seg' });
  targets.forEach(t => {
    const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(t === state.target), text: Math.round(t * 100) + '%' });
    b.addEventListener('click', () => { state.target = t; renderResults(); });
    seg.append(b);
  });
  tb.append(seg);

  const rows = r.summary.filter(x => Math.abs(x.target - state.target) < 1e-6);
  renderPlainResults(r, rows);
  const range = (a, lo, hi) => pct(a) + ' (' + pct(lo) + ' to ' + pct(hi) + ')';
  const tw = $('#results-table'); clear(tw);
  tw.append(h('table', {},
    h('caption', { text: 'Mean (minimum to maximum) over seeds. RFMiD eyes labelled no-DR; cut-offs set on IDRiD at the selected sensitivity. The range shows the best and worst of the repeated training runs.' }),
    h('thead', {}, h('tr', {}, h('th', { text: 'Model' }), h('th', { class: 'num', text: 'Myopic eyes wrongly flagged (lower is better)' }),
      h('th', { class: 'num', text: 'Normal eyes wrongly flagged (lower is better)' }), h('th', { class: 'num', text: 'Real DR cases caught (higher is better)' }))),
    h('tbody', {}, rows.map(x => h('tr', {}, h('td', { text: x.model }),
      h('td', { class: 'num', text: range(x.myopic_fpr_mean, x.myopic_fpr_min, x.myopic_fpr_max) }),
      h('td', { class: 'num', text: range(x.normal_fpr_mean, x.normal_fpr_min, x.normal_fpr_max) }),
      h('td', { class: 'num', text: range(x.rf_sens_mean, x.rf_sens_min, x.rf_sens_max) }))))));
  renderTableGuide(r, rows);

  const cm = $('#chart-myopic'), cn = $('#chart-normal'); clear(cm); clear(cn);
  cm.append(chart('myopic_fpr', state.target)); cn.append(chart('normal_fpr', state.target));

  const fl = $('#figure-list'); clear(fl);
  if (!r.figures.length) fl.append(h('p', { class: 'muted', text: 'No figure files found on the server.' }));
  r.figures.forEach(n => {
    const cap = figureCaption(n, r.n_seeds);
    fl.append(h('figure', {}, h('img', { src: '/figures/' + encodeURIComponent(n), alt: cap, loading: 'lazy' }),
      h('figcaption', { text: cap })));
  });
}

/* ---------- start ---------- */
function showRetryError(node, message) {
  clear(node);
  const btn = h('button', { type: 'button', class: 'retry-btn', text: 'Retry' });
  btn.addEventListener('click', () => start());
  node.append(document.createTextNode(message + ' '), btn);
}

async function start() {
  if (!initialized) {
    initialized = true;
    route();
    const compareCtrl = initCompare();
    const analysisUp = initAnalysis(compareCtrl);
    initTableGuide();
    loadDemoSamples().then(samples => {
      if (!samples) return;
      attachDemoStrip($('#demo-analysis'), analysisUp, samples);
      attachDemoStrip($('#demo-compare'), compareCtrl.up, samples);
    });
    const axisButtons = $('#axis-mode-buttons');
    if (axisButtons) {
      axisButtons.querySelectorAll('button').forEach(btn => {
        btn.addEventListener('click', () => {
          state.fitToData = btn.dataset.fit === 'true';
          axisButtons.querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b === btn)));
          if (state.results && state.results.available) {
            const cm = $('#chart-myopic'), cn = $('#chart-normal');
            clear(cm); clear(cn);
            cm.append(chart('myopic_fpr', state.target));
            cn.append(chart('normal_fpr', state.target));
          }
        });
      });
    }
    const details = $('#results-details');
    if (details) {
      let detailsWasOpen = false;
      addEventListener('beforeprint', () => {
        detailsWasOpen = details.open;
        details.open = true;
      });
      addEventListener('afterprint', () => {
        details.open = detailsWasOpen;
      });
    }
  }
  if (startBusy) return;
  startBusy = true;
  document.querySelectorAll('.retry-btn').forEach(b => { b.disabled = true; });
  try {
    if (!state.info) {
      try { state.info = await api('/api/info'); renderInfo(); }
      catch (e) { showRetryError($('#backbone-line'), e.message); $('#model-list').replaceChildren(); }
    }
    if (!state.results) {
      try { state.results = await api('/api/results'); }
      catch (e) {
        state.results = null;
        clear($('#headline-table'));
        $('#results-body').hidden = true;
        if ($('#results-plain')) $('#results-plain').hidden = true;
        renderTableGuide(null, []);
        renderWelcomeStats();
        showRetryError($('#headline-note'), e.message);
        showRetryError($('#results-def'), e.message);
        return;
      }
      renderWelcomeStats(); renderHeadline(); renderResults();
    }
  } finally {
    startBusy = false;
  }
}
start();
})();
