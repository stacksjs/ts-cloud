/**
 * Zero-downtime atomic release management for Forge-style git deploys.
 *
 * Directory layout under a site's base (`/var/www/<site>`):
 *   releases/<id>/   one checkout per deploy
 *   shared/          files persisted across releases (storage, .env, …)
 *   current ->       symlink to the active release
 *
 * A deploy clones into `releases/<id>`, symlinks the shared paths in, runs the
 * deploy script, then atomically repoints `current`. Old releases are pruned
 * to a retention count for rollback. These map to Forge's deploy macros:
 *   $CREATE_RELEASE   → {@link buildEnsureReleaseLayout} + git clone + {@link buildLinkSharedPaths}
 *   $ACTIVATE_RELEASE → {@link buildActivateRelease} (+ {@link buildPruneReleases})
 */
import type { SharedPathEntry } from '@ts-cloud/core'

/** Paths that are always shared across releases (Forge shares `.env` implicitly). */
export const DEFAULT_SHARED_PATHS: readonly string[] = ['storage', '.env']

/** Default number of releases to retain: the live one and the one before it. */
export const DEFAULT_KEEP_RELEASES = 2

/** Number of per-deploy output logs to keep on the box. */
export const DEFAULT_KEEP_DEPLOY_LOGS = 20

/** ts-cloud metadata dir for a site (deploy history + per-deploy logs). */
export function deployMetaDir(base: string): string {
  return `${base.replace(/\/+$/, '')}/.ts-cloud`
}

/** Append-only deploy history log path for a site. */
export function deployHistoryPath(base: string): string {
  return `${deployMetaDir(base)}/deploy-history.log`
}

/** Per-deploy output log path for a release. */
export function deployLogPath(base: string, releaseId: string): string {
  return `${deployMetaDir(base)}/deploys/${releaseId}.log`
}

/**
 * Manifest of the shared paths the last deploy declared, written on every deploy
 * so a rollback can relink them into an older release without knowing the site's
 * config. Lives beside the deploy history (outside `releases/`, so pruning a
 * release never takes it).
 */
export function sharedPathsManifestPath(base: string): string {
  return `${deployMetaDir(base)}/shared-paths`
}

export interface ReleasePaths {
  /** Site base directory (`/var/www/<site>`). */
  base: string
  /** Releases parent (`<base>/releases`). */
  releases: string
  /** Shared parent (`<base>/shared`). */
  shared: string
  /** Active-release symlink (`<base>/current`). */
  current: string
  /** This deploy's release dir (`<base>/releases/<id>`). */
  release: string
}

/** Resolve the standard release layout paths for a site + release id. */
/**
 * Where stx keeps its responsive image variants, shared by every release.
 *
 * stx encodes every image a template can render to avif and webp before a
 * production server binds. Inside the release directory that work started
 * from nothing on every deploy — about two minutes on a photo-heavy site,
 * longer than the deploy's health check waits. The variants are named by
 * content hash, so one directory serves every release, and a new release
 * starts warm. Handed to the server as `STX_IMAGE_CACHE_DIR`.
 */
export function stxImageCacheDir(paths: ReleasePaths): string {
  return `${paths.shared}/stx-images`
}

/**
 * Where stx keeps its client script bundles, shared by every release.
 *
 * A page's first render bundles its client scripts, one build at a time, and
 * a production server renders every page before it joins a deploy's shared
 * port. Inside the release directory that started from nothing on every
 * deploy, so a site with a hundred interactive pages warmed for minutes.
 * stx keys the entries by project-relative path and validates them by
 * content (stx >= 0.2.620), so an unchanged page in the next release is a
 * cache hit. Handed to the server as `STX_BUNDLE_CACHE_DIR`.
 */
export function stxBundleCacheDir(paths: ReleasePaths): string {
  return `${paths.shared}/stx-bundles`
}

export function releasePaths(base: string, releaseId: string): ReleasePaths {
  const root = base.replace(/\/+$/, '')
  return {
    base: root,
    releases: `${root}/releases`,
    shared: `${root}/shared`,
    current: `${root}/current`,
    release: `${root}/releases/${releaseId}`,
  }
}

/**
 * Is a shared path a regular file (placeheld with `touch`) rather than a
 * directory (`mkdir -p`)? Getting this wrong is quiet and nasty: a directory
 * touched as a file makes the app's first write fail on the box, long after the
 * deploy reported success.
 *
 * A file is either a known dotfile (`.env`, `.env.production`) or something
 * with an extension (`database.sqlite`). Everything else is a directory —
 * including dot-DIRECTORIES like `.ts-cloud`, which an earlier
 * "starts with a dot ⇒ file" rule misread.
 */
function isFileSharedPath(p: string): boolean {
  const name = p.split('/').pop() || p
  if (name === '.env' || name.startsWith('.env.')) return true
  return /\.[a-z0-9]+$/i.test(name)
}

/** The release-relative path an entry links, whichever form it takes. */
export function sharedPathOf(entry: SharedPathEntry): string {
  return typeof entry === 'string' ? entry : entry.path
}

/**
 * One entry per release-relative path, last declaration winning — so a site
 * that spells out `{ path: '.env', target: … }` overrides the implicit `.env`
 * rather than fighting it. A plain `new Set` cannot do this: two specs for the
 * same path are distinct objects.
 */
export function dedupeSharedPaths(entries: readonly SharedPathEntry[]): SharedPathEntry[] {
  const byPath = new Map<string, SharedPathEntry>()
  for (const entry of entries) byPath.set(sharedPathOf(entry), entry)
  return [...byPath.values()]
}

/** A shared path with its target and seeding rights resolved. */
interface ResolvedSharedPath {
  /** Release-relative path receiving the symlink. */
  path: string
  /** Absolute location the symlink points at. */
  target: string
  /** May this site create/seed the target? */
  seed: boolean
}

/**
 * Resolve a shared-path entry against a site's layout. A plain string is the
 * site-scoped form — `<base>/shared/<path>`, owned by this site alone. A spec
 * may point somewhere else entirely, which is how several sites of one project
 * share one file (see `SharedPathSpec`).
 */
function resolveSharedPath(paths: ReleasePaths, entry: SharedPathEntry): ResolvedSharedPath {
  if (typeof entry === 'string') return { path: entry, target: `${paths.shared}/${entry}`, seed: true }
  return {
    path: entry.path,
    target: entry.target ?? `${paths.shared}/${entry.path}`,
    seed: entry.seed !== false,
  }
}

