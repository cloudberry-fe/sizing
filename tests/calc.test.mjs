import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toTB, evenUp,
  nodeUsableTB, calcPhysical,
  recommendVMProfile, calcVM, calcCloud,
  calcEnterprise, summarize,
} from '../js/calc.js';
import { PHYSICAL_PRESETS, VM_PROFILES, CLOUD_SCHEMES, ENTERPRISE_SEGMENT } from '../js/config.js';

const role = (r, key) => r.roles.find(x => x.key === key);
const server = (r, key) => r.servers.find(x => x.key === key);

test('toTB converts units', () => {
  assert.equal(toTB(512, 'GB'), 0.5);
  assert.equal(toTB(10, 'TB'), 10);
  assert.equal(toTB(2, 'PB'), 2048);
});

test('evenUp: integers round odd up to even', () => {
  assert.equal(evenUp(19), 20);
  assert.equal(evenUp(18), 18);
});

// --- Physical (fin-industry 2023 deck method, disks refreshed to mainstream SATA SSD) ---

test('nodeUsableTB: x0.9 FS, x0.8 free, /(copies+1/3) — unified for all paths', () => {
  assert.ok(Math.abs(nodeUsableTB(26.4) - 8.1463) < 0.001);       // mirrored (default)
  assert.ok(Math.abs(nodeUsableTB(6, false) - 3.24) < 0.001);     // mirrorless: /(1+1/3)
});

test('physical sas_std 160TB cr=2 (24 x 1.92T SATA SSD): storage-bound 8 data nodes', () => {
  const r = calcPhysical({ dataTB: 160, compressionRatio: 2, presetId: 'sas_std' });
  assert.equal(r.binding.storageNodes, 7); // ceil(80 / (42.24*0.72/2.333 = 13.03))
  assert.equal(role(r, 'segment').count, 8);
  assert.equal(role(r, 'coordinator').count, 2);
});

test('physical ssd_perf 160TB cr=2 (24 x 3.84T SATA SSD): compute-bound 6 nodes', () => {
  const r = calcPhysical({ dataTB: 160, compressionRatio: 2, presetId: 'ssd_perf' });
  assert.equal(r.binding.storageNodes, 4); // ceil(80 / (84.48*0.72/2.333 = 26.07))
  assert.equal(r.binding.computeNodes, 5); // ceil(80 / 16)
  assert.equal(r.binding.type, 'compute');
  assert.equal(role(r, 'segment').count, 6); // even-up for mirrors
});

test('physical nvme_modern 160TB cr=2: storage-bound 8 nodes (128 logical cores)', () => {
  const r = calcPhysical({ dataTB: 160, compressionRatio: 2, presetId: 'nvme_modern' });
  assert.equal(r.binding.storageNodes, 7);  // ceil(80 / 13.03)
  assert.equal(r.binding.computeNodes, 5);  // ceil(80 / min(128/8, 1024/32)=16)
  assert.equal(role(r, 'segment').count, 8);
});

test('physical nvme_perf 160TB cr=2: 24 segs/node (192 threads), balanced 4 nodes, 100GbE', () => {
  const r = calcPhysical({ dataTB: 160, compressionRatio: 2, presetId: 'nvme_perf' });
  assert.equal(r.layout.primaries, 24);              // min(192/8, 1536/32=48)
  assert.equal(r.binding.storageNodes, 4);           // ceil(80 / (84.48*0.72/2.333 = 26.07))
  assert.equal(r.binding.computeNodes, 4);           // ceil(80 / 24)
  assert.equal(r.binding.type, 'balanced');
  assert.equal(role(r, 'segment').count, 4);
  assert.ok(role(r, 'segment').bom.some(b => b.labelKey === 'bom.nic' && b.value === '2 × 100GbE'));
});

test('physical tiny data floors at 2 segment nodes', () => {
  const r = calcPhysical({ dataTB: 1, compressionRatio: 2, presetId: 'sas_std' });
  assert.equal(role(r, 'segment').count, 2);
});

test('physical capacityTB inverts the formula', () => {
  const r = calcPhysical({ dataTB: 160, compressionRatio: 2, presetId: 'sas_std' });
  // 8 nodes × nodeUsableTB(42.24) × 2 = 208.54
  assert.ok(Math.abs(r.capacityTB - 208.54) < 0.01);
});

