/**
 * JMComic tools: download albums, export favorites, convert image folders to PDF.
 *
 * All network and image work happens in the bundled Python helper. The
 * `jmcomic` package itself is vendored into `python/vendor`, so no global
 * install is required; only its third-party dependencies (PyYAML,
 * pycryptodome, curl-cffi) have to be importable by whichever interpreter runs
 * the helper. Credentials are read from JM_USERNAME and JM_PASSWORD and are
 * never stored by this plugin.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineTool } from './lib/define-tool.js'
import { effectiveCredentials } from './lib/credentials.js'
import { createHandler, ROUTE_PREFIX } from './lib/settings-api.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const HELPER = join(HERE, 'python', 'jm_helper.py')

export const name = 'jmcomic-tools'
export const inject = ['tools']

/**
 * Settings come from the environment rather than a Cordis `Config` schema: the
 * schemastery runtime that validates `Config` is not resolvable from a plugin's
 * own directory, and an unresolvable schema fails activation.
 */
const SETTINGS = {
  pythonPath: process.env.JM_PYTHON || '',
  defaultDownloadDir: process.env.JM_DOWNLOAD_DIR || '',
  loginTimeoutSeconds: Number(process.env.JM_LOGIN_TIMEOUT || 60),
}

/** Interpreter candidates, in the order they are probed. */
const PYTHON_CANDIDATES = [
  process.env.JM_PYTHON,
  // The DSH runtime's own Python comes first: it is guaranteed to exist wherever
  // the plugin runs, and the helper can fill in any missing dependency itself.
  join(process.env.USERPROFILE || '', '.dsh', 'dsh-runtimes', 'dsh-primary-runtime',
    'dependencies', 'python', 'python.exe'),
  'python',
  'python3',
].filter(Boolean)

let resolvedPython = null

/**
 * Drop the cached interpreter so the next call probes again.
 *
 * The cache is module-level, so a hot reload that changes `pythonPath` would
 * otherwise keep using the interpreter chosen by the previous generation.
 */
export function resetPythonCache() {
  resolvedPython = null
}

function probePython(candidate) {
  return new Promise((done) => {
    let child
    try {
      child = spawn(candidate, [HELPER, 'doctor'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      })
    } catch {
      done(null)
      return
    }
    let out = ''
    const timer = setTimeout(() => {
      child.kill()
      done(null)
    }, 20000)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { out += chunk })
    child.on('error', () => {
      clearTimeout(timer)
      done(null)
    })
    child.on('close', () => {
      clearTimeout(timer)
      const line = out.split('\n').reverse().find(l => l.trim().startsWith('{'))
      if (!line) {
        done(null)
        return
      }
      try {
        const report = JSON.parse(line)
        // `doctor` emits one result object whose fields sit at the top level.
        done(report.ready ? { candidate, report } : null)
      } catch {
        done(null)
      }
    })
  })
}

/**
 * Pick the first interpreter whose dependencies are importable.
 *
 * The plugin does not install into the host runtime's own site-packages: that
 * directory is not writable from a plugin, and writing there would modify the
 * host installation. An interpreter that already has the dependencies wins; the
 * DSH runtime's bundled Python is only used when the helper can vendor what it
 * needs into the plugin directory.
 */
async function resolvePython() {
  if (resolvedPython) return resolvedPython
  if (SETTINGS.pythonPath) {
    resolvedPython = SETTINGS.pythonPath
    return resolvedPython
  }
  const seen = new Set()
  for (const candidate of PYTHON_CANDIDATES) {
    if (!candidate || seen.has(candidate)) continue
    seen.add(candidate)
    const hit = await probePython(candidate)
    if (hit) {
      resolvedPython = hit.candidate
      return resolvedPython
    }
  }
  throw new Error(
    '找不到可用的 Python 解释器：需要能 import jmcomic 及其依赖（PyYAML、pycryptodome、curl-cffi）。'
    + '请先执行 pip install PyYAML pycryptodome curl-cffi，或用环境变量 JM_PYTHON 指定解释器路径。',
  )
}

