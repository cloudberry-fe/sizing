// All tunable sizing data. Formula-structural constants live in calc.js.
export const COMPUTE_RULE = { vcpuPerTB: 8, memGBPerTB: 32 };

// Lightning-path concurrency levels. Baseline: one 8c/32G segment per TB
// on-disk supports up to ~80 concurrent queries (statement_mem math:
// 32G x 0.9 / 80 = 368MB per query). Higher tiers scale per-segment
// resources linearly per the statement_mem formula. Storage math unaffected.
export const CONCURRENCY_LEVELS = [
  { id: 'std',   max: 80,  factor: 1 },   // default — leaves results unchanged
  { id: 'high',  max: 120, factor: 1.5 },
  { id: 'xhigh', max: 160, factor: 2 },
];

// Physical presets. cores = OS-visible logical cores (x86 with HT; on ARM,
// physical cores are the logical count). arrayTB = usable RAID array
// capacity per data node.
// sas_std / ssd_perf: method from the fin-industry 2023 deck (24 disks, 2×RAID5 of 12 → 22
// usable), disks refreshed to mainstream SATA SSD sizes (10K SAS / 960G SSD no longer mainstream).
// nvme_modern: 2025 mainstream practice (12 × 3.84T NVMe, RAID5 → 11 usable).
// nvme_perf: high-performance, compute-dense (tool-defined build): 2×48C, 1.5T DDR5
// (64G per segment at 24 segs/node), 24 × 3.84T NVMe in 2×RAID5 of 12, 100GbE.
export const PHYSICAL_PRESETS = [
  {
    id: 'sas_std', cores: 128, memGB: 512, arrayTB: 42.24, coordStorageTB: 1.9,
    network: '2 × 25GbE',
    bom: {
      cpu: '2 × 32C x86 (HT, 128 threads)', mem: '512 GB',
      sysDisk: '2 × 960GB SSD, RAID1',
      dataDisk: '24 × 1.92TB SATA SSD', raidKey: 'raid.2x12r5',
      coordDataDisk: '2 × 1.92TB SSD, RAID1',
    },
    sourceKey: 'source.fin2023',
  },
  {
    id: 'ssd_perf', cores: 128, memGB: 1024, arrayTB: 84.48, coordStorageTB: 1.9,
    network: '2 × 25GbE',
    bom: {
      cpu: '2 × 32C x86 (HT, 128 threads)', mem: '1024 GB',
      sysDisk: '2 × 960GB SSD, RAID1',
      dataDisk: '24 × 3.84TB SATA SSD', raidKey: 'raid.2x12r5',
      coordDataDisk: '2 × 1.92TB SSD, RAID1',
    },
    sourceKey: 'source.fin2023',
  },
  {
    id: 'nvme_modern', cores: 128, memGB: 1024, arrayTB: 42.24, coordStorageTB: 1.9,
    network: '2 × 25GbE',
    bom: {
      cpu: '2 × 32C x86 (Xeon SPR / EPYC 9004; HT, 128 threads)', mem: '1024 GB DDR5',
      sysDisk: '2 × 960GB NVMe, RAID1',
      dataDisk: '12 × 3.84TB NVMe U.2', raidKey: 'raid.1x12r5',
      coordDataDisk: '2 × 1.92TB NVMe, RAID1',
    },
    sourceKey: 'source.mainstream',
  },
  {
    id: 'nvme_perf', cores: 192, memGB: 1536, arrayTB: 84.48, coordStorageTB: 1.9,
    network: '2 × 100GbE',
    bom: {
      cpu: '2 × 48C x86 (Xeon 6 / EPYC 9005; HT, 192 threads)', mem: '1536 GB DDR5',
      sysDisk: '2 × 960GB NVMe, RAID1',
      dataDisk: '24 × 3.84TB NVMe U.2', raidKey: 'raid.2x12r5nvme',
      coordDataDisk: '2 × 1.92TB NVMe, RAID1',
    },
    sourceKey: 'source.mainstream',
  },
];

