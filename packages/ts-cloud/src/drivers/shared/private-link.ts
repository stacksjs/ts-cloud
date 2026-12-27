/**
 * The private link between two environments' boxes (`environments.<env>.link`):
 * a WireGuard tunnel, the reached box's PostgreSQL and Redis listening on its
 * end, and the reaching box's apps pointed through it.
 *
 * Every script is idempotent and runs on each deploy of the reaching
 * environment. Private keys are made on their own box and never leave it:
 * only the public key comes back, in the command output, for the other side.
 */
import type { DatabaseConfig, ResolvedEnvironmentLink } from '@ts-cloud/core'
import { LINK_INTERFACE, LINK_NETWORK_PREFIX } from '@ts-cloud/core'
import { pgAdminCommand } from './db-provision'

const WG_DIR = '/etc/wireguard'
const KEY_FILE = `${WG_DIR}/${LINK_INTERFACE}.key`
const PEERS_DIR = `${WG_DIR}/${LINK_INTERFACE}.peers.d`
const PUBKEY_MARKER = 'TS_CLOUD_LINK_PUBKEY='

/** A WireGuard public key: 32 bytes in base64. */
const PUBLIC_KEY = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw480]=$/
const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/
const ENVIRONMENT_NAME = /^[\w-]{1,64}$/

/**
 * Make the box's link key if it has none, and print its public half. Installs
 * WireGuard's tools when they are missing.
 */
export function buildLinkKeyScript(): string[] {
  return [
    'command -v wg >/dev/null 2>&1 || { export DEBIAN_FRONTEND=noninteractive; apt-get install -y wireguard-tools >/dev/null 2>&1 || apt-get update -qq && apt-get install -y wireguard-tools >/dev/null; }',
    `install -d -m 700 ${WG_DIR} ${PEERS_DIR}`,
    `[ -s ${KEY_FILE} ] || (umask 077 && wg genkey > ${KEY_FILE})`,
    `echo "${PUBKEY_MARKER}$(wg pubkey < ${KEY_FILE})"`,
  ]
}

/** The public key a key script printed, or null when its output has none. */
export function parseLinkPublicKey(output: string | undefined): string | null {
  const line = (output ?? '').split('\n').map(l => l.trim()).find(l => l.startsWith(PUBKEY_MARKER))
  const key = line?.slice(PUBKEY_MARKER.length)
  return key && PUBLIC_KEY.test(key) ? key : null
}

/** One peer of the tunnel. */
export interface LinkPeer {
  /** The environment the peer is: the file its section lives in on the reached box. */
  name: string
  publicKey: string
  /** The peer's tunnel address. */
  address: string
  /** `ip:port` to send to; only the reaching box knows where the reached one is. */
  endpoint?: string
}

function assertPeer(peer: LinkPeer): void {
  if (!ENVIRONMENT_NAME.test(peer.name))
    throw new Error(`link peer name '${peer.name}' is not an environment name`)
  if (!PUBLIC_KEY.test(peer.publicKey))
    throw new Error(`link peer '${peer.name}' has no valid WireGuard public key`)
  if (!IPV4.test(peer.address))
    throw new Error(`link peer '${peer.name}' has no tunnel address`)
  if (peer.endpoint !== undefined && !/^(?:\d{1,3}\.){3}\d{1,3}:\d{1,5}$/.test(peer.endpoint))
    throw new Error(`link peer '${peer.name}' endpoint '${peer.endpoint}' is not ip:port`)
}

/**
 * Write the tunnel interface and bring it up, restarting it only when its
 * configuration changed. `listenPort` is set on the reached box. Each peer is
 * kept in its own file under `<interface>.peers.d`, so a second environment
 * linking to the same box adds its peer without dropping the first. The
 * configuration names the key file, never the key.
 */
export function buildLinkInterfaceScript(options: { address: string, listenPort?: number, peer: LinkPeer }): string[] {
  const { address, listenPort, peer } = options
  if (!IPV4.test(address))
    throw new Error(`link address '${address}' is not an IPv4 address`)
  assertPeer(peer)
  const section = [
    '[Peer]',
    `# ts-cloud link: ${peer.name}`,
    `PublicKey = ${peer.publicKey}`,
    `AllowedIPs = ${peer.address}/32`,
    ...(peer.endpoint ? [`Endpoint = ${peer.endpoint}`, 'PersistentKeepalive = 25'] : []),
  ]
  const head = [
    '[Interface]',
    '# Written by ts-cloud for environments.<env>.link. Peers: one file each in the peers.d directory.',
    `Address = ${address}/${LINK_NETWORK_PREFIX}`,
    ...(listenPort ? [`ListenPort = ${listenPort}`] : []),
    `PostUp = wg set %i private-key ${KEY_FILE}`,
  ]
  const conf = `${WG_DIR}/${LINK_INTERFACE}.conf`
  return [
    `cat > ${PEERS_DIR}/${peer.name}.conf <<'TS_CLOUD_LINK_PEER_EOF'`,
    ...section,
    'TS_CLOUD_LINK_PEER_EOF',
    `{ cat <<'TS_CLOUD_LINK_HEAD_EOF'`,
    ...head,
    'TS_CLOUD_LINK_HEAD_EOF',
    `for f in ${PEERS_DIR}/*.conf; do [ -e "$f" ] && { echo; cat "$f"; }; done; } > ${conf}.next`,
    `chmod 600 ${conf}.next`,
    `if ! cmp -s ${conf}.next ${conf}; then mv ${conf}.next ${conf}; systemctl enable wg-quick@${LINK_INTERFACE} >/dev/null 2>&1; systemctl restart wg-quick@${LINK_INTERFACE}; else rm -f ${conf}.next; systemctl is-active --quiet wg-quick@${LINK_INTERFACE} || systemctl start wg-quick@${LINK_INTERFACE}; fi`,
  ]
}