/** Run the helper and collect its JSON lines. */
function runHelper(config, argv, signal, timeoutMs) {
  // The account saved in the settings page wins over the process environment,
  // so a change there applies to the next call without a reinstall.
  const stored = effectiveCredentials()
  const env = {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
  }
  if (stored.username) env.JM_USERNAME = stored.username
  if (stored.password) env.JM_PASSWORD = stored.password

  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(config.pythonPath || 'python', [HELPER, ...argv], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env,
    })

    const events = []
    let stderr = ''
    let stdoutBuf = ''
    let settled = false

    const timer = timeoutMs > 0
      ? setTimeout(() => {
        if (settled) return
        settled = true
        child.kill()
        rejectPromise(new Error(`helper timed out after ${Math.round(timeoutMs / 1000)}s`))
      }, timeoutMs)
      : null

    const onAbort = () => {
      if (settled) return
      settled = true
      child.kill()
      rejectPromise(new Error('cancelled'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    const finish = (error) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (error) {
        rejectPromise(error)
        return
      }
      const result = [...events].reverse().find(e => e.type === 'result')
      const failure = [...events].reverse().find(e => e.type === 'error')
      if (failure) {
        rejectPromise(new Error(failure.message || 'helper failed'))
        return
      }
      resolvePromise({ events, result: result ?? null })
    }

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk
      let index = stdoutBuf.indexOf('\n')
      while (index >= 0) {
        const line = stdoutBuf.slice(0, index).trim()
        stdoutBuf = stdoutBuf.slice(index + 1)
        if (line.startsWith('{')) {
          try {
            events.push(JSON.parse(line))
          } catch {
            // A partial or non-JSON line is progress noise; ignore it.
          }
        }
        index = stdoutBuf.indexOf('\n')
      }
    })

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { stderr += chunk })

    child.on('error', err => finish(err))
    child.on('close', (code) => {
      if (code !== 0 && events.every(e => e.type !== 'error')) {
        finish(new Error(stderr.trim() || `helper exited with code ${code}`))
        return
      }
      finish(null)
    })
  })
}

function resolveDir(settings, requested) {
  const target = requested || settings.defaultDownloadDir
  if (!target) {
    throw new Error('没有指定下载目录，且环境变量 JM_DOWNLOAD_DIR 也未设置')
  }
  return isAbsolute(target) ? target : resolve(process.cwd(), target)
}

/** Coerce a model-supplied value to a trimmed id without a leading "JM". */
function normalizeAlbumId(value) {
  const text = String(value ?? '').trim().replace(/^JM/i, '')
  if (!text) throw new Error('车号为空')
  return text
}

/** Accept a single id, a comma-separated string, or an array of either. */
function normalizeAlbumIds(value) {
  const raw = Array.isArray(value) ? value : [value]
  const ids = []
  for (const item of raw) {
    for (const piece of String(item ?? '').split(',')) {
      const id = piece.trim().replace(/^JM/i, '')
      if (id) ids.push(id)
    }
  }
  if (!ids.length) throw new Error('车号列表为空')
  return ids
}

function summarizeAlbum(album) {
  const state = album.ok ? '完整' : '不完整'
  const parts = [
    `JM${album.albumId}`,
    album.title ? `《${album.title}》` : '',
    `${album.pages ?? 0}/${album.expectedPages ?? '?'} 页`,
    state,
  ].filter(Boolean)
  const pdfs = (album.pdfs ?? []).filter(p => p.pdf)
  if (pdfs.length) parts.push(`PDF：${pdfs.map(p => p.pdf).join('、')}`)
  if (album.error) parts.push(`错误：${album.error}`)
  return parts.join(' | ')
}

function assertHelper() {
  if (!existsSync(HELPER)) {
    throw new Error(`辅助脚本不存在：${HELPER}`)
  }
}

