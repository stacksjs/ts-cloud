import { describe, expect, test } from 'bun:test'
import {
  buildZigSearchEnv,
  buildZigSearchKernelTuningScript,
  buildZigSearchProvisionScript,
  generateZigSearchIamPolicy,
  planZigSearchCluster,
  resolveZigSearchBackupTarget,
  ZIG_SEARCH_CLOUD_CATALOG,
  ZIG_SEARCH_DEFAULT_DATA_DIR,
} from './zigsearch-provision'

const key = 'zigsearch_test_administrator_key_0123456789abcdef'

describe('managedServices.zigSearch provisioning', () => {
  test('returns empty script when disabled or omitted', () => {
    expect(buildZigSearchProvisionScript(undefined)).toEqual([])
    expect(buildZigSearchProvisionScript(false)).toEqual([])
    expect(resolveZigSearchBackupTarget(undefined)).toBeNull()
  })

  test('validates key strength, version, bindAddress, port, dataDir, limits, tlsDomain, CIDR, device, and backup bucket', () => {
    expect(() => buildZigSearchProvisionScript({ apiKey: 'short' })).toThrow(/32-256/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, version: 'latest' })).toThrow(/semver/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, bindAddress: 'not-an-ip' })).toThrow(/IP address/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, port: 80 })).toThrow(/1024/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, dataDir: '/etc/bad' })).toThrow(/absolute data path/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, memoryMax: 'huge' })).toThrow(/systemd size/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, tlsDomain: 'bad host!' })).toThrow(/hostname/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, privateCidr: '10.0.0.0;rm -rf /' })).toThrow(/CIDR/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, nvmeDevice: '/etc/passwd' })).toThrow(/block device/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, backup: { bucket: 'BAD_BUCKET!' } })).toThrow(/bucket/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, replicaOf: 'javascript:alert(1)' })).toThrow(/http\(s\) origin/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, raft: { nodeId: 0, peers: [{ id: 1, url: 'http://10.42.0.10:8108' }] } })).toThrow(/nodeId/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, raft: { nodeId: 1, peers: [] } })).toThrow(/non-empty peer list/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, raft: { nodeId: 1, peers: [{ id: 1, url: 'http://10.42.0.10:8108' }, { id: 1, url: 'http://10.42.0.11:8108' }] } })).toThrow(/duplicate id/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, raft: { nodeId: 1, peers: [{ id: 1, url: 'ftp://bad' }] } })).toThrow(/http\(s\) origin/)
  })

  test('generates hardened systemd unit, kernel/NVMe tuning, tuned proxy, firewall, and idle-IO backup', () => {
    const script = buildZigSearchProvisionScript({
      version: '1.0.0',
      apiKey: key,
      bindAddress: '10.0.0.10',
      port: 8108,
      dataDir: '/mnt/data/zig-search',
      threads: 4,
      cacheMb: 256,
      memoryHigh: '3.5G',
      memoryMax: '4G',
      tlsDomain: 'c-prod1.clusters.searchhq.org',
      tuneKernel: true,
      nvmeDevice: '/dev/nvme1n1',
      privateCidr: '10.42.0.0/16',
      firewall: { privateCidr: '10.42.0.0/16', sshCidr: 'none' },
      backup: { bucket: 'searchhq-prod-snaps', prefix: 'eu-prod', region: 'eu-central-1', schedule: 'hourly', retentionDays: 14 },
    }, { bindPrivate: true, volumeMounts: ['/mnt/data'] }).join('\n')

    expect(script).toContain('github.com/zig-utils/zig-search@1.0.0')
    expect(script).toContain('caddyserver.com')
    expect(script).toContain('aws.amazon.com/cli')
    expect(script).toContain('export PATH="/opt/pantry/pantry/.bin:$PATH"')
    expect(script).toContain('ZIG_SEARCH_ADMIN_KEY=')
    expect(script).toContain('EnvironmentFile=/etc/ts-cloud/zig-search.env')
    expect(script).toContain('mountpoint -q \'/mnt/data\'')
    expect(script).toContain('--host 10.0.0.10 --port 8108 --cache-mb 256 --timeout-ms 1000 --threads 4')
    // Systemd latency & safety hardening
    expect(script).toContain('MemoryHigh=3.5G')
    expect(script).toContain('MemoryMax=4G')
    expect(script).toContain('MemorySwapMax=0')
    expect(script).toContain('OOMScoreAdjust=-500')
    expect(script).toContain('LimitNOFILE=262144')
    expect(script).toContain('TimeoutStopSec=45')
    expect(script).toContain('RequiresMountsFor=/mnt/data')
    expect(script).toContain('Nice=-5')
    // Kernel, THP & NVMe tuning
    expect(script).toContain('vm.max_map_count = 262144')
    expect(script).toContain('vm.swappiness = 1')
    expect(script).toContain('net.ipv4.tcp_congestion_control = bbr')
    expect(script).toContain('transparent_hugepage/enabled')
    expect(script).toContain('mkfs.xfs -f -m crc=1,finobt=1')
    expect(script).toContain('blockdev --setra 128')
    // Tuned Caddy proxy + private isolation
    expect(script).toContain('encode zstd gzip')
    expect(script).toContain('keepalive 128s')
    expect(script).toContain('not remote_ip 127.0.0.1/8 ::1/128 10.42.0.0/16')
    expect(script).toContain('respond @internal_only 403')
    // Default-deny firewall with HTTP/3 QUIC and no public SSH
    expect(script).toContain('ufw allow 443/udp')
    expect(script).toContain('ufw allow from \'10.42.0.0/16\' to any port 8108')
    expect(script).not.toContain('port 22')
    // Zero-copy hard-link snapshots at idle IO
    expect(script).toContain('/v1/snapshots')
    expect(script).toContain('IOSchedulingClass=idle')
    expect(script).toContain('Nice=19')
    expect(script).toContain('last-backup.json')
  })

  test('supports native rpx reverse proxy and read-replica segment sync units', () => {
    const script = buildZigSearchProvisionScript({
      version: '1.0.0',
      apiKey: key,
      tlsDomain: 'edge.clusters.searchhq.org',
      proxyEngine: 'rpx',
      replicaOf: 'http://10.42.0.10:8108',
      replicaSyncIntervalSeconds: 5,
    }).join('\n')

    expect(script).toContain('/etc/rpx/sites.d/zig-search-edge.clusters.searchhq.org.json')
    expect(script).toContain('"http3": true')
    expect(script).toContain('/v1/raft/*')
    expect(script).toContain('ts-cloud-zig-search-replica-sync.timer')
    expect(script).toContain('OnUnitActiveSec=5s')
    expect(script).toContain('/v1/replica/sync')
  })

  test('emits Raft consensus flags and isolates /v1/raft/* to private VPC', () => {
    const script = buildZigSearchProvisionScript({
      version: '1.0.0',
      apiKey: key,
      bindAddress: '0.0.0.0',
      tlsDomain: 'raft.clusters.searchhq.org',
      privateCidr: '10.42.0.0/16',
      raft: {
        nodeId: 2,
        peers: [
          { id: 1, url: 'http://10.42.0.10:8108' },
          { id: 2, url: 'http://10.42.0.11:8108' },
          { id: 3, url: 'http://10.42.0.12:8108' },
        ],
      },
    }).join('\n')

    expect(script).toContain('--raft-node-id 2 --raft-peers 1=http://10.42.0.10:8108,2=http://10.42.0.11:8108,3=http://10.42.0.12:8108')
    expect(script).toContain('path /metrics /v1/raft/* /v1/collections/*/manifest /v1/collections/*/files/*')
  })

  test('builds env vars, kernel tuning script, and backup target cleanly', () => {
    expect(buildZigSearchEnv({ apiKey: key, port: 8108 })).toEqual({
      ZIG_SEARCH_MODE: 'server',
      ZIG_SEARCH_HOST: '127.0.0.1',
      ZIG_SEARCH_PORT: '8108',
      ZIG_SEARCH_PROTOCOL: 'http',
      ZIG_SEARCH_API_KEY: key,
    })
    expect(resolveZigSearchBackupTarget({ apiKey: key })).toEqual({
      origin: 'http://127.0.0.1:8108',
      dataDir: ZIG_SEARCH_DEFAULT_DATA_DIR,
    })
    const tuning = buildZigSearchKernelTuningScript({ dataDir: '/mnt/zig-search-data', nvmeDevice: '/dev/nvme1n1' }).join('\n')
    expect(tuning).toContain('noatime,nodiratime')
    expect(tuning).toContain('echo none >')
  })
})