// VM profiles (virtualized sizing practice, modernized). maxTB = business data threshold.
// 1:4 vCPU:memory, exactly N x (8c/32G per segment). Memory-optimized (1:8)
// variants are a valid upgrade for extra cache/concurrency headroom but do
// not change node counts under the compute rule.
export const VM_PROFILES = [
  { id: 'lite',   maxTB: 5,        vcpu: 8,  memGB: 32, storageTB: 2, throughput: '≥ 500 MB/s',  hostKey: 'vmhost.lite' },
  { id: 'medium', maxTB: 50,       vcpu: 16, memGB: 64, storageTB: 4, throughput: '≥ 1000 MB/s', hostKey: 'vmhost.medium' },
  { id: 'large',  maxTB: Infinity, vcpu: 24, memGB: 96, storageTB: 8, throughput: '≥ 1500 MB/s', hostKey: 'vmhost.large' },
];
export const VM_COORD = { vcpu: 8, memGB: 32, storageTB: 0.5 };

// Cloud schemes: per provider one managed-disk scheme (cloud deployment
// best practice; mirrorlessCapable — managed disks are replicated and
// snapshot-capable, so mirrorless CAN be opted into, pending commercial
// adaptation) and one local-NVMe scheme (production practice; local disks
// die with the host, so mirrors are always kept).
export const CLOUD_SCHEMES = [
  {
    id: 'aws_ebs', mirrorlessCapable: true, provider: 'AWS', kindKey: 'scheme.managed', sourceKey: 'source.cloudbp',
    network: '10–25 Gbps (ENA)', oss: 'Amazon S3',
    coordinator: { instance: 'r5.xlarge', vcpu: 4, memGB: 32, storageTB: 0.5, diskDesc: '1 × 500GB EBS GP3' },
    segment:     { instance: 'r5.4xlarge', vcpu: 16, memGB: 128, storageTB: 6, diskDesc: '3 × 2TB EBS ST1/GP3' },
  },
  {
    id: 'aws_local', provider: 'AWS', kindKey: 'scheme.local', sourceKey: 'source.hashdata',
    network: '25 Gbps', oss: 'Amazon S3',
    coordinator: { instance: 'i3.2xlarge', vcpu: 8, memGB: 61, storageTB: 1.9, diskDesc: '1 × 1.9TB NVMe' },
    segment:     { instance: 'i3en.2xlarge', vcpu: 8, memGB: 64, storageTB: 5, diskDesc: '2 × 2.5TB NVMe local' },
  },
  {
    id: 'azure_premium', mirrorlessCapable: true, provider: 'Azure', kindKey: 'scheme.managed', sourceKey: 'source.cloudbp',
    network: 'Accelerated Networking, UDP interconnect', oss: 'Azure Blob',
    coordinator: { instance: 'Standard_E8s_v5', vcpu: 8, memGB: 64, storageTB: 1, diskDesc: '1 × P30 1TB Premium SSD' },
    segment:     { instance: 'Standard_E16s_v5', vcpu: 16, memGB: 128, storageTB: 6, diskDesc: '3 × P40 2TB Premium SSD' },
    noteKey: 'note.azure.extra',
  },
  {
    id: 'azure_local', provider: 'Azure', kindKey: 'scheme.local', sourceKey: 'source.hashdata',
    network: '12.5–32 Gbps', oss: 'Azure Blob',
    coordinator: { instance: 'Standard_E8s_v5', vcpu: 8, memGB: 64, storageTB: 1, diskDesc: '1 × P30 1TB Premium SSD' },
    segment:     { instance: 'Standard_L8s_v3', vcpu: 8, memGB: 64, storageTB: 1.92, diskDesc: '1 × 1.92TB NVMe local' },
  },
  {
    id: 'gcp_pd', mirrorlessCapable: true, provider: 'GCP', kindKey: 'scheme.managed', sourceKey: 'source.cloudbp',
    network: '10–25 Gbps', oss: 'Google Cloud Storage',
    coordinator: { instance: 'n2-highmem-8', vcpu: 8, memGB: 64, storageTB: 0.5, diskDesc: '1 × 500GB pd-ssd' },
    segment:     { instance: 'n2-highmem-8', vcpu: 8, memGB: 64, storageTB: 4, diskDesc: '1 × 4TB pd-ssd' },
    noteKey: 'note.gcp.extra',
  },
  {
    id: 'gcp_local', provider: 'GCP', kindKey: 'scheme.local', sourceKey: 'source.hashdata',
    network: '20 Gbps', oss: 'Google Cloud Storage',
    coordinator: { instance: 'c3d-standard-8-lssd', vcpu: 8, memGB: 32, storageTB: 2, diskDesc: 'Local SSD' },
    segment:     { instance: 'c3d-standard-8-lssd', vcpu: 8, memGB: 32, storageTB: 2, diskDesc: '2TB Local SSD' },
  },
];

