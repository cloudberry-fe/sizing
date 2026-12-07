import { COMPUTE_RULE, PHYSICAL_PRESETS, VM_PROFILES, VM_COORD, CLOUD_SCHEMES, ENTERPRISE_SEGMENT, ENTERPRISE_COORD, ENTERPRISE_FIXED, ENTERPRISE_HIGHPERF, CLOUD_PHYSICAL } from './config.js';

export function toTB(value, unit) {
  if (unit === 'GB') return value / 1024;
  if (unit === 'PB') return value * 1024;
  return value;
}

export function bindingType(storageNodes, computeNodes) {
  if (computeNodes === storageNodes) return 'balanced';
  return computeNodes > storageNodes ? 'compute' : 'storage';
}

export function evenUp(n) {
  return n % 2 ? n + 1 : n;
}

// One quota rule for every path: each primary segment gets 8 OS-visible
// logical cores + 32G (scaled by the concurrency factor). capacity may be
// fractional (a node smaller than one full quota contributes
// proportionally); the displayed layout is an integer >= 1. Mirrors are
// co-hosted 1:1 (spread mirroring).
export function segLayoutFor(cpu, memGB, concurrencyFactor = 1) {
  const capacity = Math.min(cpu / (COMPUTE_RULE.vcpuPerTB * concurrencyFactor),
                            memGB / (COMPUTE_RULE.memGBPerTB * concurrencyFactor));
  const primaries = Math.max(1, Math.floor(capacity));
  return { primaries, mirrors: primaries, capacity };
}

function layoutBom(layout, perSegTB, memGB) {
  const layoutText = layout.mirrors ? `${layout.primaries} primary + ${layout.mirrors} mirror` : `${layout.primaries} primary`;
  const lines = [{ labelKey: 'bom.layout', value: layoutText }];
  if (perSegTB != null) lines.push({ labelKey: 'bom.perseg', value: `≈ ${perSegTB.toFixed(1)} TB` });
  if (memGB != null) lines.push({ labelKey: 'bom.segmem', value: `${Math.floor(memGB / layout.primaries)}G` });
  return lines;
}

// Unified per-node usable capacity, every discount applied exactly once:
// ×0.9 OS/FS overhead, ×0.8 keep 20% free, ÷(copies + 1/3 workspace) where
// copies = 2 with segment mirroring, 1 when redundancy is provided by the
// storage layer (distributed storage / replicated cloud disks).
// Same formula for every Lightning path; physical passes post-RAID arrayTB,
// VM/cloud pass nominal data-disk capacity.
export function nodeUsableTB(nominalTB, mirrored = true) {
  return nominalTB * 0.9 * 0.8 / ((mirrored ? 2 : 1) + 1 / 3);
}

export function calcPhysical({ dataTB, compressionRatio, presetId, concurrencyFactor = 1 }) {
  const p = PHYSICAL_PRESETS.find(x => x.id === presetId);
  const onDiskTB = dataTB / compressionRatio;
  const usable = nodeUsableTB(p.arrayTB);
  const layout = segLayoutFor(p.cores, p.memGB, concurrencyFactor);
  const storageNodes = Math.max(2, Math.ceil(onDiskTB / usable));
  const computeNodes = Math.ceil(onDiskTB / layout.capacity); // 1TB per segment-quota
  const segNodes = evenUp(Math.max(storageNodes, computeNodes));
  const perSegTB = onDiskTB / (segNodes * layout.primaries);
  return {
    product: 'lightning',
    layout,
    roles: [
      { key: 'coordinator', count: 2, cpu: p.cores, memGB: p.memGB,
        storageTB: p.coordStorageTB, cpuUnitKey: 'unit.cores', noteKey: 'note.coord.physical',
        bom: [
          { labelKey: 'bom.cpu', value: p.bom.cpu },
          { labelKey: 'bom.mem', value: p.bom.mem },
          { labelKey: 'bom.sysdisk', value: p.bom.sysDisk },
          { labelKey: 'bom.datadisk', value: p.bom.coordDataDisk },
          { labelKey: 'bom.nic', value: p.network },
        ] },
      { key: 'segment', count: segNodes, cpu: p.cores, memGB: p.memGB,
        storageTB: p.arrayTB, cpuUnitKey: 'unit.cores', noteKey: 'note.segment.physical',
        bom: [
          { labelKey: 'bom.cpu', value: p.bom.cpu },
          { labelKey: 'bom.mem', value: p.bom.mem },
          { labelKey: 'bom.sysdisk', value: p.bom.sysDisk },
          { labelKey: 'bom.datadisk', value: p.bom.dataDisk },
          { labelKey: 'bom.raid', valueKey: p.bom.raidKey },
          { labelKey: 'bom.nic', value: p.network },
          ...layoutBom(layout, perSegTB, p.memGB),
        ] },
    ],
    binding: { type: bindingType(storageNodes, computeNodes), storageNodes, computeNodes },
    capacityTB: segNodes * usable * compressionRatio,
    sourceKey: p.sourceKey,
  };
}

