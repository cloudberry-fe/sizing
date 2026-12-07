import { toTB, calcPhysical, calcVM, calcCloud, calcEnterprise, summarize, recommendVMProfile } from './calc.js';
import { PHYSICAL_PRESETS, VM_PROFILES, CLOUD_SCHEMES, CONCURRENCY_LEVELS } from './config.js';
import { t } from './i18n.js';

function readStoredLang() {
  try { return localStorage.getItem('lang') || 'zh'; } catch { return 'zh'; }
}

const state = {
  lang: readStoredLang(),
  infra: 'physical',
  presetId: 'sas_std',
  vmProfileSel: 'auto',
  schemeId: 'aws_ebs',
};

const $ = id => document.getElementById(id);

function fmt(key, vars) {
  let s = t(key, state.lang);
  for (const [k, v] of Object.entries(vars || {})) s = s.replaceAll(`{${k}}`, v);
  return s;
}

function fmtNum(x) {
  const s = x.toFixed(1);
  return s.endsWith('.0') ? s.slice(0, -2) : s;
}

function populatePresetCards() {
  $('preset-cards').innerHTML = PHYSICAL_PRESETS.map(p => `
    <button type="button" class="preset-card${p.id === state.presetId ? ' selected' : ''}" data-preset="${p.id}">
      <span class="preset-name">${t('preset.' + p.id, state.lang)}</span>
      <span class="preset-desc">${t('preset.' + p.id + '.desc', state.lang)}</span>
    </button>`).join('');
}

function populateVMProfile() {
  const opts = [`<option value="auto"${state.vmProfileSel === 'auto' ? ' selected' : ''}>${t('vmprofile.auto', state.lang)}</option>`]
    .concat(VM_PROFILES.map(p =>
      `<option value="${p.id}"${state.vmProfileSel === p.id ? ' selected' : ''}>${t('vmprofile.' + p.id, state.lang)}</option>`));
  $('vm-profile').innerHTML = opts.join('');
}

function populateCloudScheme() {
  const byProvider = {};
  for (const s of CLOUD_SCHEMES) (byProvider[s.provider] ||= []).push(s);
  $('cloud-scheme').innerHTML = Object.entries(byProvider).map(([prov, schemes]) =>
    `<optgroup label="${prov}">` + schemes.map(s =>
      `<option value="${s.id}"${s.id === state.schemeId ? ' selected' : ''}>` +
      `${t(s.kindKey, state.lang)} · ${s.segment.instance}</option>`).join('') + '</optgroup>').join('');
}

function populateConcurrency() {
  const prev = $('concurrency').value;
  $('concurrency').innerHTML = CONCURRENCY_LEVELS
    .map(c => `<option value="${c.id}">${t('conc.' + c.id, state.lang)}</option>`).join('');
  if (prev) $('concurrency').value = prev;
}

function applyLang() {
  document.documentElement.lang = state.lang;
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n, state.lang); });
  $('lang-toggle').textContent = state.lang === 'zh' ? 'EN' : '中';
  populatePresetCards();
  populateVMProfile();
  populateCloudScheme();
  populateConcurrency();
}

function specText(r) {
  const bomLines = (r.bom || []).map(b =>
    `<div class="bom-line"><span class="bom-k">${t(b.labelKey, state.lang)}</span>` +
    `<span class="bom-v">${b.valueKey ? t(b.valueKey, state.lang) : b.value}</span></div>`).join('');
  if (r.cpu == null) return `<span class="spec-main">${r.instance || '—'}</span>` + bomLines;
  const st = r.storageTB == null ? '' :
    ` / ${r.storageTB >= 1 ? fmtNum(r.storageTB) + 'T' : fmtNum(r.storageTB * 1024) + 'G'}`;
  const inst = r.instance ? `<span class="spec-inst">${r.instance}</span>` : '';
  const main = `<span class="spec-main">${r.cpu} ${t(r.cpuUnitKey, state.lang)} / ${r.memGB}G${st}</span>`;
  return inst + main + bomLines;
}

function activeVMProfileId(dataTB) {
  return state.vmProfileSel === 'auto' ? recommendVMProfile(dataTB).id : state.vmProfileSel;
}

