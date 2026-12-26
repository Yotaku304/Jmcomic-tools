#!/usr/bin/env python3
"""JMComic helper for the DSH jmcomic-tools plugin.

Subcommands:
  info       --album <id>
  download   --albums <id,id> --dir <path> [--pdf]
  favorites  --dir <path> [--category <fid>] [--limit N] [--pdf]
  pdf        --dir <path> [--recursive]

Credentials come from the environment (JM_USERNAME / JM_PASSWORD); they are
never written to disk by this script.

Progress and the final result are emitted as JSON lines on stdout so the Host
side can parse them without scraping human-oriented log output.
"""

import argparse
import json
import os
import re
import subprocess
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
VENDOR = os.path.join(HERE, 'vendor')

# The plugin ships jmcomic in `python/vendor`, so a host with no site-packages
# install still works. It goes first on the path so the bundled copy wins over
# any stale global install; a user-installed newer version is not consulted.
if os.path.isdir(VENDOR) and VENDOR not in sys.path:
    sys.path.insert(0, VENDOR)

WEBP_EXT = ('.webp', '.jpg', '.jpeg', '.png')

# Everything jmcomic imports. Pillow is the only one a DSH runtime usually ships;
# the rest are fetched into `vendor` on first use when they are missing.
REQUIRED_MODULES = (
    ('jmcomic', 'jmcomic'),
    ('PIL', 'Pillow'),
    ('yaml', 'PyYAML'),
    ('Crypto', 'pycryptodome'),
    ('curl_cffi', 'curl-cffi'),
    ('cffi', 'cffi'),
    ('pycparser', 'pycparser'),
    ('certifi', 'certifi'),
)

# Rule with a per-chapter directory: multi-chapter albums reuse image names
# (00001.webp in every chapter), so a single album-level directory makes the
# later chapters collide with the first one and get silently skipped.
# `{Poname}` is the chapter name with author/group tags stripped, which keeps the
# folder name short; a chapter without a name still yields a stable "N-" prefix.
DIR_RULE = 'Bd / JM{Aid}-{Aoname} / {Pindex}-{Poname}'

MAX_ATTEMPTS = 5
RETRY_SLEEP = 3.0


def emit(**event):
    print(json.dumps(event, ensure_ascii=False), flush=True)


def log(msg):
    emit(type='log', message=redact(str(msg)))


def redact(text):
    """Strip credential values out of text bound for the session log.

    Error messages and tracebacks can echo a config mapping that carries the
    account credentials. The helper never prints them on purpose, but a
    dependency's exception might, and everything the helper emits is recorded in
    the session.
    """
    if not text:
        return text
    cleaned = text
    for secret in (os.environ.get('JM_PASSWORD'), os.environ.get('JM_USERNAME')):
        if secret and len(secret) >= 3:
            cleaned = cleaned.replace(secret, '***')
    return cleaned


def missing_modules():
    import importlib.util

    missing = []
    for module, package in REQUIRED_MODULES:
        try:
            if importlib.util.find_spec(module) is None:
                missing.append((module, package))
        except (ImportError, ValueError):
            missing.append((module, package))
    return missing


def install_dependencies(packages):
    """Fetch the wheels into the plugin's own vendor directory.

    `pip install --target` is avoided on purpose: it unpacks through the host's
    temp directory, which is not writable from a plugin on Windows. Downloading
    wheels first and unpacking them with `zipfile` needs no temp directory and
    leaves the host Python untouched. `pip download` resolves wheels for the
    running interpreter's platform, so the result matches this machine.
    """
    import shutil
    import tempfile
    import zipfile

    target = os.path.join(HERE, 'vendor')
    os.makedirs(target, exist_ok=True)

    staging = tempfile.mkdtemp(prefix='jm-wheels-', dir=target)
    try:
        argv = [
            sys.executable, '-m', 'pip', 'download',
            '--dest', staging,
            '--only-binary', ':all:',
            '--disable-pip-version-check',
            '--no-input',
            '--timeout', '60',
            '--retries', '3',
            *packages,
        ]
        log('正在下载依赖：' + ' '.join(packages))
        proc = subprocess.run(
            argv, capture_output=True, text=True, encoding='utf-8', errors='replace',
        )
        wheels = [
            os.path.join(staging, name)
            for name in os.listdir(staging)
            if name.endswith('.whl')
        ]
        if proc.returncode != 0 and not wheels:
            detail = (proc.stderr or proc.stdout or '').strip().splitlines()
            raise RuntimeError('依赖下载失败：' + ' / '.join(detail[-6:]))

        for wheel in wheels:
            with zipfile.ZipFile(wheel) as archive:
                archive.extractall(target)
            log('已解压 ' + os.path.basename(wheel))
    finally:
        shutil.rmtree(staging, ignore_errors=True)

    if target not in sys.path:
        sys.path.insert(0, target)