test('physical tie: equal storage/compute nodes -> balanced (50TB cr=1 sas_std)', () => {
  const r = calcPhysical({ dataTB: 50, compressionRatio: 1, presetId: 'sas_std' });
  assert.equal(r.binding.storageNodes, 4); // ceil(50 / 13.03)
  assert.equal(r.binding.computeNodes, 4); // ceil(50 / min(128/8, 512/32)=16)
  assert.equal(r.binding.type, 'balanced');
  assert.equal(role(r, 'segment').count, 4);
});

test('physical roles carry BOM lines incl. RAID', () => {
  const r = calcPhysical({ dataTB: 10, compressionRatio: 2, presetId: 'sas_std' });
  const seg = role(r, 'segment');
  assert.equal(seg.cpuUnitKey, 'unit.cores');
  assert.ok(seg.bom.some(b => b.labelKey === 'bom.raid' && b.valueKey === 'raid.2x12r5'));
  assert.ok(role(r, 'coordinator').bom.some(b => b.labelKey === 'bom.datadisk'));
});

// --- VM (profiles) ---

test('recommendVMProfile picks by business data size', () => {
  assert.equal(recommendVMProfile(3).id, 'lite');
  assert.equal(recommendVMProfile(30).id, 'medium');
  assert.equal(recommendVMProfile(100).id, 'large');
});

test('vm lite 10TB cr=1: storage-bound 18 nodes (unified formula)', () => {
  const r = calcVM({ dataTB: 10, compressionRatio: 1, profileId: 'lite' });
  assert.equal(r.binding.storageNodes, 17); // ceil(10/0.617)
  assert.equal(r.binding.computeNodes, 10);
  assert.equal(r.binding.type, 'storage');
  assert.equal(role(r, 'datanode').count, 18); // evenUp
});

test('vm medium 30TB cr=2: 14 nodes, coordinator fixed 8vCPU/32G', () => {
  const r = calcVM({ dataTB: 30, compressionRatio: 2, profileId: 'medium' });
  assert.equal(role(r, 'datanode').count, 14); // evenUp(ceil(15/1.234))
  const coord = role(r, 'coordinator');
  assert.equal(coord.cpu, 8);
  assert.equal(coord.memGB, 32);
  assert.ok(role(r, 'datanode').bom.some(b => b.labelKey === 'bom.throughput'));
});

// --- Cloud (schemes) ---

test('cloud aws_ebs 20TB cr=2 default: mirrored, storage-bound 6 nodes', () => {
  const r = calcCloud({ dataTB: 20, compressionRatio: 2, schemeId: 'aws_ebs' });
  const dn = role(r, 'datanode');
  assert.equal(dn.instance, 'r5.4xlarge');
  assert.equal(r.binding.storageNodes, 6); // ceil(10/1.851) — mirror copy included
  assert.equal(r.binding.computeNodes, 5); // ceil(10 / min(16/8, 128/32)=2)
  assert.equal(dn.count, 6);
  assert.equal(r.layout.mirrors, 2);
  assert.equal(role(r, 'coordinator').instance, 'r5.xlarge');
  assert.ok(r.roles.some(x => x.key === 'oss'));
});

test('cloud mirrorless opt-in: managed disks drop mirrors; local schemes ignore it', () => {
  const r = calcCloud({ dataTB: 20, compressionRatio: 2, schemeId: 'aws_ebs', mirrorless: true });
  assert.equal(r.binding.storageNodes, 4); // ceil(10 / (6*0.54)=3.24)
  assert.equal(role(r, 'datanode').count, 5); // no evenUp without mirrors
  assert.equal(r.layout.mirrors, 0);
  assert.ok(role(r, 'datanode').bom.some(b => b.labelKey === 'bom.layout' && b.value === '2 primary'));
  const local = calcCloud({ dataTB: 50, compressionRatio: 1, schemeId: 'azure_local', mirrorless: true });
  assert.equal(role(local, 'datanode').count, 86); // unchanged — local disks always mirrored
  assert.equal(local.layout.mirrors, 1);
});

test('vm mirrorless opt-in drops mirror copy and even rule', () => {
  const r = calcVM({ dataTB: 10, compressionRatio: 1, profileId: 'lite', mirrorless: true });
  assert.equal(r.binding.storageNodes, 10); // ceil(10 / (2*0.54)=1.08)
  assert.equal(role(r, 'datanode').count, 10);
  assert.equal(r.layout.mirrors, 0);
});

test('cloud aws_local (i3en) 20TB cr=1: compute-bound 20 nodes (8 vCPU quota)', () => {
  const r = calcCloud({ dataTB: 20, compressionRatio: 1, schemeId: 'aws_local' });
  assert.equal(r.binding.storageNodes, 13); // ceil(20/1.543)
  assert.equal(r.binding.computeNodes, 20); // ceil(20 / min(8/8, 64/32)=1)
  assert.equal(role(r, 'datanode').count, 20);
});