/**
 * Shell function that seeds `shared/<p>` from the currently-live release the
 * FIRST time a path becomes shared, so turning existing on-box state into
 * shared state does not throw that state away.
 *
 * Without it, the deploy that starts sharing a path creates an empty
 * placeholder, links it in, and the live copy dies with its release — for a
 * SQLite database that is every production row, silently, on one deploy. The
 * copy runs only when `shared/<p>` does not exist yet and the live release
 * holds a REAL file/dir there (a symlink means an earlier deploy already shared
 * it), so it is a one-time adoption, not a per-deploy overwrite.
 *
 * SQLite's `-wal`/`-shm` sidecars are copied alongside a shared file when they
 * exist: a main database file adopted without its write-ahead log loses every
 * transaction committed since the last checkpoint.
 */
function buildAdoptSharedPathFn(paths: ReleasePaths): string[] {
  return [
    'ts_cloud_adopt_shared() {',
    '  TS_CLOUD_SP="$1"',
    '  TS_CLOUD_DST="$2"',
    `  TS_CLOUD_SRC="${paths.current}/$TS_CLOUD_SP"`,
    // Already shared — nothing to adopt, and never overwrite live shared state.
    '  if [ -e "$TS_CLOUD_DST" ]; then return 0; fi',
    // A symlink is a previous deploy's link into shared/; a missing path has
    // nothing to save.
    '  if [ -L "$TS_CLOUD_SRC" ] || [ ! -e "$TS_CLOUD_SRC" ]; then return 0; fi',
    '  mkdir -p "$(dirname "$TS_CLOUD_DST")"',
    '  cp -a "$TS_CLOUD_SRC" "$TS_CLOUD_DST"',
    '  for TS_CLOUD_SIDECAR in -wal -shm; do',
    '    if [ -f "$TS_CLOUD_SRC$TS_CLOUD_SIDECAR" ]; then cp -a "$TS_CLOUD_SRC$TS_CLOUD_SIDECAR" "$TS_CLOUD_DST$TS_CLOUD_SIDECAR"; fi',
    '  done',
    '  echo "[ts-cloud] adopted $TS_CLOUD_SP from the live release into shared/ — it now survives deploys"',
    '  return 0',
    '}',
  ]
}

/**
 * Ensure the releases/ and shared/ skeleton exist, including the Laravel
 * `storage` tree and an empty shared `.env` so symlinks never dangle.
 *
 * Also adopts any pre-existing live copy of a newly-shared path (see
 * {@link buildAdoptSharedPathFn}) and records the shared-path list in
 * {@link sharedPathsManifestPath}, so {@link buildRollbackScript} can relink an
 * older release at the same shared state.
 */
export function buildEnsureReleaseLayout(
  paths: ReleasePaths,
  sharedPaths: readonly SharedPathEntry[] = DEFAULT_SHARED_PATHS,
): string[] {
  const lines = [`mkdir -p ${paths.releases} ${paths.shared} ${stxImageCacheDir(paths)} ${stxBundleCacheDir(paths)}`, ...buildAdoptSharedPathFn(paths)]
  const resolved = sharedPaths.map(entry => resolveSharedPath(paths, entry))

  for (const { path: p, target, seed } of resolved) {
    // A site that does not own the target neither seeds nor placeholds it: the
    // owner's deploy creates it. Creating an empty file here would make the
    // owner's adoption a no-op and lose whatever it was holding.
    if (!seed) continue

    // Adopt BEFORE placeholding: `touch`/`mkdir -p` would create the empty
    // destination and make the adoption a no-op.
    lines.push(`ts_cloud_adopt_shared '${p}' '${target}'`)
    if (isFileSharedPath(p)) {
      // Files (e.g. .env, database.sqlite) — create an empty placeholder so the
      // release symlink resolves; real contents are written by the deploy step.
      lines.push(`mkdir -p "$(dirname ${target})"`, `touch ${target}`)
    } else if (p === 'storage') {
      // Laravel's storage skeleton, created once in shared/.
      lines.push(
        `mkdir -p ${target}/app/public`,
        `mkdir -p ${target}/framework/cache/data`,
        `mkdir -p ${target}/framework/sessions`,
        `mkdir -p ${target}/framework/testing`,
        `mkdir -p ${target}/framework/views`,
        `mkdir -p ${target}/logs`,
      )
    } else {
      lines.push(`mkdir -p ${target}`)
    }
  }

  // Record what is shared so a rollback can relink an older release (one that
  // may predate the path being shared, and so still holds a real file there).
  // `<path>\t<target>`, so a rollback relinks at the same target even when it
  // lives outside this site.
  const manifest = sharedPathsManifestPath(paths.base)
  lines.push(
    `mkdir -p ${deployMetaDir(paths.base)}`,
    `cat > ${manifest} <<'TS_CLOUD_SHARED_PATHS_EOF'`,
    ...resolved.map(entry => `${entry.path}\t${entry.target}`),
    'TS_CLOUD_SHARED_PATHS_EOF',
  )

  return lines
}

/**
 * Take the site's deploy lock for the rest of the script.
 *
 * Two deploys of one site used to be free to run at the same time, and they
 * write to the same directories: the second one's `rm -rf releases/<id>` ran
 * against a tree the first was still extracting into, which fails with
 * "Directory not empty" — an error that reads like a permissions problem and
 * is really a race. It happens more easily than it sounds, because a deploy
 * whose *client* is interrupted keeps running on the box; the operator sees a
 * dead terminal and re-runs.
 *
 * `flock` on a descriptor held by the shell serializes them, and the lock is
 * released when the script exits however it exits. Waiting rather than failing
 * outright, because the common case is a retry that is only a few seconds
 * ahead of itself.
 */
export function buildDeployLock(paths: ReleasePaths, waitSeconds = 900): string[] {
  const lock = `${deployMetaDir(paths.base)}/deploy.lock`

  return [
    `mkdir -p "$(dirname ${lock})"`,
    `exec 9>${lock}`,
    `flock -w ${waitSeconds} 9 || { echo "[ts-cloud] another deploy of this site has held the lock for ${waitSeconds}s — refusing to race it" >&2; exit 1; }`,
  ]
}

/**
 * What a commit's second release folder is called: `releases/<sha>` and
 * `releases/<sha>-redeploy` are the same commit, deployed twice.
 */
export const REDEPLOY_SUFFIX = '-redeploy'

/**
 * The release id as the box chose it. Use this shell expansion, never the bare
 * commit, for anything after {@link buildSelectRelease}: the folder, the
 * systemd instance and the background recipe all carry it.
 */
export const SELECTED_RELEASE_ID = '${TS_CLOUD_RELEASE_ID}'