def ensure_dependencies():
    """Make the helper's imports available, installing them when needed."""
    missing = missing_modules()
    if not missing:
        return
    packages = [package for _module, package in missing]
    try:
        install_dependencies(packages)
    except Exception as exc:  # noqa: BLE001 - reported to the caller as a result
        raise RuntimeError(
            f'缺少 Python 依赖（{", ".join(packages)}），自动安装失败：{exc}'
            '。请手动执行 pip install ' + ' '.join(packages)
        ) from exc
    still = missing_modules()
    if still:
        names = ', '.join(package for _module, package in still)
        raise RuntimeError(f'依赖安装后仍无法导入：{names}')


def credentials():
    user = os.environ.get('JM_USERNAME') or None
    pwd = os.environ.get('JM_PASSWORD') or None
    if user and pwd:
        return user, pwd
    return None, None


def make_option(base_dir, with_auth=True):
    ensure_dependencies()
    import jmcomic
    from jmcomic import JmOption

    conf = {
        'dir_rule': {'base_dir': base_dir, 'rule': DIR_RULE},
        'client': {'impl': 'api'},
    }
    if with_auth:
        user, pwd = credentials()
        if user and pwd:
            conf['auth'] = {'username': user, 'password': pwd}
    return JmOption.construct(conf)


def new_client(option):
    """Fresh client with an explicit login.

    The API client loses its session between requests often enough that every
    retry rebuilds it; a stale client returns 401 for favorites and 500 for
    album details.
    """
    client = option.new_jm_client()
    user, pwd = credentials()
    if user and pwd:
        client.login(user, pwd)
    return client


def retry(fn, what, attempts=MAX_ATTEMPTS):
    last = None
    for i in range(attempts):
        try:
            return fn()
        except Exception as exc:  # noqa: BLE001 - report the reason to the caller
            last = exc
            log(f'{what}：第 {i + 1}/{attempts} 次尝试失败：{exc}')
            time.sleep(RETRY_SLEEP)
    raise RuntimeError(f'{what} 重试 {attempts} 次后仍失败：{last}')


# --------------------------------------------------------------------------- #
# Album metadata
# --------------------------------------------------------------------------- #

def album_detail(option, album_id):
    def call():
        return new_client(option).get_album_detail(str(album_id))

    return retry(call, f'本子 {album_id} 详情')


def photo_ids(option, album):
    """Every chapter id that may end up as the folder name.

    jmcomic names the directory from the album's own id, but the site
    occasionally reports a chapter id as the album id, so both are accepted
    when matching folders back to the album.
    """
    ids = {str(album.album_id)}
    for photo in album:
        ids.add(str(photo.photo_id))
    return ids


def expected_pages(option, album):
    total = 0
    for photo in album:
        def call(pid=photo.photo_id):
            return new_client(option).get_photo_detail(str(pid), fetch_album=False)

        detail = retry(call, f'章节 {photo.photo_id} 详情')
        total += len(detail)
    return total


# --------------------------------------------------------------------------- #
# Folder discovery
# --------------------------------------------------------------------------- #

def list_dirs(path):
    if not os.path.isdir(path):
        return []
    return sorted(
        d for d in os.listdir(path)
        if os.path.isdir(os.path.join(path, d))
    )


def count_images(path):
    """Count image files under a directory, ignoring bracket glob semantics.

    Paths containing `[` or `]` break globbing, so directory walking is used
    instead of any pattern-based lookup.
    """
    total = 0
    for root, _dirs, files in os.walk(path):
        total += sum(1 for f in files if f.lower().endswith(WEBP_EXT))
    return total


def find_album_dirs(base_dir, ids, claimed):
    found = []
    for name in list_dirs(base_dir):
        if name in claimed:
            continue
        for ident in ids:
            if name.startswith(f'JM{ident}-'):
                found.append(name)
                break
    return found


def claim_album_dirs(base_dir, ids, claimed):
    names = find_album_dirs(base_dir, ids, claimed)
    for name in names:
        claimed.add(name)
    return names


# --------------------------------------------------------------------------- #
# Download
# --------------------------------------------------------------------------- #