function compute() {
  const size = parseFloat($('data-size').value);
  const valid = Number.isFinite(size) && size > 0;
  $('input-error').hidden = valid;
  $('result-card').hidden = !valid;
  if (!valid) return;

  const dataTB = toTB(size, $('data-unit').value);
  const compressionRatio = Math.max(1, parseFloat($('compression').value) || 1);
  const concurrencyFactor = (CONCURRENCY_LEVELS.find(c => c.id === $('concurrency').value) || CONCURRENCY_LEVELS[0]).factor;
  let r;
  if (state.infra === 'physical') {
    r = calcPhysical({ dataTB, compressionRatio, presetId: state.presetId, concurrencyFactor });
  } else if (state.infra === 'vm') {
    r = calcVM({ dataTB, compressionRatio, profileId: activeVMProfileId(dataTB), concurrencyFactor, mirrorless: $('mirrorless').checked });
  } else if (state.infra === 'cloud') {
    r = calcCloud({ dataTB, compressionRatio, schemeId: state.schemeId, concurrencyFactor, mirrorless: $('mirrorless').checked });
  } else {
    r = calcEnterprise({ dataTB, concurrencyFactor,
      unionStore: $('unionstore').checked, onPremOSS: $('onprem-oss').checked, highPerf: $('highperf').checked });
  }

  $('huge-warning').hidden = dataTB <= 10240;
  $('product-line').textContent = t(`product.${state.infra}`, state.lang);

  const hint = $('vm-profile-hint');
  if (state.infra === 'vm' && state.vmProfileSel === 'auto') {
    hint.textContent = fmt('vmprofile.picked', { p: r.profileId.charAt(0).toUpperCase() + r.profileId.slice(1) });
    hint.hidden = false;
  } else hint.hidden = true;

  const scheme = CLOUD_SCHEMES.find(x => x.id === state.schemeId);
  $('network-line').textContent =
    state.infra === 'cloud' ? `${t('network.label', state.lang)}: ${scheme.network}` :
    state.infra === 'container' ? '' :
    state.infra === 'physical' ? `${t('network.label', state.lang)}: ${PHYSICAL_PRESETS.find(p => p.id === state.presetId).network}` :
    t('network.10g', state.lang);

  const badge = $('binding-badge');
  if (r.binding) {
    badge.hidden = false;
    badge.className = `badge badge-${r.binding.type}`;
    badge.textContent = fmt(`binding.${r.binding.type}`, { s: r.binding.storageNodes, c: r.binding.computeNodes });
  } else badge.hidden = true;

  const rowsHtml = list => list.map(role => `<tr>
    <td>${t('role.' + role.key, state.lang)}</td><td class="num">${role.count}</td>
    <td>${specText(role)}</td><td class="note">${t(role.noteKey, state.lang)}</td></tr>`).join('');
  $('role-table').querySelector('tbody').innerHTML = rowsHtml(r.roles);
  // Container results list pods; the physical servers they pack into get their own table.
  const pods = !!r.servers;
  $('col-count').textContent = t(pods ? 'col.count.pods' : 'col.count', state.lang);
  $('col-spec').textContent = t(pods ? 'col.spec.pods' : 'col.spec', state.lang);
  $('server-block').hidden = !pods;
  if (pods) $('server-table').querySelector('tbody').innerHTML = rowsHtml(r.servers);

  const s = summarize(r.servers || r.roles);
  const rows = [
    ['summary.nodes', s.nodes],
    ['summary.cpu', fmtNum(s.cpu)],
    ['summary.mem', `${fmtNum(s.memGB)} GB`],
    ['summary.storage', `${fmtNum(s.storageTB)} TB`],
  ];
  if (r.capacityTB != null) rows.push(['summary.capacity', `${fmtNum(r.capacityTB)} TB`]);
  $('summary-table').querySelector('tbody').innerHTML =
    rows.map(([k, v]) => `<tr><th>${t(k, state.lang)}</th><td>${v}</td></tr>`).join('');
}

function updateMirrorlessRow() {
  const scheme = CLOUD_SCHEMES.find(x => x.id === state.schemeId);
  const applicable = state.infra === 'vm' || (state.infra === 'cloud' && scheme && scheme.mirrorlessCapable);
  $('mirrorless-row').hidden = !applicable;
}

function showAdvancedFor(infra) {
  document.querySelectorAll('.adv').forEach(el => {
    el.hidden = !el.dataset.for.split(' ').includes(infra);
  });
  document.querySelectorAll('.lightning-only').forEach(el => {
    el.hidden = infra === 'container';
  });
  document.querySelectorAll('.container-only').forEach(el => {
    el.hidden = infra !== 'container';
  });
  updateMirrorlessRow();
}

$('enable-css').addEventListener('input', () => {
  const on = $('enable-css').checked;
  document.querySelector('#infra-tabs button[data-infra="container"]').hidden = !on;
  if (!on && state.infra === 'container') {
    document.querySelector('#infra-tabs button[data-infra="physical"]').click();
  }
});

$('infra-tabs').addEventListener('click', e => {
  const btn = e.target.closest('button[data-infra]');
  if (!btn) return;
  state.infra = btn.dataset.infra;
  document.querySelectorAll('#infra-tabs button').forEach(b => b.classList.toggle('active', b === btn));
  showAdvancedFor(state.infra);
  compute();
});

$('preset-cards').addEventListener('click', e => {
  const card = e.target.closest('button[data-preset]');
  if (!card) return;
  state.presetId = card.dataset.preset;
  document.querySelectorAll('.preset-card').forEach(c => c.classList.toggle('selected', c === card));
  compute();
});

$('vm-profile').addEventListener('input', () => { state.vmProfileSel = $('vm-profile').value; compute(); });
$('cloud-scheme').addEventListener('input', () => { state.schemeId = $('cloud-scheme').value; updateMirrorlessRow(); compute(); });

$('lang-toggle').addEventListener('click', () => {
  state.lang = state.lang === 'zh' ? 'en' : 'zh';
  try { localStorage.setItem('lang', state.lang); } catch { /* blocked storage */ }
  applyLang();
  compute();
});

['data-size', 'data-unit', 'compression', 'concurrency', 'mirrorless', 'unionstore', 'onprem-oss', 'highperf']
  .forEach(id => $(id).addEventListener('input', compute));

applyLang();
showAdvancedFor(state.infra);
compute();