test('cloud azure_local 50TB cr=1: 86 nodes (2025 sheet said 88; unified formula)', () => {
  const r = calcCloud({ dataTB: 50, compressionRatio: 1, schemeId: 'azure_local' });
  assert.equal(r.binding.storageNodes, 85); // ceil(50/0.5925)
  assert.equal(role(r, 'datanode').count, 86);
});

test('every cloud scheme resolves with coordinator+segment', () => {
  for (const s of CLOUD_SCHEMES) {
    const r = calcCloud({ dataTB: 10, compressionRatio: 2, schemeId: s.id });
    assert.ok(role(r, 'datanode').count >= 2, s.id);
    assert.equal(role(r, 'coordinator').count, 2, s.id);
  }
});

// --- Enterprise (unified concurrency model: 8c32G per 1TB segment at <=80) ---

test('enterprise: 1TB per segment, 8c/32G at standard concurrency', () => {
  const r = calcEnterprise({ dataTB: 1000 });
  const seg = role(r, 'segment');
  assert.equal(seg.count, 1000);
  assert.equal(seg.cpu, 8);
  assert.equal(seg.memGB, 32);
  // Cloud hardware spec (2026-12) Specification-4, <=80 concurrent: 4 x 16 vCPU / 64G coordinators
  assert.equal(role(r, 'entcoord').count, 4);
  assert.equal(role(r, 'entcoord').cpu, 16);
  assert.equal(role(r, 'entcoord').memGB, 64);
});

test('enterprise concurrency factor scales segment spec, cache, coordinator instances', () => {
  const r = calcEnterprise({ dataTB: 100, concurrencyFactor: 2 });
  const seg = role(r, 'segment');
  assert.equal(seg.count, 100);      // segment count driven by data, not concurrency
  assert.equal(seg.cpu, 16);
  assert.equal(seg.memGB, 64);
  assert.equal(seg.storageTB, 1);    // cache 0.5 x factor 2
  assert.equal(role(r, 'entcoord').count, 8);
  assert.equal(role(calcEnterprise({ dataTB: 100, concurrencyFactor: 1.5 }), 'entcoord').count, 6);
});

test('enterprise: 500G cache at standard, OSS capacity shown', () => {
  const r = calcEnterprise({ dataTB: 100 });
  assert.equal(role(r, 'segment').storageTB, 0.5);
  const oss = role(r, 'oss');
  assert.ok(oss.bom.some(b => b.labelKey === 'bom.osscap' && b.value === '≈ 100 TB'));
});

test('enterprise floors at 4 segments (production minimum) and carries fixed platform roles', () => {
  const r = calcEnterprise({ dataTB: 1 });
  assert.equal(role(r, 'segment').count, 4);
  // v4.8 spec §2.6: metadata on FoundationDB
  assert.equal(role(r, 'fdbstorage').count, 12);
  assert.equal(role(r, 'fdblog').count, 7);
  assert.equal(role(r, 'fdbstateless').count, 9);
  assert.equal(role(r, 'catalog').count, 2);
  assert.equal(role(r, 'catalog').memGB, 32);
  assert.equal(role(r, 'entcoord').count, 4);
  assert.equal(role(r, 'lbhttps').count, 1);
  assert.equal(role(r, 'lbsql').count, 1);
  assert.equal(role(r, 'regiondb').count, 1);
  assert.equal(r.binding, null);
});

test('enterprise: UnionStore (TpServer) is opt-in — FDB and UnionStore are alternative metadata backends', () => {
  assert.equal(role(calcEnterprise({ dataTB: 100 }), 'safekeeper'), undefined);
  const r = calcEnterprise({ dataTB: 100, unionStore: true });
  assert.equal(role(r, 'tpserver').count, 1);
  assert.equal(role(r, 'safekeeper').count, 3);
  assert.equal(role(r, 'pageserver').count, 1);
  assert.equal(role(r, 'storagebroker').count, 1);
});

test('enterprise physical servers: 100TB std packs into 3 control + 8 compute + 4 platform + 6 OSS', () => {
  const r = calcEnterprise({ dataTB: 100 });
  assert.equal(server(r, 'k8scompute').count, 8);   // 14 x 8c32G segments per 128T/512G node @90%
  assert.equal(server(r, 'k8scontrol').count, 3);   // dedicated control plane
  assert.equal(server(r, 'k8splatform').count, 4);  // FDB triple needs 3 live fault domains -> 4 to survive one loss
  assert.equal(server(r, 'ossnode').count, 6);      // EC 4+2 minimum
});

