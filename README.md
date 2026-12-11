# jmcomic-tools

适用于 **DeepSeek Harness (DSH)** 的插件：下载禁漫本子与收藏夹，并把图片文件夹转成 PDF。

> 本插件的全部代码与文档均由 AI 工具生成。

## 功能

| 工具 | 作用 |
|---|---|
| `jm_album_info` | 查询本子标题、作者、章节、总页数，不下载 |
| `jm_download_album` | 下载一个或多个本子到指定目录，可选同时转成 PDF |
| `jm_list_favorites` | 列出已登录账号收藏夹里的本子车号与自定义分类 |
| `jm_download_favorites` | 把整个收藏夹下载到指定目录，已下载的自动跳过 |
| `jm_to_pdf` | 把一个图片文件夹，或某目录下的每个子文件夹，各转成一个 PDF |

## 安装

在 DeepSeek Harness 中打开 **插件 → 添加插件**，选择本目录；或由 agent 调用 `plugin_manager` 的 `install_bundle`。

也可以从 Git 安装：

```
git+https://github.com/Yotaku304/Jmcomic-tools.git
```

## 依赖

插件已内置 `jmcomic`（MIT 许可，见 `python/vendor/`），**无需手动 pip install jmcomic**。

运行时需要一个能 `import` 以下依赖的 Python 解释器：

- `PyYAML`
- `pycryptodome`
- `curl-cffi`
- `Pillow`（转 PDF 用）

插件会自动探测可用解释器，按以下顺序尝试：

1. 环境变量 `JM_PYTHON` 指定的路径
2. `python`
3. `python3`
4. DSH 自带的 Python（`~/.dsh/dsh-runtimes/*/dependencies/python`）

探测方式是对每个候选执行 `doctor` 子命令，第一个依赖齐全的会被采用。

如果 DSH 自带 Python 缺少依赖，插件会尝试把它们装进插件自己的 `python/vendor/` 目录（不会改动宿主 Python）。若自动安装失败，手动执行：

```powershell
pip install PyYAML pycryptodome curl-cffi
```

或用 `JM_PYTHON` 指定一个已经装好依赖的解释器。

## 配置

全部通过环境变量：

| 变量 | 默认 | 含义 |
|---|---|---|
| `JM_USERNAME` | 空 | 禁漫账号，与 `JM_PASSWORD` 同时设置才会登录 |
| `JM_PASSWORD` | 空 | 禁漫密码 |
| `JM_PYTHON` | 自动探测 | 指定 Python 解释器路径 |
| `JM_DOWNLOAD_DIR` | 空 | 工具调用未传目录时的默认下载目录 |
| `JM_LOGIN_TIMEOUT` | `60` | 查询类调用的超时秒数；下载类不限时 |

凭据只从环境变量读取，插件不会写入磁盘，也不会包含任何账号信息。

## 设计要点

- **每个章节单独子目录。** 多章节本子每章图片都从 `00001.webp` 重新编号，共用一个文件夹会让后续章节的文件名冲突并被静默跳过。
- **按文件数校验完成度。** 下载器会吞掉单张图片的异常，因此只有磁盘图片数达到预期总数才算完成，否则重试。
- **重试时重建客户端并重新登录。** API 会话在请求间容易失效，复用旧客户端会返回 401 或 500。
- **路径含 `[` `]` 也安全。** 这类字符会让通配符匹配失效，所以用目录遍历而非模式匹配。
- **收藏夹逐页重试。** 每页都用新登录的客户端拉取。
- **自动清理空目录。** 章节名为空时产生的 `N-` 空目录会在转 PDF 时删除。
- **不依赖 `@deepseek-ai/dsh-tools` 与 Cordis `Config`。** 两者都打包在 app.asar 内，插件从自身目录解析不到；因此 `lib/define-tool.js` 自带等价的 schema 编译，配置改走环境变量。

## 已知限制

- 下载依赖站点当前接口；站点更换域名后可能暂时不可用，需等 `jmcomic` 更新。
- 站点报告为"不存在"的车号，即使已登录也无法下载。
- 转 PDF 时会把一个本子的全部页面同时读入内存，超大本子的内存占用高于生成的 PDF 文件大小。

## 许可

MIT。内置的 `jmcomic` 同样为 MIT，其许可文本保留在 `python/vendor/LICENSE`。