def download_one(option, base_dir, album_id, claimed):
    album = album_detail(option, album_id)
    ids = photo_ids(option, album)
    want = expected_pages(option, album)

    # Folders this album already owns before we start. `find_album_dirs` only
    # reports them: claiming here would add them to `claimed`, and the check
    # after each attempt would then see no folders at all and report zero pages
    # for an album that is already complete on disk.
    before = set(find_album_dirs(base_dir, ids, set()))

    last_err = None
    for attempt in range(MAX_ATTEMPTS):
        try:
            import jmcomic
            jmcomic.download_album(str(album_id), option)
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            log(f'本子 {album_id}：第 {attempt + 1} 次尝试出错：{exc}')

        # The downloader swallows per-image exceptions, so success is decided
        # by counting files rather than by the absence of a raised error.
        # Folders seen before this call stay attributable to this album even
        # though `claimed` may already list them from an earlier album.
        names = sorted(set(claim_album_dirs(base_dir, ids, claimed)) | before)
        got = sum(count_images(os.path.join(base_dir, n)) for n in names)
        if want and got >= want:
            return {
                'albumId': str(album_id),
                'title': album.name,
                'chapters': len(album),
                'pages': got,
                'expectedPages': want,
                'folders': names,
                'ok': True,
            }
        log(f'本子 {album_id}：第 {attempt + 1} 次尝试后 {got}/{want} 张')
        time.sleep(RETRY_SLEEP)

    names = sorted(set(claim_album_dirs(base_dir, ids, claimed)) | before)
    got = sum(count_images(os.path.join(base_dir, n)) for n in names)
    return {
        'albumId': str(album_id),
        'title': album.name,
        'chapters': len(album),
        'pages': got,
        'expectedPages': want,
        'folders': names,
        'ok': bool(want) and got >= want,
        'error': str(last_err) if last_err else '下载不完整',
    }


# --------------------------------------------------------------------------- #
# PDF
# --------------------------------------------------------------------------- #

def _chapter_sort_key(name):
    match = re.match(r'^(\d+)', name)
    return (0, int(match.group(1))) if match else (1, name)


def images_of(folder):
    if not os.path.isdir(folder):
        return []
    return sorted(
        os.path.join(folder, f)
        for f in os.listdir(folder)
        if f.lower().endswith(WEBP_EXT)
    )


def images_recursive(folder):
    """Collect a folder's images in reading order.

    Chapter subfolders come first, sorted by their leading number, and the
    folder's own loose images follow. A folder that mixes both is not produced
    by this plugin (each chapter gets its own subdirectory), but when it does
    happen the loose pages belong after the chapters rather than interleaved.
    """
    ordered = []
    chapters = list_dirs(folder)
    if chapters:
        for name in sorted(chapters, key=_chapter_sort_key):
            ordered.extend(images_of(os.path.join(folder, name)))
    ordered.extend(images_of(folder))
    return ordered


def write_pdf(images, pdf_path, resolution=150.0):
    from PIL import Image

    if not images:
        return None
    pages = []
    try:
        for path in images:
            with Image.open(path) as img:
                if img.mode != 'RGB':
                    img = img.convert('RGB')
                pages.append(img.copy())
        pages[0].save(
            pdf_path, 'PDF', resolution=resolution,
            save_all=True, append_images=pages[1:],
        )
    finally:
        for page in pages:
            page.close()
    return os.path.getsize(pdf_path)


def prune_empty_dirs(folder):
    """Remove empty subdirectories left by a chapter whose name was blank.

    A chapter with no name makes the directory rule emit a bare "N-" segment,
    which lands as an empty sibling of the real chapter folder. The walk is
    bottom-up so a nested empty chain (`1-empty/deeper/`) collapses too.
    """
    removed = []
    if not os.path.isdir(folder):
        return removed
    for root, dirs, _files in os.walk(folder, topdown=False):
        for name in dirs:
            path = os.path.join(root, name)
            try:
                if not os.listdir(path):
                    os.rmdir(path)
                    removed.append(os.path.relpath(path, folder))
            except OSError:
                pass
    return removed


def album_to_pdf(base_dir, folder_name):
    folder = os.path.join(base_dir, folder_name)
    pdf_path = folder + '.pdf'
    if os.path.exists(pdf_path) and os.path.getsize(pdf_path) > 0:
        return {'folder': folder_name, 'pdf': pdf_path, 'skipped': True}
    prune_empty_dirs(folder)
    images = images_recursive(folder)
    if not images:
        return {'folder': folder_name, 'pdf': None, 'error': '没有图片'}
    size = write_pdf(images, pdf_path)
    return {
        'folder': folder_name,
        'pdf': pdf_path,
        'pages': len(images),
        'bytes': size,
    }