export function recommendVMProfile(dataTB) {
  return VM_PROFILES.find(p => dataTB <= p.maxTB);
}

export function calcVM({ dataTB, compressionRatio, profileId, concurrencyFactor = 1, mirrorless = false }) {
  const mirrored = !mirrorless;
  const p = VM_PROFILES.find(x => x.id === profileId);
  const usable = nodeUsableTB(p.storageTB, mirrored);
  const onDiskTB = dataTB / compressionRatio;
  const layout = { ...segLayoutFor(p.vcpu, p.memGB, concurrencyFactor) };
  if (!mirrored) layout.mirrors = 0;
  const storageNodes = Math.max(2, Math.ceil(onDiskTB / usable));
  const computeNodes = Math.ceil(onDiskTB / layout.capacity); // 1TB per segment-quota
  const rawNodes = Math.max(storageNodes, computeNodes);
  const n = { usable, storageNodes, computeNodes, dataNodes: mirrored ? evenUp(rawNodes) : rawNodes };
  const perSegTB = onDiskTB / (n.dataNodes * layout.primaries);
  return {
    product: 'lightning',
    layout,
    roles: [
      { key: 'coordinator', count: 2, cpu: VM_COORD.vcpu, memGB: VM_COORD.memGB,
        storageTB: VM_COORD.storageTB, cpuUnitKey: 'unit.vcpu', noteKey: 'note.coord.vm' },
      { key: 'datanode', count: n.dataNodes, cpu: p.vcpu, memGB: p.memGB,
        storageTB: p.storageTB, cpuUnitKey: 'unit.vcpu', noteKey: mirrored ? 'note.datanode.vm' : 'note.datanode.nomirror',
        bom: [
          { labelKey: 'bom.datadisk', value: `${p.storageTB}TB SSD` },
          { labelKey: 'bom.throughput', value: p.throughput },
          { labelKey: 'bom.host', valueKey: p.hostKey },
          ...layoutBom(layout, perSegTB, p.memGB),
        ] },
    ],
    binding: { type: bindingType(n.storageNodes, n.computeNodes),
               storageNodes: n.storageNodes, computeNodes: n.computeNodes },
    capacityTB: n.dataNodes * n.usable * compressionRatio,
    profileId: p.id,
  };
}