/**
 * Choose the folder this deploy unpacks into, so that it is never the one
 * being served.
 *
 * A release is named after its commit, and deploying the commit that is
 * already live (a rerun of a finished deploy, a config change without a new
 * commit) used to reuse the live folder. The new files were renamed over it
 * while the old process was still reading them, before the release had been
 * built, and then that same process was restarted, because the old and the new
 * release were the same systemd instance. Visitors got errors for as long as
 * the build and the boot took.
 *
 * So a commit has two names, and a redeploy takes the one that is not live.
 * From there it is an ordinary deploy: its own folder, its own instance beside
 * the running one, and a live release that a failure never touches. A commit
 * that is not live keeps the plain name, which is what every tool that reads
 * `current` expects to see.
 *
 * Decided on the box, under the deploy lock, because only there is it certain
 * what is live. Compares names rather than paths, so a symlinked ancestor
 * (`/var/www` moved onto a data volume) cannot make the live release look like
 * another one.
 *
 * Sets `TS_CLOUD_RELEASE_ID`, and `TS_CLOUD_TWIN` to this commit's other
 * folder, whether or not that exists.
 */
export function buildSelectRelease(base: string, commitId: string): string[] {
  const { current, releases } = releasePaths(base, commitId)
  return [
    `TS_CLOUD_RELEASE_ID=${commitId}`,
    `TS_CLOUD_TWIN=${releases}/${commitId}${REDEPLOY_SUFFIX}`,
    `if [ "$(basename "$(readlink -f ${current} 2>/dev/null || true)")" = "${commitId}" ]; then`,
    `  TS_CLOUD_RELEASE_ID=${commitId}${REDEPLOY_SUFFIX}`,
    `  TS_CLOUD_TWIN=${releases}/${commitId}`,
    `  echo "[ts-cloud] ${commitId} is already live; deploying it again beside the running copy"`,
    'fi',
  ]
}

/**
 * Remove this commit's other folder once nothing uses it any more.
 *
 * It holds the same code as the release that just went live, so keeping it
 * would only take a rollback slot from a different version. The pause lets a
 * request that resolved `current` just before the switch finish reading.
 */
export function buildRemoveTwinRelease(paths: ReleasePaths): string[] {
  return [
    'if [ -d "$TS_CLOUD_TWIN" ]; then',
    '  sleep 1',
    `  [ "$(readlink -f "$TS_CLOUD_TWIN")" = "$(readlink -f ${paths.current})" ] || rm -rf "$TS_CLOUD_TWIN"`,
    'fi',
  ]
}

/**
 * Empty the release directory, refusing to when it is the one being served.
 *
 * {@link buildSelectRelease} never hands out the live folder. This is the
 * check behind it: deleting the tree a site is served from is not something to
 * get wrong twice.
 */
export function buildResetReleaseDir(paths: ReleasePaths): string[] {
  return [
    ...buildIsReleaseLive(paths),
    `if [ "$TS_CLOUD_IS_LIVE" = "yes" ]; then echo "[ts-cloud] refusing to unpack over the live release ${paths.release}" >&2; exit 1; fi`,
    `rm -rf ${paths.release}`,
    `mkdir -p ${paths.release}`,
  ]
}

/**
 * The one exit handler of a deploy script.
 *
 * Bash keeps a single EXIT trap per shell, and the last one set wins. A deploy
 * has two things to do on its way out, set up by different builders: record
 * the outcome ({@link buildDeployHistoryHeader}) and remove a half-built
 * release ({@link buildStrandedReleaseTrap}). When each set its own trap, the
 * second replaced the first, and no app or static deploy that got as far as
 * unpacking was ever recorded. So each only defines its function, and both
 * emit this handler, which calls whichever of the two exist when it runs. It
 * is safe to emit twice.
 *
 * The signals are trapped because bash otherwise runs the EXIT trap of a
 * killed script with `$?` at 0: a deploy that ran out of time would be
 * recorded as a success and leave its half-built release behind. PIPE is what
 * a deploy gets when the connection that reads its output goes away. They call
 * the handler rather than `exit`: one signal often brings another (ending the
 * process group breaks the log pipe as well), and an `exit` that interrupts
 * the EXIT trap ends the script before anything is recorded. Whichever arrives
 * first is the outcome.
 *
 * The outcome is recorded first. A runner that ends a deploy follows TERM with
 * KILL after a few seconds, and removing a large release can take longer.
 */
export function buildDeployExitHandler(): string[] {
  return [
    'ts_cloud_on_exit() {',
    '  TS_CLOUD_EXIT="${1:-$?}"',
    '  if [ -n "${TS_CLOUD_RC:-}" ]; then return 0; fi',
    '  TS_CLOUD_RC="$TS_CLOUD_EXIT"',
    "  trap '' HUP INT PIPE TERM",
    '  trap - EXIT',
    '  set +e',
    '  if declare -F ts_cloud_record_deploy >/dev/null; then ts_cloud_record_deploy; fi',
    '  if [ "$TS_CLOUD_RC" -ne 0 ] && declare -F ts_cloud_drop_stranded_release >/dev/null; then ts_cloud_drop_stranded_release; fi',
    '  exit "$TS_CLOUD_RC"',
    '}',
    'trap ts_cloud_on_exit EXIT',
    "trap 'ts_cloud_on_exit 129' HUP",
    "trap 'ts_cloud_on_exit 130' INT",
    "trap 'ts_cloud_on_exit 141' PIPE",
    "trap 'ts_cloud_on_exit 143' TERM",
  ]
}

/**
 * Remove a half-built release if the deploy fails before it went live.
 *
 * The check has to run *when the deploy ends*, not when it is armed. A deploy
 * arms this at the top and activates the release much later, so a value
 * computed up front says "not live" for the rest of the script — and a failure
 * in any step after activation would then delete the release the site had just
 * started serving. Both paths are resolved at that moment for the reason in
 * {@link buildIsReleaseLive}.
 *
 * Runs through {@link buildDeployExitHandler}, never through a trap of its own.
 */
export function buildStrandedReleaseTrap(paths: ReleasePaths): string {
  return [
    'ts_cloud_drop_stranded_release() {',
    `  TS_CLOUD_TRAP_LIVE="$(readlink -f ${paths.current} 2>/dev/null || true)"`,
    `  TS_CLOUD_TRAP_TARGET="$(readlink -f ${paths.release} 2>/dev/null || echo ${paths.release})"`,
    `  [ "$TS_CLOUD_TRAP_LIVE" = "$TS_CLOUD_TRAP_TARGET" ] || rm -rf ${paths.release}`,
    '}',
    ...buildDeployExitHandler(),
  ].join('\n')
}

