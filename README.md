# jmcomic-tools

通过 Python 的 `jmcomic` 包下载禁漫本子、导出收藏夹，并把图片文件夹转成 PDF。

## 安装

```powershell
# 1. 安装 Python 依赖
pip install jmcomic

# 2. 安装插件（本地目录方式）
```

在 DeepSeek Harness 里打开 **Plugins** → **Add plugin**，选择本目录；或者由 agent 调用 `plugin_manager` 的 `install_bundle`。

## 设置凭据（可选）

收藏夹和会员可见的本子需要登录。凭据从环境变量读取，插件不保存任何账号信息：

```powershell
setx JM_USERNAME "你的账号"
setx JM_PASSWORD "你的密码"
```

设置后重启 DeepSeek Harness。不设置则匿名下载，公开本子照常可用。

## 工具

| 工具 | 作用 |
|---|---|
| `jm_album_info` | 查本子标题、作者、章节、页数，不下载 |
| `jm_download_album` | 下载本子到指定目录，可选转 PDF |
| `jm_list_favorites` | 列出收藏夹本子车号和分类 |
| `jm_download_favorites` | 批量下载收藏夹 |
| `jm_to_pdf` | 图片文件夹转 PDF |

## 其他环境变量

| 变量 | 默认 | 含义 |
|---|---|---|
| `JM_PYTHON` | `python` | 运行辅助脚本的 Python |
| `JM_DOWNLOAD_DIR` | 空 | 工具调用未传目录时的默认下载目录 |
| `JM_LOGIN_TIMEOUT` | `60` | 查询类调用超时秒数 |

## 设计取舍

- **每个章节单独子目录**：多章节本子每章图片都从 `00001.webp` 编号，共用一个文件夹会让后续章节被静默跳过。
- **按文件数校验完成度**：下载器会吞掉单图异常，只有磁盘图片数达标才算完成，否则重试。
- **重试时重建客户端**：API 会话易失效，复用旧客户端会 401/500。
- **路径带 `[` `]` 也安全**：用目录遍历而非 glob。
- **不依赖 `@deepseek-ai/dsh-tools` 和 Cordis `Config`**：这两者都打在 app.asar 内，插件从自身目录解析不到，因此 `lib/define-tool.js` 自带等价的 schema 编译，配置改走环境变量。

## 许可

MIT