/**
 * On the reached box: PostgreSQL and Redis answer on the tunnel address, to
 * the reaching box only.
 *
 * - The kernel lets them bind the tunnel address before the tunnel is up, so
 *   a reboot that starts them first still listens there.
 * - Redis is told at once (`CONFIG SET bind`, kept with `CONFIG REWRITE`).
 * - PostgreSQL gets a `pg_hba` line for the peer, with a password
 *   (`scram-sha-256`), and the tunnel address in `listen_addresses`. That
 *   setting takes effect only on a restart, and ts-cloud never restarts the
 *   engine under a running release: until someone does, the script says so
 *   and the reaching box's check fails with the same words.
 */
export function buildLinkServicesScript(options: { link: ResolvedEnvironmentLink, database?: DatabaseConfig, redisPort?: number }): string[] {
  const { link, database } = options
  const lines = [
    'echo "net.ipv4.ip_nonlocal_bind = 1" > /etc/sysctl.d/60-ts-cloud-link.conf',
    'sysctl -q -w net.ipv4.ip_nonlocal_bind=1',
  ]
  if (link.services.includes('redis')) {
    const port = options.redisPort ?? 6379
    lines.push(
      `ts_cloud_bind="$(redis-cli -p ${port} --raw CONFIG GET bind | sed -n 2p)"`,
      `case " $ts_cloud_bind " in *" ${link.toAddress} "*) ;; *) redis-cli -p ${port} CONFIG SET bind "$ts_cloud_bind ${link.toAddress}" >/dev/null && { redis-cli -p ${port} CONFIG REWRITE >/dev/null 2>&1 || echo "[ts-cloud] Redis listens on the link until its next restart: it runs without a config file to keep the address in"; } ;; esac`,
    )
  }
  if (link.services.includes('postgres')) {
    const psql = pgAdminCommand(database)
    const hba = `host all all ${link.fromAddress}/32 scram-sha-256 # ts-cloud link: ${link.from}`
    lines.push(
      `ts_cloud_hba="$(${psql} -tAc 'SHOW hba_file')"`,
      `grep -qF '# ts-cloud link: ${link.from}' "$ts_cloud_hba" || { echo '${hba}' >> "$ts_cloud_hba"; ${psql} -tAc 'SELECT pg_reload_conf()' >/dev/null; }`,
      `ts_cloud_listen="$(${psql} -tAc 'SHOW listen_addresses')"`,
      `case ",$ts_cloud_listen," in *",${link.toAddress},"*|*",*,"*) ;; *) ${psql} -tAc "ALTER SYSTEM SET listen_addresses = '$ts_cloud_listen,${link.toAddress}'" >/dev/null && ${psql} -tAc 'SELECT pg_reload_conf()' >/dev/null ;; esac`,
      `${psql} -tAc "SELECT 1 FROM pg_settings WHERE name = 'listen_addresses' AND pending_restart" | grep -q 1 && echo "[ts-cloud] PostgreSQL on '${link.to}' listens on the link (${link.toAddress}) after its next restart: restart it in a quiet moment" || true`,
    )
  }
  return lines
}

/**
 * On the reaching box: each linked service answers through the tunnel, or the
 * deploy stops here, before a release that would serve without its data.
 */
export function buildLinkCheckScript(options: { link: ResolvedEnvironmentLink, databasePort?: number, redisPort?: number }): string[] {
  const { link } = options
  const lines: string[] = []
  const retry = (name: string, port: number, probe: string, advice: string): string =>
    `for i in 1 2 3 4 5 6; do ${probe} && break; [ "$i" = 6 ] && { echo "[ts-cloud] ${name} on '${link.to}' does not answer through the link at ${link.toAddress}:${port}. ${advice}"; exit 1; }; sleep 5; done`
  if (link.services.includes('postgres')) {
    const port = options.databasePort ?? 5432
    lines.push(retry('PostgreSQL', port, `timeout 3 bash -c '</dev/tcp/${link.toAddress}/${port}' 2>/dev/null`, 'If it was just linked, it listens there after its next restart.'))
  }
  if (link.services.includes('redis')) {
    // An open port is not enough: Redis in protected mode accepts the
    // connection and then refuses every command. It has to answer PING.
    const port = options.redisPort ?? 6379
    lines.push(retry('Redis', port, `timeout 3 bash -c 'exec 3<>/dev/tcp/${link.toAddress}/${port} && printf "PING\\r\\n" >&3 && read -r ts_cloud_reply <&3 && case "$ts_cloud_reply" in +PONG*) exit 0 ;; *) echo "[ts-cloud] Redis said: $ts_cloud_reply" >&2; exit 1 ;; esac'`, 'It must answer PING to a client on the tunnel (protected mode refuses clients without a password).'))
  }
  return lines
}