# --------------------------------------------------------------------------- #
# Favorites
# --------------------------------------------------------------------------- #

def favorite_ids(option, category=None, limit=None):
    """Page through the favorites list, rebuilding the client per page.

    Pagination drops the session (401) frequently, so each page is fetched by a
    freshly logged-in client and retried on failure.
    """
    folder_id = str(category) if category not in (None, '', 'all') else '0'
    ids = []
    seen = set()
    page_no = 1
    total = None

    while True:
        def call(page=page_no):
            client = new_client(option)
            return client.favorite_folder(page=page, folder_id=folder_id)

        page = retry(call, f'收藏夹第 {page_no} 页')
        if total is None:
            total = page.total
            emit(type='favorites_total', total=total)
        page_ids = list(page.iter_id())
        if not page_ids:
            break
        for pid in page_ids:
            pid = str(pid)
            if pid not in seen:
                seen.add(pid)
                ids.append(pid)
        log(f'收藏夹第 {page_no} 页：{len(page_ids)} 个，累计 {len(ids)}/{total}')
        if limit and len(ids) >= limit:
            ids = ids[:limit]
            break
        if total and len(ids) >= total:
            break
        page_no += 1
        time.sleep(0.8)

    return ids


def favorite_folders(option):
    def call():
        return new_client(option).favorite_folder(page=1, folder_id='0')

    page = retry(call, '收藏夹分类')
    return [
        {'id': str(fid), 'name': str(fname)}
        for fid, fname in page.iter_folder_id_name()
    ]


# --------------------------------------------------------------------------- #
# Commands
# --------------------------------------------------------------------------- #

def cmd_info(args):
    option = make_option(args.dir or os.getcwd())
    album = album_detail(option, args.album)
    emit(
        type='result',
        album={
            'albumId': str(album.album_id),
            'title': album.name,
            'author': getattr(album, 'author', None),
            'chapters': [
                {'photoId': str(p.photo_id), 'name': p.name}
                for p in album
            ],
            'pages': expected_pages(option, album),
        },
    )


def cmd_download(args):
    base_dir = os.path.abspath(args.dir)
    os.makedirs(base_dir, exist_ok=True)
    option = make_option(base_dir)

    albums = [a.strip() for a in args.albums.split(',') if a.strip()]
    claimed = set()
    results = []
    for album_id in albums:
        log(f'开始下载本子 {album_id}')
        try:
            result = download_one(option, base_dir, album_id, claimed)
        except Exception as exc:  # noqa: BLE001
            result = {'albumId': album_id, 'ok': False, 'error': str(exc)}
        if args.pdf and result.get('ok'):
            pdfs = [album_to_pdf(base_dir, name) for name in result.get('folders', [])]
            result['pdfs'] = pdfs
        results.append(result)
        emit(type='album_done', **result)

    emit(type='result', albums=results)


def cmd_favorites(args):
    # Listing favorites reads the remote list only, so a working directory is
    # only needed to build the option; nothing is written.
    base_dir = os.path.abspath(args.dir or os.getcwd())
    option = make_option(base_dir)

    ids = favorite_ids(option, category=args.category, limit=args.limit)
    emit(type='result', albumIds=ids, count=len(ids))


def cmd_favorites_download(args):
    base_dir = os.path.abspath(args.dir)
    os.makedirs(base_dir, exist_ok=True)
    option = make_option(base_dir)

    ids = favorite_ids(option, category=args.category, limit=args.limit)
    emit(type='favorites_ids', count=len(ids))

    claimed = set()
    results = []
    for index, album_id in enumerate(ids, 1):
        log(f'[{index}/{len(ids)}] 本子 {album_id}')
        try:
            result = download_one(option, base_dir, album_id, claimed)
        except Exception as exc:  # noqa: BLE001
            result = {'albumId': album_id, 'ok': False, 'error': str(exc)}
        if args.pdf and result.get('ok'):
            result['pdfs'] = [
                album_to_pdf(base_dir, name) for name in result.get('folders', [])
            ]
        results.append(result)
        emit(type='album_done', index=index, total=len(ids), **result)

    ok = sum(1 for r in results if r.get('ok'))
    emit(type='result', total=len(results), ok=ok, albums=results)