test('enterprise physical servers scale with data, concurrency, UnionStore; OSS pool optional', () => {
  const big = calcEnterprise({ dataTB: 1000 });
  assert.equal(server(big, 'k8scompute').count, 72);
  assert.equal(server(big, 'ossnode').count, 9);    // 1000 x 1.5 / 0.75 = 2000T raw / 240T (12 x 20T)
  assert.equal(server(calcEnterprise({ dataTB: 100, concurrencyFactor: 1.5 }), 'k8scompute').count, 12); // 9 segs/node
  assert.equal(server(calcEnterprise({ dataTB: 100, unionStore: true }), 'k8splatform').count, 4);
  assert.equal(server(calcEnterprise({ dataTB: 100, onPremOSS: false }), 'ossnode'), undefined);
});

test('enterprise physical: compute and platform share one 2x32C/512G build with >=10TB RAID10 LocalPV', () => {
  const r = calcEnterprise({ dataTB: 100 });
  const c = server(r, 'k8scompute'), p = server(r, 'k8splatform');
  assert.equal(c.storageTB, 11.52);   // 6 x 3.84T NVMe RAID10
  assert.equal(p.cpu, 128);
  assert.equal(p.memGB, 512);
  assert.equal(p.storageTB, 11.52);
  assert.ok(c.bom.some(b => b.labelKey === 'bom.sysdisk' && b.value.startsWith('2 × 1.92TB')));
});

test('enterprise: Gopher cache share = 30% of local disk (vendor gopher_local_capacity_mb guidance)', () => {
  const seg = role(calcEnterprise({ dataTB: 100 }), 'segment');
  assert.ok(seg.bom.some(b => b.labelKey === 'bom.gopher' && b.value === '≈ 154G'));
});

test('enterprise high-performance: 1T NVMe per TB, +8G Plasma L1, bigger compute nodes, 100GbE', () => {
  const r = calcEnterprise({ dataTB: 100, highPerf: true });
  const seg = role(r, 'segment');
  assert.equal(seg.storageTB, 1);
  assert.equal(seg.memGB, 40);
  assert.equal(seg.cpu, 8);
  assert.ok(seg.bom.some(b => b.labelKey === 'bom.plasma' && b.value === '8G'));
  const c = server(r, 'k8scompute');
  assert.equal(c.memGB, 768);
  assert.equal(c.storageTB, 15.36);
  assert.equal(c.count, 8);                          // 13 segs/node (15.36T x 90% / 1T, disk-bound)
  assert.ok(c.bom.some(b => b.labelKey === 'bom.nic' && b.value === '2 × 100GbE'));
  assert.ok(server(r, 'ossnode').bom.some(b => b.labelKey === 'bom.nic' && b.value === '2 × 100GbE'));
  const hi = calcEnterprise({ dataTB: 100, highPerf: true, concurrencyFactor: 1.5 });
  assert.equal(role(hi, 'segment').storageTB, 1.5);
  assert.equal(role(hi, 'segment').memGB, 56);
  assert.equal(server(hi, 'k8scompute').count, 12);  // 9 segs/node
});

// --- Shared ---

test('summarize totals count*spec and skips nulls', () => {
  const s = summarize([
    { key: 'a', count: 2, cpu: 8, memGB: 32, storageTB: 2 },
    { key: 'b', count: 1, cpu: null, memGB: null, storageTB: null },
  ]);
  assert.deepEqual(s, { nodes: 3, cpu: 16, memGB: 64, storageTB: 4 });
});

test('cpuUnitKey: cores on physical, vCPU elsewhere', () => {
  assert.equal(role(calcPhysical({ dataTB: 10, compressionRatio: 2, presetId: 'ssd_perf' }), 'segment').cpuUnitKey, 'unit.cores');
  assert.equal(role(calcVM({ dataTB: 10, compressionRatio: 2, profileId: 'lite' }), 'datanode').cpuUnitKey, 'unit.vcpu');
  assert.equal(role(calcEnterprise({ dataTB: 10 }), 'segment').cpuUnitKey, 'unit.vcpu');
});