/**
 * Set `TS_CLOUD_IS_LIVE` to "yes" when `current` resolves to this release.
 *
 * Both sides are resolved before comparing. Comparing a resolved `current`
 * against the literal release path looks equivalent and is not: one symlinked
 * ancestor anywhere above the site — `/var/www` moved onto a data volume, a
 * `/tmp` that is really `/private/tmp` — makes the two spellings differ, the
 * guard misses, and the branch it was guarding deletes the directory the site
 * is being served from.
 */
export function buildIsReleaseLive(paths: ReleasePaths): string[] {
  return [
    `TS_CLOUD_LIVE_PATH="$(readlink -f ${paths.current} 2>/dev/null || true)"`,
    `TS_CLOUD_RELEASE_PATH="$(readlink -f ${paths.release} 2>/dev/null || echo ${paths.release})"`,
    'if [ -n "$TS_CLOUD_LIVE_PATH" ] && [ "$TS_CLOUD_LIVE_PATH" = "$TS_CLOUD_RELEASE_PATH" ]; then TS_CLOUD_IS_LIVE=yes; else TS_CLOUD_IS_LIVE=no; fi',
  ]
}

/**
 * Seed an as-yet-empty shared FILE from the copy the incoming release shipped.
 *
 * {@link buildAdoptSharedPathFn} rescues state from the release that is
 * currently live, which covers a path that becomes shared on an existing site.
 * It cannot cover a site's FIRST deploy: there is no live release to adopt
 * from, so the layout step leaves a zero-byte placeholder and the link below
 * would replace the artifact's real file with it — an app shipping a seeded
 * SQLite database would come up empty on the very deploy that created it.
 *
 * Narrow on purpose: only a regular, non-empty file in the release, and only
 * when the shared target is still zero bytes (what a placeholder looks like,
 * and what no real SQLite database ever is — a database with any schema in it
 * is at least one page). It can therefore only ever put content where there
 * was none.
 */
function buildSeedSharedFromRelease(link: string, target: string): string[] {
  return [
    `if [ -f ${link} ] && [ ! -L ${link} ] && [ -s ${link} ] && [ ! -s ${target} ]; then`,
    `  cp -a ${link} ${target}`,
    `  echo "[ts-cloud] seeded shared/ from the release's own copy of the file"`,
    'fi',
  ]
}

/**
 * Symlink every shared path from `shared/` into the freshly checked-out release,
 * replacing whatever the checkout shipped (e.g. the repo's empty `storage`).
 */
export function buildLinkSharedPaths(
  paths: ReleasePaths,
  sharedPaths: readonly SharedPathEntry[] = DEFAULT_SHARED_PATHS,
): string[] {
  const lines: string[] = []
  for (const entry of sharedPaths) {
    const { path: p, target, seed } = resolveSharedPath(paths, entry)
    const link = `${paths.release}/${p}`
    const relink = [`rm -rf ${link}`, `mkdir -p "$(dirname ${link})"`, `ln -sfn ${target} ${link}`]

    // A site that owns the target always links: the layout step just created it.
    if (seed) {
      // `.env` is excluded: the deploy writes the shared one itself, and the
      // release's own env files are deleted before this runs.
      if (p !== '.env' && isFileSharedPath(p)) lines.push(...buildSeedSharedFromRelease(link, target))
      lines.push(...relink)
      continue
    }

    // A site that does NOT own the target links only once the target exists.
    // Linking at a target the owner has not created yet leaves a dangling
    // symlink, and an app that opens it CREATES the file — an empty database
    // sitting exactly where the owner was going to seed the real one, which
    // then finds the target present and skips. Until the owner has deployed,
    // this site keeps whatever the release shipped.
    lines.push(`if [ -e ${target} ]; then`, ...relink.map(l => `  ${l}`), 'fi')
  }
  return lines
}

/**
 * The same links as {@link buildLinkSharedPaths}, but for a release that is
 * already on disk and a shared-path list read from the box's manifest rather
 * than from config. `releaseExpr` is a shell expression for the release dir.
 *
 * Used by rollback: a release cut before a path became shared still holds its
 * own real copy there, so activating it would quietly swap the live state (the
 * database) for that release's stale snapshot. A no-op on a box with no
 * manifest — one that has never deployed a shared path.
 */
export function buildRelinkSharedPaths(paths: ReleasePaths, releaseExpr: string): string[] {
  const manifest = sharedPathsManifestPath(paths.base)
  return [
    `if [ -f ${manifest} ]; then`,
    // `<path>\t<target>`. A manifest written before targets existed has no tab,
    // in which case the target is this site's own shared/<path>.
    '  while IFS="\t" read -r TS_CLOUD_SP TS_CLOUD_TGT; do',
    '    [ -n "$TS_CLOUD_SP" ] || continue',
    `    [ -n "$TS_CLOUD_TGT" ] || TS_CLOUD_TGT="${paths.shared}/$TS_CLOUD_SP"`,
    '    [ -e "$TS_CLOUD_TGT" ] || continue',
    `    rm -rf ${releaseExpr}/"$TS_CLOUD_SP"`,
    `    mkdir -p "$(dirname ${releaseExpr}/"$TS_CLOUD_SP")"`,
    `    ln -sfn "$TS_CLOUD_TGT" ${releaseExpr}/"$TS_CLOUD_SP"`,
    `  done < ${manifest}`,
    'fi',
  ]
}

/**
 * Atomically repoint `current` at the new release. Writes a temp symlink and
 * `mv -T`s it over `current` so there is no window where `current` is missing.
 */
export function buildActivateRelease(paths: ReleasePaths): string[] {
  return [`ln -sfn ${paths.release} ${paths.current}.tmp`, `mv -Tf ${paths.current}.tmp ${paths.current}`]
}

/**
 * Where a deploy writes the id of the release it replaced.
 *
 * "The previous release" used to be inferred from directory mtimes: the
 * newest release dir that is not current. That is usually right and not
 * always, because anything that creates or removes an entry in an old release
 * dir moves its mtime, and a rollback triggered by a failed deploy needs the
 * release that was actually serving a minute ago, not the most recently
 * touched one. The deploy knows exactly which that was, so it says so.
 */
export function previousReleasePath(base: string): string {
  return `${deployMetaDir(base)}/previous-release`
}