def cmd_folders(args):
    option = make_option(args.dir or os.getcwd())
    emit(type='result', folders=favorite_folders(option))


def cmd_pdf(args):
    ensure_dependencies()
    requested = os.path.abspath(args.dir)

    # A missing path is an error, not an empty result: reporting "no images"
    # for a directory that does not exist reads as a successful run.
    if not os.path.isdir(requested):
        raise RuntimeError(f'目录不存在：{requested}')

    base_dir = requested
    targets = []
    if args.recursive:
        targets = list_dirs(base_dir)
        if not targets:
            raise RuntimeError(f'目录下没有子文件夹：{base_dir}')
    else:
        # Treat the argument as one album folder. If it holds subfolders that
        # themselves contain images, converting it as a single album would
        # silently merge several albums into one PDF, so ask for `recursive`.
        name = os.path.basename(base_dir.rstrip('\\/'))
        parent = os.path.dirname(base_dir.rstrip('\\/'))
        sub_albums = [
            d for d in list_dirs(base_dir)
            if images_of(os.path.join(base_dir, d))
        ]
        if len(sub_albums) >= 2:
            raise RuntimeError(
                f'该目录下有 {len(sub_albums)} 个子文件夹含图片，'
                '看起来是多个本子的父目录。请加 recursive=true 逐个转换，'
                '否则会被合并成一个 PDF。'
            )
        if name:
            base_dir = parent
            targets = [name]

    results = []
    for name in targets:
        try:
            results.append(album_to_pdf(base_dir, name))
        except Exception as exc:  # noqa: BLE001
            results.append({'folder': name, 'pdf': None, 'error': str(exc)})
        emit(type='pdf_done', folder=name)

    emit(type='result', pdfs=results)


def cmd_doctor(args):
    """Report dependency state; install anything missing when --install is given."""
    before = missing_modules()
    installed = []
    error = None

    if before and args.install:
        packages = [package for _module, package in before]
        try:
            install_dependencies(packages)
            installed = packages
        except Exception as exc:  # noqa: BLE001
            error = str(exc)

    after = missing_modules()
    emit(
        type='result',
        python=sys.version.split()[0],
        executable=sys.executable,
        vendor=os.path.isdir(VENDOR),
        missingBefore=[{'module': m, 'package': p} for m, p in before],
        installed=installed,
        missing=[{'module': m, 'package': p} for m, p in after],
        ready=not after,
        error=error,
    )


def main():
    parser = argparse.ArgumentParser(description='JMComic helper')
    sub = parser.add_subparsers(dest='command', required=True)

    p_info = sub.add_parser('info')
    p_info.add_argument('--album', required=True)
    p_info.add_argument('--dir', default=None)
    p_info.set_defaults(func=cmd_info)

    p_dl = sub.add_parser('download')
    p_dl.add_argument('--albums', required=True)
    p_dl.add_argument('--dir', required=True)
    p_dl.add_argument('--pdf', action='store_true')
    p_dl.set_defaults(func=cmd_download)

    p_fav = sub.add_parser('favorites')
    # Listing favorites reads the remote list only; no directory is written.
    p_fav.add_argument('--dir', default=None)
    p_fav.add_argument('--category', default=None)
    p_fav.add_argument('--limit', type=int, default=None)
    p_fav.set_defaults(func=cmd_favorites)

    p_fdl = sub.add_parser('favorites-download')
    p_fdl.add_argument('--dir', required=True)
    p_fdl.add_argument('--category', default=None)
    p_fdl.add_argument('--limit', type=int, default=None)
    p_fdl.add_argument('--pdf', action='store_true')
    p_fdl.set_defaults(func=cmd_favorites_download)

    p_folders = sub.add_parser('folders')
    p_folders.add_argument('--dir', default=None)
    p_folders.set_defaults(func=cmd_folders)

    p_pdf = sub.add_parser('pdf')
    p_pdf.add_argument('--dir', required=True)
    p_pdf.add_argument('--recursive', action='store_true')
    p_pdf.set_defaults(func=cmd_pdf)

    p_doctor = sub.add_parser('doctor')
    p_doctor.add_argument('--install', action='store_true')
    p_doctor.set_defaults(func=cmd_doctor)

    args = parser.parse_args()
    try:
        args.func(args)
    except Exception as exc:  # noqa: BLE001
        emit(
            type='error',
            message=redact(str(exc)),
            traceback=redact(traceback.format_exc()),
        )
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