// Enterprise segments follow the same concurrency principle as MPP paths:
// one segment per TB, 8 vCPU + 32G per segment at <=80 concurrent, scaled
// by the shared concurrency factor. (v4.8 spec quotes 8C/16G per ~500GB;
// the tool keeps the unified 8c32G/TB rule.)
// gopherRatio: vendor guidance sets gopher_local_capacity_mb ≈ 30% of local
// disk; the rest is spill/temp space.
export const ENTERPRISE_SEGMENT = { vcpuPerTB: 8, memGBPerTB: 32, tbPerSegment: 1, minSegments: 4, cacheRatio: 0.5, gopherRatio: 0.3 };
// High-performance option (tool defaults, no vendor figure): local NVMe
// doubled to 1T per TB managed (hot-set coverage), plus an 8G Plasma L1
// Gopher read cache per segment (gopher_plasma_size_mb, lives in /dev/shm).
export const ENTERPRISE_HIGHPERF = { cacheRatio: 1, plasmaGB: 8 };
// Coordinators per the Cloud hardware spec (2026-12) Warehouse sizing table,
// Specification-4 (<=80 concurrent SQL = the tool's standard tier): 4 x 16 vCPU
// / 64G, multi-master active/active behind the LB; ceil(4 x factor) above that.
export const ENTERPRISE_COORD = { vcpu: 16, memGB: 64, storageTB: 0.5, baseCount: 4 };

// Fixed components per HashData Enterprise v4.8 / SynxDB Cloud v0.9 spec §2.6
// (production minimum) plus the external dependencies from the Cloud docs
// "System Deployment Architecture" (L4 LBs, Region DB). PVC ranges take the
// upper bound. FDB and UnionStore are alternative per-account metadata
// backends; UnionStore (TpServer group) is opt-in.
export const ENTERPRISE_FIXED = [
  { key: 'fdbstorage',    count: 12, cpu: 2,  memGB: 8,  storageTB: 300 / 1024, cpuUnitKey: 'unit.vcpu', noteKey: 'note.fdbstorage' },
  { key: 'fdblog',        count: 7,  cpu: 2,  memGB: 8,  storageTB: 300 / 1024, cpuUnitKey: 'unit.vcpu', noteKey: 'note.fdblog' },
  { key: 'fdbstateless',  count: 9,  cpu: 1,  memGB: 4,  storageTB: null, cpuUnitKey: 'unit.vcpu', noteKey: 'note.fdbstateless' },
  { key: 'fdboperator',   count: 1,  cpu: 1,  memGB: 2,  storageTB: null, cpuUnitKey: 'unit.vcpu', noteKey: 'note.fdboperator' },
  { key: 'catalog',       count: 2,  cpu: 8,  memGB: 32, storageTB: null, cpuUnitKey: 'unit.vcpu', noteKey: 'note.catalog' },
  { key: 'tpserver',      count: 1,  cpu: 8,  memGB: 16, storageTB: 0.5,  cpuUnitKey: 'unit.vcpu', noteKey: 'note.tpserver', unionStore: true },
  { key: 'safekeeper',    count: 3,  cpu: 8,  memGB: 16, storageTB: 0.5,  cpuUnitKey: 'unit.vcpu', noteKey: 'note.safekeeper', unionStore: true },
  { key: 'pageserver',    count: 1,  cpu: 8,  memGB: 16, storageTB: 1,    cpuUnitKey: 'unit.vcpu', noteKey: 'note.pageserver', unionStore: true },
  { key: 'storagebroker', count: 1,  cpu: 1,  memGB: 2,  storageTB: null, cpuUnitKey: 'unit.vcpu', noteKey: 'note.storagebroker', unionStore: true },
  { key: 'dbaas',         count: 1,  cpu: 2,  memGB: 8,  storageTB: 300 / 1024, cpuUnitKey: 'unit.vcpu', noteKey: 'note.dbaas' },
  { key: 'cloudbeaver',   count: 1,  cpu: 1,  memGB: 2,  storageTB: null, cpuUnitKey: 'unit.vcpu', noteKey: 'note.cloudbeaver' },
  { key: 'monitoring',    count: 4,  cpu: 1,  memGB: 2,  storageTB: null, cpuUnitKey: 'unit.vcpu', noteKey: 'note.monitoring' },
  { key: 'regiondb',      count: 1,  cpu: null, memGB: null, storageTB: null, noteKey: 'note.regiondb' },
  { key: 'lbhttps',       count: 1,  cpu: null, memGB: null, storageTB: null, noteKey: 'note.lbhttps' },
  { key: 'lbsql',         count: 1,  cpu: null, memGB: null, storageTB: null, noteKey: 'note.lbsql' },
  { key: 'oss',           count: 1,  cpu: null, memGB: null, storageTB: null, noteKey: 'note.oss' },
];