/**
 * Record the release `prevVar` (a shell variable holding the old `current`
 * link target) as the one this deploy replaced. Nothing is written when there
 * was none, or when it is the same commit (a redeploy): a rollback has to go
 * to different code, so the release recorded before it still stands.
 */
export function buildRecordPreviousRelease(paths: ReleasePaths, prevVar = 'TS_CLOUD_PREV_CURRENT'): string[] {
  const file = previousReleasePath(paths.base)
  return [
    `if [ -n "\${${prevVar}:-}" ] && [ -d "\$${prevVar}" ] && [ "$(readlink -f "\$${prevVar}")" != "$(readlink -f ${paths.release})" ] && [ "$(basename "\$${prevVar}")" != "$(basename "\${TS_CLOUD_TWIN:-}")" ]; then mkdir -p ${deployMetaDir(paths.base)}; basename "\$${prevVar}" > ${file}; fi`,
  ]
}

/**
 * Pick the release a rollback goes to, into `TS_CLOUD_RB_TARGET`, without
 * changing anything. `to` when given, under either of the names its commit can
 * have (see {@link buildSelectRelease}); else the release the last deploy
 * recorded replacing; else the newest release dir that is not current.
 */
function buildRollbackTarget(paths: ReleasePaths, to?: string): string[] {
  if (to && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(to)) throw new Error('Invalid rollback release ID')
  const recorded = previousReleasePath(paths.base)
  return [
    `TS_CLOUD_CURRENT=$(readlink -f ${paths.current} 2>/dev/null || true)`,
    ...(to
      ? [
          `TS_CLOUD_RB_TARGET=${paths.releases}/${to}`,
          `if [ ! -d "$TS_CLOUD_RB_TARGET" ] && [ -d "$TS_CLOUD_RB_TARGET${REDEPLOY_SUFFIX}" ]; then TS_CLOUD_RB_TARGET="$TS_CLOUD_RB_TARGET${REDEPLOY_SUFFIX}"; fi`,
        ]
      : [
          'TS_CLOUD_RB_TARGET=',
          `if [ -f ${recorded} ]; then TS_CLOUD_REC="${paths.releases}/$(cat ${recorded})"; if [ -d "$TS_CLOUD_REC" ] && [ "$(readlink -f "$TS_CLOUD_REC")" != "$TS_CLOUD_CURRENT" ]; then TS_CLOUD_RB_TARGET="$TS_CLOUD_REC"; fi; fi`,
          `[ -n "$TS_CLOUD_RB_TARGET" ] || TS_CLOUD_RB_TARGET=$(ls -1dt ${paths.releases}/*/ 2>/dev/null | sed 's#/$##' | while read -r r; do ` +
            '[ "$(readlink -f "$r")" != "$TS_CLOUD_CURRENT" ] && { echo "$r"; break; }; done)',
        ]),
    '[ -n "$TS_CLOUD_RB_TARGET" ] && [ -d "$TS_CLOUD_RB_TARGET" ] || { echo "no release to roll back to (looked for ${TS_CLOUD_RB_TARGET:-a previous release})" >&2; exit 1; }',
    '[ "$(readlink -f "$TS_CLOUD_RB_TARGET")" != "$TS_CLOUD_CURRENT" ] || { echo "$(basename "$TS_CLOUD_RB_TARGET") is already the live release" >&2; exit 1; }',
    'TS_CLOUD_RB_ID=$(basename "$TS_CLOUD_RB_TARGET")',
  ]
}

/**
 * Say what a rollback would do, and do nothing. `buddy deploy:rollback
 * --dry-run` is answered by this.
 */
export function buildRollbackPlanScript(paths: ReleasePaths, options: { to?: string } = {}): string[] {
  return [
    ...buildRollbackTarget(paths, options.to),
    'echo "would roll back from $(basename "${TS_CLOUD_CURRENT:-none}") to $TS_CLOUD_RB_ID (dry run: nothing changed)"',
  ]
}

export interface RollbackBackground {
  directory: string
  required: boolean
  unitPattern: string
}

function buildRollbackBackground(background: RollbackBackground, systemd: string): string[] {
  const { directory, required, unitPattern } = background
  return [
    `TS_CLOUD_BG_OLD=${directory}/$(basename "$TS_CLOUD_CURRENT").sh`,
    `TS_CLOUD_BG_NEW=${directory}/$TS_CLOUD_RB_ID.sh`,
    'TS_CLOUD_BG_MANAGED=0',
    'ts_cloud_rb_units() {',
    `  ls ${systemd} 2>/dev/null | grep -E '${unitPattern}' || true`,
    '}',
    `if ${required ? 'true' : '[ -n "$(ts_cloud_rb_units)" ] || grep -qsx "# background-services: yes" "$TS_CLOUD_BG_OLD" "$TS_CLOUD_BG_NEW"'}; then`,
    `  if [ ! -d ${directory} ] || [ ! -O ${directory} ] || [ -L ${directory} ]; then echo 'Missing trusted background release directory; refusing to mix worker and application releases' >&2; exit 1; fi`,
    '  for TS_CLOUD_BG_FILE in "$TS_CLOUD_BG_OLD" "$TS_CLOUD_BG_NEW"; do',
    '    if [ ! -f "$TS_CLOUD_BG_FILE" ] || [ ! -O "$TS_CLOUD_BG_FILE" ] || [ -L "$TS_CLOUD_BG_FILE" ]; then echo "Missing trusted background recipe: $TS_CLOUD_BG_FILE" >&2; exit 1; fi',
    '  done',
    '  TS_CLOUD_BG_MANAGED=1',
    'fi',
    'ts_cloud_rb_drain() {',
    '  [ "$TS_CLOUD_BG_MANAGED" = 1 ] || return 0',
    '  for TS_CLOUD_BG_UNIT in $(ts_cloud_rb_units); do systemctl stop "$TS_CLOUD_BG_UNIT" || return 1; done',
    '}',
    'ts_cloud_rb_background() {',
    '  [ "$TS_CLOUD_BG_MANAGED" = 1 ] || return 0',
    '  bash "$1"',
    '}',
  ]
}