export function calcCloud({ dataTB, compressionRatio, schemeId, concurrencyFactor = 1, mirrorless = false }) {
  const s = CLOUD_SCHEMES.find(x => x.id === schemeId);
  const seg = s.segment;
  const mirrored = !(mirrorless && s.mirrorlessCapable); // local-disk schemes always keep mirrors
  const usable = nodeUsableTB(seg.storageTB, mirrored);
  const onDiskTB = dataTB / compressionRatio;
  const layout = { ...segLayoutFor(seg.vcpu, seg.memGB, concurrencyFactor) };
  if (!mirrored) layout.mirrors = 0;
  const storageNodes = Math.max(2, Math.ceil(onDiskTB / usable));
  const computeNodes = Math.ceil(onDiskTB / layout.capacity); // 1TB per segment-quota
  const rawNodes = Math.max(storageNodes, computeNodes);
  const n = { usable, storageNodes, computeNodes, dataNodes: mirrored ? evenUp(rawNodes) : rawNodes };
  const perSegTB = onDiskTB / (n.dataNodes * layout.primaries);
  return {
    product: 'lightning',
    layout,
    roles: [
      { key: 'coordinator', count: 2, cpu: s.coordinator.vcpu, memGB: s.coordinator.memGB,
        storageTB: s.coordinator.storageTB, instance: s.coordinator.instance,
        cpuUnitKey: 'unit.vcpu', noteKey: 'note.coord.vm',
        bom: [{ labelKey: 'bom.datadisk', value: s.coordinator.diskDesc }] },
      { key: 'datanode', count: n.dataNodes, cpu: seg.vcpu, memGB: seg.memGB,
        storageTB: seg.storageTB, instance: seg.instance,
        cpuUnitKey: 'unit.vcpu', noteKey: mirrored ? (s.noteKey || 'note.datanode.vm') : 'note.datanode.nomirror',
        bom: [{ labelKey: 'bom.datadisk', value: seg.diskDesc }, ...layoutBom(layout, perSegTB, seg.memGB)] },
      { key: 'oss', count: 1, cpu: null, memGB: null, storageTB: null,
        instance: s.oss, noteKey: 'note.oss' },
    ],
    binding: { type: bindingType(n.storageNodes, n.computeNodes),
               storageNodes: n.storageNodes, computeNodes: n.computeNodes },
    capacityTB: n.dataNodes * n.usable * compressionRatio,
    sourceKey: s.sourceKey,
  };
}

function physBom(b) {
  return [
    { labelKey: 'bom.cpu', value: b.cpu },
    { labelKey: 'bom.mem', value: b.mem },
    { labelKey: 'bom.sysdisk', value: b.sysDisk },
    { labelKey: 'bom.datadisk', value: b.dataDisk },
    { labelKey: 'bom.nic', value: b.nic },
  ];
}

// Pack pods into the three physical pools described in CLOUD_PHYSICAL.
function enterpriseServers(roles, segment, dataTB, onPremOSS, highPerf) {
  const P = CLOUD_PHYSICAL, f = P.allocatable;
  const p = P.platform;
  const c = highPerf
    ? { ...P.compute, ...P.computeHighPerf, bom: { ...P.compute.bom, ...P.computeHighPerf.bom } }
    : P.compute;
  const o = highPerf ? { ...P.oss, bom: { ...P.oss.bom, nic: P.highPerfNic } } : P.oss;
  const segsPerNode = Math.min(
    Math.floor(c.cores * f / segment.cpu),
    Math.floor(c.memGB * f / segment.memGB),
    Math.floor(c.localTB * f / segment.storageTB));
  const computeNodes = Math.max(c.minNodes, Math.ceil(segment.count / segsPerNode));

  const plat = summarize(roles.filter(r => r !== segment));
  const platformNodes = Math.max(p.minNodes,
    Math.ceil(plat.cpu / (p.cores * f)),
    Math.ceil(plat.memGB / (p.memGB * f)),
    Math.ceil(plat.storageTB / (p.localTB * f)));

  const k = P.controlPlane;
  const servers = [
    { key: 'k8scontrol', count: k.count, cpu: k.cores, memGB: k.memGB, storageTB: k.localTB,
      cpuUnitKey: 'unit.cores', noteKey: 'note.k8scontrol', bom: physBom(k.bom) },
    { key: 'k8scompute', count: computeNodes, cpu: c.cores, memGB: c.memGB, storageTB: c.localTB,
      cpuUnitKey: 'unit.cores', noteKey: 'note.k8scompute', bom: physBom(c.bom) },
    { key: 'k8splatform', count: platformNodes, cpu: p.cores, memGB: p.memGB, storageTB: p.localTB,
      cpuUnitKey: 'unit.cores', noteKey: 'note.k8splatform', bom: physBom(p.bom) },
  ];
  if (onPremOSS) {
    const rawTB = dataTB * (o.ecData + o.ecParity) / o.ecData / o.fill;
    const nodeTB = o.disks * o.diskTB;
    servers.push({ key: 'ossnode', count: Math.max(o.minNodes, Math.ceil(rawTB / nodeTB)),
      cpu: o.cores, memGB: o.memGB, storageTB: nodeTB, cpuUnitKey: 'unit.cores', noteKey: 'note.ossnode',
      bom: physBom(o.bom) });
  }
  return servers;
}