export function apply(ctx, rowConfig) {
  const settings = { ...SETTINGS, ...(rowConfig ?? {}) }
  const timeoutMs = Math.max(0, Number(settings.loginTimeoutSeconds ?? 60)) * 1000

  // A changed interpreter invalidates the cached choice, so a reload that edits
  // pythonPath takes effect instead of reusing the previous generation's pick.
  if (settings.pythonPath && settings.pythonPath !== SETTINGS.pythonPath) {
    SETTINGS.pythonPath = settings.pythonPath
    resetPythonCache()
  }

  // Probing the interpreter costs a subprocess start, so it happens once and
  // only when a tool is actually called.
  const run = async (argv, signal, extraTimeout) => {
    const pythonPath = await resolvePython()
    return runHelper({ pythonPath }, argv, signal, extraTimeout ?? timeoutMs)
  }

  // The settings card talks to these routes. `webServer` is optional: a
  // deployment without an HTTP server still gets the tools, just no card.
  ctx.inject(['webServer'], (scoped) => {
    scoped.effect(
      () => scoped.webServer.register({
        kind: 'prefix',
        path: ROUTE_PREFIX,
        auth: 'required',
        handler: createHandler(),
      }),
      'jmcomic-tools: settings routes',
    )
  })

  ctx.tools.register(defineTool({
    name: 'jm_album_info',
    description: '查询禁漫本子的详情，不下载：标题、作者、章节列表和总页数。',
    parameters: {
      albumId: {
        type: 'string',
        required: true,
        description: '本子车号，带不带 "JM" 前缀都可以。',
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          albumId: { type: 'string' },
          title: { type: 'string' },
          author: { type: 'string' },
          pages: { type: 'number' },
          chapters: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                photoId: { type: 'string' },
                name: { type: 'string' },
              },
            },
          },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: [
          `JM${value.albumId} 《${value.title ?? ''}》`,
          value.author ? `作者：${value.author}` : '',
          `章节：${(value.chapters ?? []).length} 个，共 ${value.pages ?? '?'} 页`,
          ...(value.chapters ?? []).map(c => `  ${c.photoId} ${c.name ?? ''}`.trim()),
        ].filter(Boolean).join('\n'),
      }],
    },
    async execute(args, exec) {
      assertHelper()
      const albumId = normalizeAlbumId(args.albumId)
      const { result } = await run(['info', '--album', albumId], exec.signal)
      return result.album
    },
  }))

  ctx.tools.register(defineTool({
    name: 'jm_download_album',
    description: '把一个或多个禁漫本子下载到指定目录，可选择同时转成 PDF。'
      + '每个章节会单独建子目录，这样多章节的本子不会漏页。',
    parameters: {
      albumIds: {
        type: 'array',
        items: { type: 'string' },
        required: true,
        description: '要下载的本子车号列表。',
      },
      directory: {
        type: 'string',
        description: '目标目录的绝对路径。不填则用环境变量 JM_DOWNLOAD_DIR 的默认值。',
      },
      makePdf: {
        type: 'boolean',
        description: '是否在每个本子文件夹旁生成一个同名 PDF。',
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          downloaded: { type: 'number' },
          failed: { type: 'number' },
          summary: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.summary }],
    },
    async execute(args, exec) {
      assertHelper()
      const dir = resolveDir(settings, args.directory)
      const ids = normalizeAlbumIds(args.albumIds)

      const argv = ['download', '--albums', ids.join(','), '--dir', dir]
      if (args.makePdf) argv.push('--pdf')

      const { result } = await run(argv, exec.signal, 0)
      const albums = result.albums ?? []
      const ok = albums.filter(a => a.ok)
      const failed = albums.filter(a => !a.ok)
      const lines = albums.map(a => `- ${summarizeAlbum(a)}`)
      return {
        downloaded: ok.length,
        failed: failed.length,
        summary: [
          `成功 ${ok.length} 个，不完整 ${failed.length} 个`,
          `目录：${dir}`,
          ...lines,
        ].join('\n'),
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'jm_list_favorites',
    description: '列出已登录账号收藏夹里的本子车号，以及自定义分类文件夹。',
    parameters: {
      category: {
        type: 'string',
        description: '分类文件夹 ID（来自上一次列表结果）。不填则查默认分类。',
      },
      limit: {
        type: 'number',
        description: '最多列出多少个本子。',
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          count: { type: 'number' },
          albumIds: { type: 'array', items: { type: 'string' } },
          categories: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
              },
            },
          },
          summary: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.summary }],
    },
    async execute(args, exec) {
      assertHelper()
      // Listing favorites reads the remote list only; no directory is written,
      // so `--dir` is not passed.
      const argv = ['favorites']
      if (args.category != null && String(args.category).trim()) {
        argv.push('--category', String(args.category).trim())
      }
      const limit = Number(args.limit)
      if (Number.isFinite(limit) && limit > 0) argv.push('--limit', String(Math.floor(limit)))

      const { result } = await run(argv, exec.signal, 0)
      const ids = result.albumIds ?? []
      let categories = []
      try {
        const folders = await run(['folders'], exec.signal)
        categories = folders.result?.folders ?? []
      } catch {
        // Categories are a convenience; the id list still answers the call.
      }
      const categoryText = categories.length
        ? `\n分类：${categories.map(c => `${c.name}（ID ${c.id}）`).join('、')}`
        : ''
      return {
        count: ids.length,
        albumIds: ids,
        categories,
        summary: `共 ${ids.length} 个本子：${ids.join('、')}${categoryText}`,
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'jm_download_favorites',
    description: '把已登录账号收藏夹里的全部本子下载到指定目录，可选择同时转成 PDF。'
      + '已经下载过的本子会跳过。',
    parameters: {
      directory: {
        type: 'string',
        description: '目标目录的绝对路径。不填则用环境变量 JM_DOWNLOAD_DIR 的默认值。',
      },
      category: {
        type: 'string',
        description: '分类文件夹 ID。不填则下载默认分类。',
      },
      limit: {
        type: 'number',
        description: '只下载前 N 个收藏。',
      },
      makePdf: {
        type: 'boolean',
        description: '是否每个本子都生成 PDF。',
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          total: { type: 'number' },
          downloaded: { type: 'number' },
          failed: { type: 'number' },
          failedIds: { type: 'array', items: { type: 'string' } },
          summary: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.summary }],
    },
    async execute(args, exec) {
      assertHelper()
      const dir = resolveDir(settings, args.directory)
      const argv = ['favorites-download', '--dir', dir]
      if (args.category != null && String(args.category).trim()) {
        argv.push('--category', String(args.category).trim())
      }
      const limit = Number(args.limit)
      if (Number.isFinite(limit) && limit > 0) argv.push('--limit', String(Math.floor(limit)))
      if (args.makePdf) argv.push('--pdf')

      const { result } = await run(argv, exec.signal, 0)
      const albums = result.albums ?? []
      const failed = albums.filter(a => !a.ok)
      const head = `已下载 ${result.ok ?? 0}/${result.total ?? 0} 个到 ${dir}`
      const failedText = failed.length
        ? `\n失败：${failed.map(a => `JM${a.albumId}（${a.error ?? '不完整'}）`).join('、')}`
        : ''
      return {
        total: result.total ?? 0,
        downloaded: result.ok ?? 0,
        failed: failed.length,
        failedIds: failed.map(a => String(a.albumId)),
        summary: head + failedText,
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'jm_to_pdf',
    description: '把已有的图片文件夹，或某个目录下的每个子文件夹，各转成一个 PDF。'
      + '已经有 PDF 的文件夹会跳过。',
    parameters: {
      directory: {
        type: 'string',
        required: true,
        description: '要转换的本子文件夹；当 recursive 为 true 时则是父目录。',
      },
      recursive: {
        type: 'boolean',
        description: '把 directory 当作父目录，逐个转换它的子文件夹。',
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          converted: { type: 'number' },
          skipped: { type: 'number' },
          failed: { type: 'number' },
          summary: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.summary }],
    },
    async execute(args, exec) {
      assertHelper()
      const dir = resolveDir(settings, args.directory)
      const argv = ['pdf', '--dir', dir]
      if (args.recursive) argv.push('--recursive')

      const { result } = await run(argv, exec.signal, 0)
      const pdfs = result.pdfs ?? []
      const converted = pdfs.filter(p => p.pdf && !p.skipped)
      const skipped = pdfs.filter(p => p.skipped)
      const failed = pdfs.filter(p => !p.pdf)
      const lines = converted
        .slice(0, 40)
        .map(p => `- ${p.folder}：${p.pages ?? '?'} 页，${((p.bytes ?? 0) / 1048576).toFixed(1)} MB`)
      return {
        converted: converted.length,
        skipped: skipped.length,
        failed: failed.length,
        summary: [
          `转换 ${converted.length} 个，跳过 ${skipped.length} 个，失败 ${failed.length} 个`,
          ...lines,
          failed.length ? `失败：${failed.map(p => p.folder).join('、')}` : '',
        ].filter(Boolean).join('\n'),
      }
    },
  }))
}