// Physical servers for the compute-storage-separation form factor. The vendor
// docs stop at pod level (only hint: TPC-DS ran 36 segment pods on 5 x 48C/96G
// workers), so pods are bin-packed into three pools. Tool assumptions:
// - allocatable = 90% of each K8s worker's CPU, memory and local disk
//   (kubelet/system + node-exporter; filesystem overhead and TB-vs-TiB PVCs);
// - control plane: 3 dedicated small nodes (API server / etcd), kept apart
//   from workers per the Cloud hardware spec (2026-12);
// - compute pool: segment pods, local NVMe backs the cache PVCs; packed full
//   with no spare node — a warehouse that loses segments shrinks and keeps
//   running, so node loss costs capacity, not availability;
// - platform pool: every other pod, NVMe backs their PVCs; >=4 nodes because
//   FDB triple redundancy needs 3 live fault domains to make progress, i.e.
//   4 to survive one node failure (FoundationDB configuration docs);
// - compute and platform share one mainstream 2x32C/512G build (one SKU);
//   bare-metal LocalPV per the Cloud hardware spec (2026-12): >=10TB per node,
//   RAID10, XFS; containerd/kubelet on a dedicated >=1TB partition (system RAID1);
// - OSS pool (on-prem Ceph/MinIO): EC 4+2, 75% fill, >=6 nodes for EC 4+2
//   (the 6-node minimum already holds ~720TB of data).
export const CLOUD_PHYSICAL = {
  allocatable: 0.9,
  controlPlane: { count: 3, cores: 32, memGB: 64, localTB: 0.96,
    bom: { cpu: '1 × 16C x86 (HT, 32 threads)', mem: '64 GB',
           sysDisk: '2 × 960GB SSD, RAID1', dataDisk: '1 × 960GB NVMe (etcd)', nic: '2 × 25GbE' } },
  compute: { cores: 128, memGB: 512, localTB: 6 * 3.84 / 2, minNodes: 2,
    bom: { cpu: '2 × 32C x86 (HT, 128 threads)', mem: '512 GB',
           sysDisk: '2 × 1.92TB SSD, RAID1 (OS + containerd/kubelet)',
           dataDisk: '6 × 3.84TB NVMe, RAID10 (LocalPV, XFS)', nic: '2 × 25GbE' } },
  platform: { cores: 128, memGB: 512, localTB: 6 * 3.84 / 2, minNodes: 4,
    bom: { cpu: '2 × 32C x86 (HT, 128 threads)', mem: '512 GB',
           sysDisk: '2 × 1.92TB SSD, RAID1 (OS + containerd/kubelet)',
           dataDisk: '6 × 3.84TB NVMe, RAID10 (LocalPV, XFS)', nic: '2 × 25GbE' } },
  // High-performance option swaps in these compute-node fields; OSS gets 100GbE.
  computeHighPerf: { memGB: 768, localTB: 4 * 7.68 / 2,
    bom: { mem: '768 GB', dataDisk: '4 × 7.68TB NVMe, RAID10 (LocalPV, XFS)', nic: '2 × 100GbE' } },
  highPerfNic: '2 × 100GbE',
  oss: { disks: 12, diskTB: 20, ecData: 4, ecParity: 2, fill: 0.75, minNodes: 6, cores: 64, memGB: 256,
    bom: { cpu: '2 × 16C x86 (HT, 64 threads)', mem: '256 GB', sysDisk: '2 × 960GB SSD, RAID1',
           dataDisk: '12 × 20TB 7.2K HDD (+ 2 × 1.92TB NVMe metadata)', nic: '2 × 25GbE' } },
};