/**
 * Roll the active release back to a previous one (Forge-style rollback). With
 * `to` set, goes to `releases/<to>`; otherwise to the release the last deploy
 * recorded replacing ({@link previousReleasePath}), falling back to the newest
 * release that is not current.
 *
 * Before anything goes live, every shared path recorded on the box is
 * relinked into the target release ({@link buildRelinkSharedPaths}) so a
 * rollback moves the CODE back without moving the DATA back — a release cut
 * before a path became shared still carries its own copy, and going live with
 * it would silently swap the database for a stale snapshot.
 *
 * With `unitBase` set (e.g. `myapp-api`), sites deployed zero-downtime style
 * (templated `<unitBase>@<releaseId>` units) get the cutover in the same order
 * a deploy uses: the rolled-back release's instance starts beside the running
 * one on the SO_REUSEPORT port and must stay up for the gate window before
 * `current` flips and the newer instance is retired. It used to flip first and
 * check for two seconds, so a rollback target that would not start left
 * `current` naming it while the newer release kept serving. Sites on the
 * legacy single unit flip and restart. The caller appends any engine reload
 * (php-fpm/queues) — see {@link import('./laravel-deploy')}.
 */
export function buildRollbackScript(paths: ReleasePaths, options: { to?: string; unitBase?: string; gateSeconds?: number; systemdDir?: string; background?: RollbackBackground } = {}): string[] {
  const gate = Math.max(1, options.gateSeconds ?? 5)
  // Overridable so the rollback can be run against a sandbox in tests.
  const systemd = options.systemdDir ?? '/etc/systemd/system'
  const linkTarget = [
    'ln -sfn "$TS_CLOUD_RB_TARGET" ' + `${paths.current}.tmp`,
    `mv -Tf ${paths.current}.tmp ${paths.current}`,
  ]
  const record = [
    // A second rollback should not ping-pong back to the release just left.
    `rm -f ${previousReleasePath(paths.base)}`,
    'echo "rolled back to $TS_CLOUD_RB_ID"',
  ]
  const prepare = [
    ...buildRollbackTarget(paths, options.to),
    ...(options.background ? buildRollbackBackground(options.background, systemd) : []),
    ...buildRelinkSharedPaths(paths, '"$TS_CLOUD_RB_TARGET"'),
  ]

  if (!options.unitBase) return [...prepare, ...linkTarget, ...record]

  const unitBase = options.unitBase
  const target = `${unitBase}@\${TS_CLOUD_RB_ID}.service`
  const switchRelease = (runtime: 'templated' | 'legacy' | 'static') => {
    const restart = runtime === 'legacy' ? `systemctl restart ${unitBase}.service` : 'true'
    if (!options.background) return [...linkTarget, ...record, ...(runtime === 'legacy' ? [restart] : [])]
    return [
      'if ! ts_cloud_rb_drain; then',
      ...(runtime === 'templated' ? [`  systemctl stop "${target}" || true`] : []),
      '  ts_cloud_rb_background "$TS_CLOUD_BG_OLD" || echo "Failed to restore the previous background services" >&2',
      '  exit 1',
      'fi',
      `if ! { ${linkTarget.join(' && ')} && ${restart} && ts_cloud_rb_background "$TS_CLOUD_BG_NEW"; }; then`,
      '  echo "Rollback failed; restoring the previous release and its background services" >&2',
      ...(runtime === 'templated' ? [`  systemctl stop "${target}" || true`] : []),
      '  ts_cloud_rb_drain || { echo "Failed to drain the rollback background services" >&2; exit 1; }',
      `  ln -sfn "$TS_CLOUD_CURRENT" ${paths.current}.tmp && mv -Tf ${paths.current}.tmp ${paths.current} || exit 1`,
      `  ${restart} || echo "Failed to restart the previous release" >&2`,
      '  ts_cloud_rb_background "$TS_CLOUD_BG_OLD" || echo "Failed to restore the previous background services" >&2',
      '  exit 1',
      'fi',
      ...record,
    ]
  }
  return [
    ...prepare,
    `if [ -f ${systemd}/${unitBase}@.service ]; then`,
    `  systemctl start "${target}"`,
    `  for TS_CLOUD_I in $(seq 1 ${gate}); do sleep 1; systemctl is-active --quiet "${target}" || { echo "the release rolled back to, $TS_CLOUD_RB_ID, did not stay up; the current release keeps serving" >&2; journalctl -u "${target}" -n 30 --no-pager >&2 || true; systemctl stop "${target}" 2>/dev/null || true; exit 1; }; done`,
    ...switchRelease('templated').map(line => `  ${line}`),
    `  systemctl enable "${target}" 2>/dev/null || true`,
    `  systemctl list-units --plain --no-legend --type=service "${unitBase}@*.service" 2>/dev/null | awk '{print $1}' | { grep -v "^${unitBase}@\${TS_CLOUD_RB_ID}.service\$" || true; } | while read -r TS_CLOUD_U; do systemctl stop "$TS_CLOUD_U" 2>/dev/null || true; systemctl disable "$TS_CLOUD_U" 2>/dev/null || true; done`,
    `  ${buildDisableStaleInstances(unitBase, target)}`,
    `elif [ -f ${systemd}/${unitBase}.service ]; then`,
    ...switchRelease('legacy').map(line => `  ${line}`),
    'else',
    ...switchRelease('static').map(line => `  ${line}`),
    'fi',
  ]
}

export interface PruneReleasesOptions {
  /**
   * Systemd template base (e.g. `smakelo-api` for `smakelo-api@<id>.service`).
   * When set, pruning also retires stale failed templated systemd instances
   * whose release directory has been pruned and superseded by a confirmed
   * running current release (stacksjs/ts-cloud#278, stacksjs/stacks#3702).
   */
  unitBase?: string
}

/**
 * Retire stale failed templated systemd instances (`<unitBase>@<id>.service`)
 * belonging to pruned, superseded releases without masking active, enabled,
 * current, rollback, retained, or unrelated units, and without touching
 * systemd journal evidence.
 *
 * Only calls `systemctl reset-failed -- <unit>` when ALL of these hold:
 *  1. `current` resolves inside `releases/` and `<unitBase>@<currentId>.service`
 *     is confirmed `ActiveState=active`, `SubState=running`, `MainPID > 0`.
 *  2. The candidate unit matches `<unitBase>@<releaseId>.service` (never the
 *     bare template or another family), is `ActiveState=failed`,
 *     `UnitFileState=disabled`, and `MainPID=0`.
 *  3. `<releaseId>` is neither `current`, nor `.ts-cloud/previous-release`, nor
 *     any retained entry under `releases/`, and its `WorkingDirectory` matches
 *     `<site>/releases/<releaseId>`.
 */