test('config sanity: presets/profiles/schemes counts, enterprise density = MPP rule', () => {
  assert.equal(PHYSICAL_PRESETS.length, 4);
  assert.equal(VM_PROFILES.length, 3);
  assert.equal(CLOUD_SCHEMES.length, 6);
  assert.equal(ENTERPRISE_SEGMENT.vcpuPerTB, 8);
  assert.equal(ENTERPRISE_SEGMENT.memGBPerTB, 32);
});

test('concurrency factor scales compute constraint only (default unchanged)', () => {
  const def = calcPhysical({ dataTB: 160, compressionRatio: 2, presetId: 'sas_std' });
  const high = calcPhysical({ dataTB: 160, compressionRatio: 2, presetId: 'sas_std', concurrencyFactor: 2 });
  assert.equal(def.roles.find(x => x.key === 'segment').count, 8);
  assert.equal(def.binding.computeNodes, 5);   // ceil(80 / 16)
  assert.equal(high.binding.computeNodes, 10); // ceil(80 / min(128/16, 512/64)=8)
  assert.equal(high.binding.storageNodes, def.binding.storageNodes); // storage math untouched
  assert.equal(high.roles.find(x => x.key === 'segment').count, 10); // compute now binds
});

test('concurrency factor on vm path (mid=1.5)', () => {
  const r = calcVM({ dataTB: 10, compressionRatio: 1, profileId: 'lite', concurrencyFactor: 1.5 });
  assert.equal(r.binding.computeNodes, 15); // ceil(10 / min(8/12, 32/48))
  assert.equal(r.binding.storageNodes, 17); // unchanged, still storage-bound
});

test('segment layout: 16P+16M per physical host (128 logical cores, 1:4 mem)', () => {
  const r = calcPhysical({ dataTB: 160, compressionRatio: 2, presetId: 'sas_std' });
  assert.equal(r.layout.primaries, 16); // min(128/8, 512/32)
  assert.equal(r.layout.mirrors, 16);
  // 8 nodes × 16 primaries = 128 primaries for 80TB on-disk ≈ 0.6TB each
  const seg = r.roles.find(x => x.key === 'segment');
  const perSeg = seg.bom.find(b => b.labelKey === 'bom.perseg');
  assert.equal(perSeg.value, '≈ 0.6 TB');
  assert.ok(seg.bom.some(b => b.labelKey === 'bom.layout' && b.value === '16 primary + 16 mirror'));
});

test('segment layout scales down with concurrency factor', () => {
  const r = calcPhysical({ dataTB: 160, compressionRatio: 2, presetId: 'sas_std', concurrencyFactor: 2 });
  assert.equal(r.layout.primaries, 8); // min(128/16, 512/64)
});

test('segment layout on vm/cloud matches GP 1-4 per VM guidance', () => {
  assert.equal(calcVM({ dataTB: 10, compressionRatio: 2, profileId: 'lite' }).layout.primaries, 1);
  assert.equal(calcVM({ dataTB: 30, compressionRatio: 2, profileId: 'medium' }).layout.primaries, 2);
  assert.equal(calcVM({ dataTB: 100, compressionRatio: 2, profileId: 'large' }).layout.primaries, 3);
  assert.equal(calcCloud({ dataTB: 20, compressionRatio: 2, schemeId: 'aws_ebs' }).layout.primaries, 2);  // min(16/8, 128/32)
  assert.equal(calcCloud({ dataTB: 20, compressionRatio: 2, schemeId: 'azure_local' }).layout.primaries, 1); // min(8/8, 64/32)
});

test('one quota rule everywhere: concurrency scales cloud layout too', () => {
  const std = calcCloud({ dataTB: 20, compressionRatio: 2, schemeId: 'aws_ebs' });
  const xhigh = calcCloud({ dataTB: 20, compressionRatio: 2, schemeId: 'aws_ebs', concurrencyFactor: 2 });
  assert.equal(std.layout.primaries, 2);   // min(16/8, 128/32)
  assert.equal(xhigh.layout.primaries, 1); // min(16/16, 128/64)
});

test('surplus memory raises per-segment memory, not segment count', () => {
  const cloud = calcCloud({ dataTB: 20, compressionRatio: 2, schemeId: 'aws_ebs' });
  const segmem = role(cloud, 'datanode').bom.find(b => b.labelKey === 'bom.segmem');
  assert.equal(segmem.value, '64G'); // 128G / 2 segments — quota is 32G
  const phys = calcPhysical({ dataTB: 160, compressionRatio: 2, presetId: 'sas_std' });
  assert.equal(role(phys, 'segment').bom.find(b => b.labelKey === 'bom.segmem').value, '32G'); // 512/16 exact
});