describe('multi-cloud BYOC zig-search cluster lifecycle plans', () => {
  test('plans AWS Graviton ARM64 multi-AZ cluster with gp3 IOPS, replica script, and least-privilege IAM', () => {
    const aws = planZigSearchCluster('create', {
      clusterId: 'mapshq-us',
      provider: 'aws',
      region: 'us-east-1',
      size: 'm-4vcpu-8gb',
      replicas: 2,
      apiKey: key,
    })
    expect(aws.provider).toBe('aws')
    expect(aws.arch).toBe('arm64')
    expect(aws.serverType).toBe('m7g.large')
    expect(aws.storage.volumeType).toBe('gp3')
    expect(aws.storage.iops).toBe(4000)
    expect(aws.storage.throughputMbps).toBe(350)
    expect(aws.storage.readAheadKb).toBe(64)
    expect(aws.topology.map(n => n.az)).toEqual(['us-east-1a', 'us-east-1b', 'us-east-1c'])
    expect(aws.estimatedCloudMonthlyUsd).toBe(72 * 3)
    expect(aws.optimizations.sshStrategy).toBe('aws-ssm')
    expect(aws.replicaProvisionScript.join('\n')).toContain('ts-cloud-zig-search-replica-sync.timer')
    expect(aws.dnsRecords.map(r => r.name)).toEqual([
      'mapshq-us.clusters.searchhq.org',
      'read.mapshq-us.clusters.searchhq.org',
    ])
    expect(aws.iamPolicy.provider).toBe('aws')
    expect(JSON.stringify(aws.iamPolicy.document)).toContain('ssm:SendCommand')
  })

  test('plans Hetzner, GCP, and DigitalOcean lifecycle actions cleanly', () => {
    const create = planZigSearchCluster('create', {
      clusterId: 'eu-prod-01',
      region: 'fsn1',
      size: 'm-4vcpu-8gb',
      replicas: 2,
      apiKey: key,
    })
    expect(create.provider).toBe('hetzner')
    expect(create.hostname).toBe('eu-prod-01.clusters.searchhq.org')
    expect(create.serverType).toBe('cpx31')
    expect(create.threads).toBe(4)
    expect(create.replicas).toBe(2)
    expect(create.provisionScript.join('\n')).toContain('eu-prod-01.clusters.searchhq.org')

    const gcp = planZigSearchCluster('create', {
      clusterId: 'gcp-search',
      provider: 'gcp',
      region: 'us-central1',
      size: 'l-8vcpu-16gb',
      apiKey: key,
    })
    expect(gcp.serverType).toBe('c3-standard-8')
    expect(gcp.storage.volumeType).toBe('hyperdisk-balanced')

    const doPlan = planZigSearchCluster('create', {
      clusterId: 'do-search',
      provider: 'digitalocean',
      region: 'nyc3',
      size: 's-2vcpu-4gb',
      apiKey: key,
    })
    expect(doPlan.serverType).toBe('s-2vcpu-4gb-amd')
    expect(Object.keys(ZIG_SEARCH_CLOUD_CATALOG)).toEqual(['aws', 'hetzner', 'gcp', 'digitalocean'])

    const resize = planZigSearchCluster('resize', {
      clusterId: 'eu-prod-01',
      region: 'fsn1',
      size: 'l-8vcpu-16gb',
      apiKey: key,
    })
    expect(resize.serverType).toBe('cpx41')
    expect(resize.steps.some(s => s.includes('snapshot'))).toBe(true)

    const replace = planZigSearchCluster('replace', {
      clusterId: 'eu-prod-01',
      region: 'fsn1',
      size: 'm-4vcpu-8gb',
      apiKey: key,
    })
    expect(replace.steps.some(s => s.includes('Ship immutable segments'))).toBe(true)

    const destroy = planZigSearchCluster('destroy', {
      clusterId: 'eu-prod-01',
      region: 'fsn1',
      size: 'm-4vcpu-8gb',
      apiKey: key,
    })
    expect(destroy.provisionScript).toEqual([])
    expect(destroy.replicaProvisionScript).toEqual([])
    expect(destroy.steps.some(s => s.includes('Remove DNS record'))).toBe(true)

    const gcpIam = generateZigSearchIamPolicy('gcp', { clusterId: 'gcp-search', region: 'us-central1' })
    expect(JSON.stringify(gcpIam.document)).toContain('compute.instances.create')
  })

  test('plans multi-writer Raft consensus quorum clusters across AZs with per-node scripts', () => {
    const raft = planZigSearchCluster('create', {
      clusterId: 'ha-quorum-us',
      provider: 'aws',
      region: 'us-east-1',
      size: 'm-4vcpu-8gb',
      consensus: 'raft',
      replicas: 1, // Even total (2) automatically rounds up to 3-node odd quorum
      apiKey: key,
    })

    expect(raft.consensus.mode).toBe('raft')
    expect(raft.consensus.voters).toBe(3)
    expect(raft.consensus.quorumSize).toBe(2)
    expect(raft.consensus.writeForwarding).toBe(true)
    expect(raft.consensus.peers).toEqual([
      { id: 1, url: 'http://10.42.0.10:8108' },
      { id: 2, url: 'http://10.42.0.11:8108' },
      { id: 3, url: 'http://10.42.0.12:8108' },
    ])
    expect(raft.topology.map(n => [n.role, n.raftNodeId, n.az])).toEqual([
      ['raft-voter', 1, 'us-east-1a'],
      ['raft-voter', 2, 'us-east-1b'],
      ['raft-voter', 3, 'us-east-1c'],
    ])
    expect(Object.keys(raft.nodeProvisionScripts)).toEqual([
      'ha-quorum-us-raft-1',
      'ha-quorum-us-raft-2',
      'ha-quorum-us-raft-3',
    ])
    expect(raft.nodeProvisionScripts['ha-quorum-us-raft-1']!.join('\n')).toContain('--raft-node-id 1')
    expect(raft.nodeProvisionScripts['ha-quorum-us-raft-3']!.join('\n')).toContain('--raft-node-id 3')
    expect(raft.nodeProvisionScripts['ha-quorum-us-raft-2']!.join('\n')).not.toContain('ts-cloud-zig-search-backup.timer')
    expect(raft.dnsRecords).toEqual([
      { type: 'A', name: 'ha-quorum-us.clusters.searchhq.org', target: '<allocated-raft-voter-ips>', proxied: false },
    ])
    expect(raft.steps.some(s => s.includes('/v1/raft/*'))).toBe(true)
  })
})