export function buildRetireSupersededFailedInstances(paths: ReleasePaths, unitBase: string): string[] {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(unitBase))
    throw new Error('Invalid systemd unit base')
  const prevFile = previousReleasePath(paths.base)
  return [
    'if command -v systemctl >/dev/null 2>&1; then',
    `  TS_CLOUD_CURRENT=$(readlink -f ${paths.current} 2>/dev/null || true)`,
    `  TS_CLOUD_RELEASES_REAL=$(readlink -f ${paths.releases} 2>/dev/null || echo ${paths.releases})`,
    '  if [ -n "$TS_CLOUD_CURRENT" ] && [ -d "$TS_CLOUD_CURRENT" ]; then',
    `    case "$TS_CLOUD_CURRENT" in`,
    `      "${paths.releases}/"*|"$TS_CLOUD_RELEASES_REAL/"*)`,
    '        TS_CLOUD_CURRENT_ID=$(basename "$TS_CLOUD_CURRENT")',
    `        TS_CLOUD_ACTIVE_UNIT="${unitBase}@\${TS_CLOUD_CURRENT_ID}.service"`,
    '        TS_CLOUD_ACTIVE_STATE=""',
    '        TS_CLOUD_ACTIVE_SUB=""',
    '        TS_CLOUD_ACTIVE_PID=""',
    '        while IFS="=" read -r TS_CLOUD_K TS_CLOUD_V; do',
    '          case "$TS_CLOUD_K" in',
    '            ActiveState) TS_CLOUD_ACTIVE_STATE="$TS_CLOUD_V" ;;',
    '            SubState) TS_CLOUD_ACTIVE_SUB="$TS_CLOUD_V" ;;',
    '            MainPID) TS_CLOUD_ACTIVE_PID="$TS_CLOUD_V" ;;',
    '          esac',
    '        done < <(systemctl show -p ActiveState -p SubState -p MainPID -- "$TS_CLOUD_ACTIVE_UNIT" 2>/dev/null || true)',
    '        TS_CLOUD_ACTIVE_OK=0',
    '        case "$TS_CLOUD_ACTIVE_PID" in',
    '          ""|*[!0-9]*) ;;',
    '          *) if [ "$TS_CLOUD_ACTIVE_STATE" = "active" ] && [ "$TS_CLOUD_ACTIVE_SUB" = "running" ] && [ "$TS_CLOUD_ACTIVE_PID" -gt 0 ]; then TS_CLOUD_ACTIVE_OK=1; fi ;;',
    '        esac',
    '        if [ "$TS_CLOUD_ACTIVE_OK" -eq 1 ]; then',
    '          TS_CLOUD_PREV_ID=""',
    `          if [ -f ${prevFile} ]; then TS_CLOUD_PREV_ID=$(tr -d '[:space:]' < ${prevFile} 2>/dev/null || true); fi`,
    '          while read -r TS_CLOUD_U _; do',
    '            [ -n "$TS_CLOUD_U" ] || continue',
    '            case "$TS_CLOUD_U" in',
    `              "${unitBase}@.service") continue ;;`,
    `              "${unitBase}@"*.service) ;;`,
    '              *) continue ;;',
    '            esac',
    `            TS_CLOUD_CAND_ID="\${TS_CLOUD_U#${unitBase}@}"`,
    '            TS_CLOUD_CAND_ID="${TS_CLOUD_CAND_ID%.service}"',
    '            case "$TS_CLOUD_CAND_ID" in ""|*/*) continue ;; esac',
    '            [ "$TS_CLOUD_CAND_ID" != "$TS_CLOUD_CURRENT_ID" ] || continue',
    '            [ -z "$TS_CLOUD_PREV_ID" ] || [ "$TS_CLOUD_CAND_ID" != "$TS_CLOUD_PREV_ID" ] || continue',
    `            [ ! -e "${paths.releases}/$TS_CLOUD_CAND_ID" ] && [ ! -L "${paths.releases}/$TS_CLOUD_CAND_ID" ] || continue`,
    '            [ ! -e "$TS_CLOUD_RELEASES_REAL/$TS_CLOUD_CAND_ID" ] && [ ! -L "$TS_CLOUD_RELEASES_REAL/$TS_CLOUD_CAND_ID" ] || continue',
    '            TS_CLOUD_ST=""',
    '            TS_CLOUD_UFS=""',
    '            TS_CLOUD_PID=""',
    '            TS_CLOUD_WD=""',
    '            while IFS="=" read -r TS_CLOUD_K TS_CLOUD_V; do',
    '              case "$TS_CLOUD_K" in',
    '                ActiveState) TS_CLOUD_ST="$TS_CLOUD_V" ;;',
    '                UnitFileState) TS_CLOUD_UFS="$TS_CLOUD_V" ;;',
    '                MainPID) TS_CLOUD_PID="$TS_CLOUD_V" ;;',
    '                WorkingDirectory) TS_CLOUD_WD="${TS_CLOUD_V%/}" ;;',
    '              esac',
    '            done < <(systemctl show -p ActiveState -p UnitFileState -p MainPID -p WorkingDirectory -- "$TS_CLOUD_U" 2>/dev/null || true)',
    '            [ "$TS_CLOUD_ST" = "failed" ] || continue',
    '            [ "$TS_CLOUD_UFS" = "disabled" ] || continue',
    '            [ "$TS_CLOUD_PID" = "0" ] || continue',
    `            if [ "$TS_CLOUD_WD" = "${paths.releases}/$TS_CLOUD_CAND_ID" ] || [ "$TS_CLOUD_WD" = "$TS_CLOUD_RELEASES_REAL/$TS_CLOUD_CAND_ID" ]; then`,
    '              systemctl reset-failed -- "$TS_CLOUD_U" 2>/dev/null || true',
    '            fi',
    `          done < <(systemctl list-units --plain --no-legend --no-pager --type=service --state=failed -- "${unitBase}@*.service" 2>/dev/null || true)`,
    '        fi',
    '        ;;',
    '    esac',
    '  fi',
    'fi',
  ]
}

/**
 * Remove all but the newest `keep` releases (by mtime). The live release and
 * the one a rollback goes to ({@link previousReleasePath}) always stay, even
 * when they are not among the newest: after a rollback, the release that was
 * rolled back FROM is newer than both. The live commit's other folder is not
 * counted: {@link buildRemoveTwinRelease} removes it once it is out of use.
 *
 * When `options.unitBase` is given (templated zero-downtime sites), also
 * retires stale failed systemd instances belonging to pruned releases via
 * {@link buildRetireSupersededFailedInstances}.
 */
