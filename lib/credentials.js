/**
 * Credential storage for the JMComic tools plugin.
 *
 * The account is kept in `~/.dsh/jmcomic-tools.json` rather than in the
 * profile's Cordis config: the plugin does not declare a Cordis `Config`
 * schema (its validation runtime cannot be resolved from a plugin directory),
 * and this file is the plugin's own data, not a composition setting.
 *
 * The file is written atomically and restricted to the current OS user where
 * the platform supports it. Credentials are read on every helper call, so a
 * change saved in the settings page takes effect without reinstalling.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const FILE_NAME = 'jmcomic-tools.json'

export function storePath() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, FILE_NAME)
}

function emptyStore() {
  return { username: '', password: '' }
}

export function readStore() {
  const file = storePath()
  try {
    if (!existsSync(file)) return emptyStore()
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return {
      username: typeof parsed.username === 'string' ? parsed.username : '',
      password: typeof parsed.password === 'string' ? parsed.password : '',
    }
  } catch {
    // A corrupt or unreadable store reads as "not configured" instead of
    // failing every download.
    return emptyStore()
  }
}

export function writeStore(username, password) {
  const file = storePath()
  const dir = dirname(file)
  mkdirSync(dir, { recursive: true })
  const payload = JSON.stringify({
    username: String(username ?? ''),
    password: String(password ?? ''),
  }, null, 2)
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, payload, 'utf8')
  try {
    chmodSync(tmp, 0o600)
  } catch {
    // Windows has no POSIX mode bits; the write already succeeded.
  }
  renameSync(tmp, file)
  return { file, ...readStore() }
}

/** The account the helper should use, falling back to the environment. */
export function effectiveCredentials() {
  const stored = readStore()
  const username = stored.username || process.env.JM_USERNAME || ''
  const password = stored.password || process.env.JM_PASSWORD || ''
  return { username, password, source: stored.username && stored.password ? 'store' : 'env' }
}