const sizeText = tb => tb >= 1 ? `${+tb.toFixed(2)}T` : `${Math.round(tb * 1024)}G`;

export function calcEnterprise({ dataTB, concurrencyFactor = 1, unionStore = false, onPremOSS = true, highPerf = false }) {
  // Production floor per the Cloud hardware spec (2026-12): 4+ segment pods.
  const segments = Math.max(ENTERPRISE_SEGMENT.minSegments, Math.ceil(dataTB / ENTERPRISE_SEGMENT.tbPerSegment));
  const coordCount = Math.ceil(ENTERPRISE_COORD.baseCount * concurrencyFactor);
  // Local disk = cache + spill; spill grows with concurrent queries, so the
  // cache scales with the concurrency factor (vendor spec range 500G-1T).
  const cacheRatio = highPerf ? ENTERPRISE_HIGHPERF.cacheRatio : ENTERPRISE_SEGMENT.cacheRatio;
  const cacheTB = ENTERPRISE_SEGMENT.tbPerSegment * cacheRatio * concurrencyFactor;
  const plasmaGB = highPerf ? ENTERPRISE_HIGHPERF.plasmaGB : 0;
  const fixed = ENTERPRISE_FIXED
    .filter(r => unionStore || !r.unionStore)
    .map(r => r.key === 'oss' ? { ...r, bom: [{ labelKey: 'bom.osscap', value: `≈ ${Math.ceil(dataTB)} TB` }] } : r);
  const segment = { key: 'segment', count: segments,
    cpu: ENTERPRISE_SEGMENT.vcpuPerTB * concurrencyFactor,
    memGB: ENTERPRISE_SEGMENT.memGBPerTB * concurrencyFactor + plasmaGB,
    storageTB: cacheTB, cpuUnitKey: 'unit.vcpu',
    noteKey: 'note.segment.enterprise',
    bom: [
      { labelKey: 'bom.perseg', value: `${ENTERPRISE_SEGMENT.tbPerSegment} TB` },
      { labelKey: 'bom.cache', value: sizeText(cacheTB) },
      { labelKey: 'bom.gopher', value: `≈ ${sizeText(cacheTB * ENTERPRISE_SEGMENT.gopherRatio)}` },
      ...(plasmaGB ? [{ labelKey: 'bom.plasma', value: `${plasmaGB}G` }] : []),
    ] };
  const roles = [
    ...fixed,
    { key: 'entcoord', count: coordCount, cpu: ENTERPRISE_COORD.vcpu, memGB: ENTERPRISE_COORD.memGB,
      storageTB: ENTERPRISE_COORD.storageTB, cpuUnitKey: 'unit.vcpu', noteKey: 'note.entcoord' },
    segment,
  ];
  return {
    product: 'enterprise',
    roles,
    servers: enterpriseServers(roles, segment, dataTB, onPremOSS, highPerf),
    binding: null,
    capacityTB: null,
  };
}

export function summarize(roles) {
  const s = { nodes: 0, cpu: 0, memGB: 0, storageTB: 0 };
  for (const r of roles) {
    s.nodes += r.count;
    if (r.cpu != null) s.cpu += r.count * r.cpu;
    if (r.memGB != null) s.memGB += r.count * r.memGB;
    if (r.storageTB != null) s.storageTB += r.count * r.storageTB;
  }
  return s;
}