export function buildPruneReleases(
  paths: ReleasePaths,
  keep: number = DEFAULT_KEEP_RELEASES,
  options: PruneReleasesOptions = {},
): string[] {
  const n = Math.max(1, keep)
  return [
    // Never delete whatever `current` resolves to, even if an older release's
    // mtime got bumped - losing the live release would take the site down.
    `TS_CLOUD_CURRENT=$(readlink -f ${paths.current} 2>/dev/null || true)`,
    // Nor the release a rollback would go to, which a small `keep` can age out.
    `TS_CLOUD_PREVIOUS=$(cat ${previousReleasePath(paths.base)} 2>/dev/null || true)`,
    // ls -1dt: dirs newest-first; keep the newest N; delete the rest except those two.
    `ls -1dt ${paths.releases}/*/ 2>/dev/null | sed 's#/$##' | { grep -Fxv -- "\${TS_CLOUD_TWIN:-}" || true; } | tail -n +${n + 1} | while read -r TS_CLOUD_OLD; do`,
    '  [ "$(readlink -f "$TS_CLOUD_OLD")" = "$TS_CLOUD_CURRENT" ] || [ "$(basename "$TS_CLOUD_OLD")" = "$TS_CLOUD_PREVIOUS" ] || rm -rf "$TS_CLOUD_OLD"',
    'done',
    ...(options.unitBase ? buildRetireSupersededFailedInstances(paths, options.unitBase) : []),
  ]
}

/** Owner marker recording which project a site's base dir belongs to. */
export function siteOwnerPath(base: string): string {
  return `${deployMetaDir(base)}/owner`
}

/**
 * Guard a site's base dir against cross-project deploys on a shared box
 * (`attachTo`): the first deploy stamps `<base>/.ts-cloud/owner` with the
 * project slug; a later deploy whose slug differs fails loudly instead of
 * silently overwriting another tenant's releases. Two projects can only trip
 * this by deriving the same site key (e.g. both claiming the same domain),
 * which is a config conflict the operator must resolve — not one deploys
 * should paper over. Emitted before anything mutates the dir.
 */
export function buildSiteOwnerGuard(base: string, slug: string): string[] {
  const owner = siteOwnerPath(base)
  return [
    `if [ -f "${owner}" ]; then`,
    `  TS_CLOUD_OWNER=$(cat "${owner}")`,
    `  if [ "$TS_CLOUD_OWNER" != "${slug}" ]; then`,
    `    echo "[ts-cloud] REFUSING deploy: ${base} belongs to project '$TS_CLOUD_OWNER', not '${slug}'. Another project on this box derives the same site key — give one of them a distinct site name/domain, or remove ${owner} to transfer ownership." >&2`,
    '    exit 1',
    '  fi',
    'else',
    `  mkdir -p "$(dirname "${owner}")"`,
    `  printf '%s\\n' "${slug}" > "${owner}"`,
    'fi',
  ]
}

export interface DeployHistoryOptions {
  /** This deploy's release id. */
  releaseId: string
  /** Commit SHA being deployed (recorded in the history line). */
  commit?: string
  /** Branch being deployed. */
  branch?: string
  /** Per-deploy logs to retain. @default {@link DEFAULT_KEEP_DEPLOY_LOGS} */
  keepLogs?: number
}

/**
 * Header lines that record deployment history + capture per-deploy output
 * (Forge's deployment log). Emitted near the top of the deploy script: it tees
 * all stdout/stderr to `<base>/.ts-cloud/deploys/<releaseId>.log` and has
 * {@link buildDeployExitHandler} append a
 * `<ts>\t<releaseId>\t<commit>\t<status>\trc=<code>` line to
 * `<base>/.ts-cloud/deploy-history.log`, so successful, failed and stopped
 * deploys are all recorded. Requires bash (the deploy script already uses
 * `set -euo pipefail`).
 */
export function buildDeployHistoryHeader(base: string, options: DeployHistoryOptions): string[] {
  const meta = deployMetaDir(base)
  const log = deployLogPath(base, options.releaseId)
  const history = deployHistoryPath(base)
  const keepLogs = Math.max(1, options.keepLogs ?? DEFAULT_KEEP_DEPLOY_LOGS)
  const commit = options.commit || ''
  const branch = options.branch || ''
  return [
    `mkdir -p ${meta}/deploys`,
    // Tee every line to the per-deploy log while still streaming to the driver.
    `exec > >(tee -a ${log}) 2>&1`,
    `echo "[ts-cloud] deploy ${options.releaseId} commit=${commit} branch=${branch} starting $(date -u +%Y-%m-%dT%H:%M:%SZ)"`,
    // Called by the exit handler, which sets TS_CLOUD_RC.
    'ts_cloud_record_deploy() {',
    '  if [ "$TS_CLOUD_RC" -eq 0 ]; then TS_CLOUD_ST=success; else TS_CLOUD_ST=failed; fi',
    `  printf '%s\\t%s\\t%s\\t%s\\trc=%s\\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "\${TS_CLOUD_RELEASE_ID:-${options.releaseId}}" "${commit}" "$TS_CLOUD_ST" "$TS_CLOUD_RC" >> ${history}`,
    '}',
    ...buildDeployExitHandler(),
    // Keep only the most recent N per-deploy logs.
    `ls -1t ${meta}/deploys/*.log 2>/dev/null | tail -n +${keepLogs + 1} | while read -r TS_CLOUD_OLDLOG; do rm -f "$TS_CLOUD_OLDLOG"; done`,
  ]
}

/**
 * One line that disables every enabled instance of `<unitBase>@.service`
 * except `keep`, so only the live release starts at boot.
 *
 * An enabled instance is a symlink in a `*.wants` directory, not a unit file,
 * so `systemctl list-unit-files "<base>@*.service"` never lists one: it prints
 * the template alone. The sweep that used that listing disabled nothing, and
 * an instance that was enabled but not running when a later deploy cut over
 * (a failed or interrupted deploy leaves one) stayed enabled after its release
 * directory was pruned. At the next boot systemd started it, it could not read
 * its environment file, and `Restart=always` retried it every few seconds.
 *
 * Reads the symlinks instead. `keep` may contain a shell expansion. `find` and
 * `grep` are each guarded: under `set -euo pipefail` a missing directory or an
 * empty match would otherwise fail a deploy whose release is already live.
 * `systemdDir` exists so a test can point the sweep at a scratch tree.
 */
export function buildDisableStaleInstances(unitBase: string, keep: string, systemdDir: string = '/etc/systemd/system'): string {
  return `{ find ${systemdDir} -mindepth 2 -maxdepth 2 -path '*.wants/*' -name "${unitBase}@*.service" 2>/dev/null || true; } | sed 's|.*/||' | sort -u | { grep -Fxv -- "${keep}" || true; } | while read -r TS_CLOUD_U; do systemctl disable "$TS_CLOUD_U" 2>/dev/null || true; done`
}
