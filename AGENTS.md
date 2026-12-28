# AGENTS.md

本仓库是个人照片与影像作品集站点（Astro 静态输出，部署到 GitHub Pages，`base: /us/`）。
内容主题是「我和老婆的旅行」，hero 轮播与图注都围绕两人旅行。

## 常用命令

运行时与包管理器是 **bun**（不用 node/pnpm/npx）；格式化与 lint 是 **biome**（不用 prettier）。

| 命令              | 说明                                                                       |
| ----------------- | -------------------------------------------------------------------------- |
| `make dev`        | 快速本地预览（传 `MEDIA_DIR` → 预处理同步 → `astro dev`）                  |
| `make check-hero` | 快速照片检查：hero 照片必须全部为横图（宽 > 高）                           |
| `make media`      | 预处理原图 → `public/media`，并同步 manifest / `site.json` / `albums.json` |
| `make audio`      | 快速音频处理：AUDIO_DIR 源 → public/audio m4a（入库，需 ffmpeg）           |
| `make deploy`     | 仅照片变更的快速部署（check-hero → commit → push）                         |
| `bun run build`   | 构建到 `dist/`（CI 使用，不需要 MEDIA_DIR）                                |
| `bun run check`   | Astro 类型检查                                                             |
| `bun run format`  | Biome 格式化（`biome check --write .`）                                    |

`make deploy` 支持自定义提交信息：`make deploy PHOTO_MSG="photos: 你的提交信息"`，
默认模板为 `photos: update photos YYYY-MM-DD`。

## 技术栈约定

- **运行时**：bun ≥ 1.5。所有构建脚本（`scripts/*.ts`，TypeScript）用 `bun scripts/xxx.ts` 运行，
  测试与一次性命令也用 bun（`bun install`、`bun run ...`、`bunx biome ...`），不要 node/pnpm/npx。
- **格式化 / lint**：Biome（`biome.jsonc`）。`.astro` 文件只做格式化——Biome 不解析 Astro 模板，
  会误删模板中使用的 import（`organizeImports` 对 `.astro` 已关闭），所以 `.astro` 的 lint 关闭。
  改完代码跑 `bun run format`。
- **CI**（`.github/workflows/deploy.yml`）：setup-bun → `bun install --frozen-lockfile` →
  `bunx biome check .` → `bun run check` → `bun run build`。

## 原始素材在仓库外（重要）

**原图与音频源都不在仓库里**，仓库只提交处理后的产物：

| 素材                   | 仓库外源目录（Makefile 默认值）                  | 仓库内产物（提交）                                   |
| ---------------------- | ------------------------------------------------ | ---------------------------------------------------- |
| hero / 相册原图        | `MEDIA_DIR`，默认 `/Users/mac/Pictures/us/media` | `public/media/**`、`src/data/media-manifest.json`    |
| 音乐源（mp3/flac/ogg） | `AUDIO_DIR`，默认 `/Users/mac/Pictures/us/audio` | `public/audio/*.m4a`、`src/data/audio-manifest.json` |
| B 站视频封面           | 仓库内 `src/media/covers/`（脚本拉取，归仓库管） | 同左 + `public/media/covers/**`                      |

- 换机器或源目录变了：`make media MEDIA_DIR=/path/to/media`、`make audio AUDIO_DIR=/path/to/music`
- **不要**把原始照片/音频复制回仓库；仓库里的原图目录 `src/media/hero|photos` 已移除
- 没有设置 `MEDIA_DIR` 时（如 CI），`optimize-images.ts` 只处理封面并跳过 hero/相册，
  不改写 `media-manifest.json` / `site.json` / `albums.json`；`check-hero.ts` 也跳过，
  直接使用已入库的产物，`bun run build` 不需要原图（不执行图片处理；脚本顶层仍会 import sharp）

## 必须遵守的规则

### 1. hero 照片必须是横图

hero 是 `100vw` 全屏背景（`object-fit: cover`），竖图/方图会被严重裁切，所以
`src/data/site.json` → `hero.slides` 里引用的每张图都必须是横图（`width > height`）。

- 检查脚本：`scripts/check-hero.ts`（`make check-hero` / `bun run check:hero`），
  直接读图片宽高（兼容 EXIF 方向 5–8），不通过时退出码非 0 并列出问题文件。
- `make media` 先跑 `optimize-images.ts`（会自动同步 `hero.slides`，移除已删除/非横图、补上新增横图），
  再跑 `check-hero`；`make deploy` 会先跑 `check-hero`；CI 上（无 MEDIA_DIR）自动跳过。
- 新增或替换 hero 图：把横图放进 `MEDIA_DIR/hero/`，跑 `make media` 即可自动登记到
  `site.json` 的 `hero.slides`（默认 `grayscale`/`focus`，新图按 EXIF 日期+文件名排序，
  已有 slide 的手填字段与顺序保留）；非横图会被跳过并提示，不要手动把竖向图加进 `hero.slides`。
  只从 `site.json` 删 slide 会被下次同步补回，要从轮播排除需移走源文件。
- hero 照片的 EXIF 拍摄日期写在 `media-manifest.json` 的 `hero` 条目 `date` 字段；
  未设置 `MEDIA_DIR` 时不会改写 `site.json`。

### 2. 快速部署仅限照片/音频产物变更

`make deploy` 调用 `scripts/deploy-photos.sh`，只允许以下路径有改动：

- `public/media/**`（hero / 相册 WebP 产物）
- `public/audio/**`（音乐 m4a 产物）
- `src/data/site.json`（hero 轮播与文案）
- `src/data/albums.json`（相册数据）
- `src/data/media-manifest.json` / `src/data/audio-manifest.json`
- `src/media/covers/**`（B 站封面，脚本拉取）

若工作区里还有其它文件（`src/components/**`、`src/styles/**`、`scripts/**`、配置等）的改动，
脚本会列出这些文件并中止，**不会自动提交它们**；请先单独正常提交代码改动，再执行 `make deploy`。
快速部署还要求当前在 `main` 分支，提交后会 `git push origin main` 触发 GitHub Actions 部署。

### 3. 音乐：AAC m4a 64k，源在仓库外

播放器音乐由 `scripts/optimize-audio.ts`（需 ffmpeg）从 `AUDIO_DIR` 的源文件
（mp3/flac/ogg…）统一转成 **AAC 64k m4a**（体积小、音质优于同码率 mp3、全浏览器兼容）：

- 运行：`make audio`（默认 `AUDIO_DIR=/Users/mac/Pictures/us/audio`）
- 产物 `public/audio/*.m4a` 与 `src/data/audio-manifest.json` **都要提交**；输出文件名只用
  ASCII 英文 slug，不在本次歌单里的旧 m4a 会被脚本自动删除
- 改歌单/加歌：编辑脚本里的 `PLAYLIST` 数组（按曲目顺序），每项写显示歌名 `name` 和
  `AUDIO_DIR` 下的源文件名 `file`（含扩展名）；`id` 是输出文件名（ASCII 英文 slug），
  歌名含非 ASCII 字符时必须手写；`artist` 可选。
  临时从命令行追加单曲：`make audio AUDIO_DIR=... AUDIO_EXTRA="新歌名.mp3"`（仅本次运行，
  要长期保留需写进 `PLAYLIST`）
- 源文件只读，不复制进仓库

### 4. 大字字体：按需子集化的霞鹜文楷（hero + 相册详情）

hero 标题（`.hero-title`）和相册详情标题（`.detail__title`）都用 **LXGW WenKai Lite Bold（霞鹜文楷）**，
采用「按需精确子集」策略，源是 npm 包 `lxgw-wenkai-lite-webfont`（按 unicode-range 切好的 woff2 子集）：

- 生成脚本：`scripts/build-hero-font.ts`（`bun run build:font`）。**自动**从
  `src/data/site.json` 的 `hero.title` / `hero.titleLines` 和 `src/data/albums.json` 的
  `albums[].title` 收集所用字符，找出覆盖这些字的子集，合并后只保留用到的字，
  输出单个约 3KB 的 `public/fonts/lxgwwenkai-bold-title.woff2`，并生成
  `src/styles/hero-font.css`（单个 `@font-face`，URL 已含 `/us/` 前缀），旧子集文件自动清理。
  也可追加额外字符：`bun run build:font "额外文字"`。
- 需要本机有 `python3` 及 `fontTools`、`brotli`（`pip install fonttools brotli`）；缺失时脚本会报错中止，
  不改动已入库的字体与 CSS。
- **标题文字变了必须重新生成**，否则新字不在子集里，会静默回退到宋体：

  ```sh
  # 1. 解包字体包（首次或升级版本时；默认解到 /tmp/lxgw_pkg/package）
  mkdir -p /tmp/lxgw_pkg && curl -fsSL https://registry.npmjs.org/lxgw-wenkai-lite-webfont/-/lxgw-wenkai-lite-webfont-1.7.0.tgz | tar -xz -C /tmp/lxgw_pkg
  # 2. 自动收集全部大标题文字并重新生成
  bun run build:font
  ```

  （`LXGW_PKG_DIR=/path/to/package` 可指定包目录；`subtitle`/`subtitles` 与相册描述用常规字体，
  不需要重新生成。CI 无字体包，不自动执行，需提交生成好的 `public/fonts/**` 与 `src/styles/hero-font.css`。）

- 字体更新后属于代码变更，走正常提交；不要放进 `make deploy` 的照片快速部署。
- 许可证：SIL OFL（`public/fonts/OFL.txt`），可自由分发。

## 目录与产物

- `src/pages/`、`src/components/`、`src/layouts/`：页面、组件（`Hero.astro` 轮播、`MusicPlayer.astro`）、布局。
  `MusicPlayer.astro` 带 `transition:persist`，`.player` 的层级需高于 PhotoSwipe 看图遮罩，
  保证进入相册页或看图时按钮不消失、音乐不中断（日历弹窗是 top layer 模态，会盖住按钮）。
- `src/data/site.json`：站点文案、导航、hero 配置（`hero.slides` 由 `make media` 自动同步，其余手写）；
  `src/data/albums.json`：相册数据（相册/照片列表自动同步，标题、日期、描述、图注等手填）。
- `public/media/` 与 `src/data/media-manifest.json`：`scripts/optimize-images.ts` 从
  `MEDIA_DIR` 原图生成的 WebP，**提交入库**，不要手改。
- `public/audio/` 与 `src/data/audio-manifest.json`：`scripts/optimize-audio.ts` 从
  `AUDIO_DIR` 源转出的 m4a，**提交入库**，不要手改。
- `scripts/optimize-images.ts`：sharp 预处理，hero 生成 1600/2800 WebP，相册生成
  thumb / large / lqip 占位图；支持 HEIC/HEIF（sharp 无 HEVC 解码器，先经 macOS `sips`
  或 `ffmpeg` 转 JPEG 再处理）；从 EXIF 读取 hero 与照片拍摄日期写入 manifest；每次全量重建
  `media-manifest.json`，并按实际源目录同步 `src/data/site.json` 的 `hero.slides` 和
  `src/data/albums.json`（保留手填字段，增删图片/相册）；`scripts/fetch-bili-covers.ts`：
  拉取 B 站视频封面（存 `src/media/covers/`）。
- 日历弹窗（`src/components/CalendarDialog.astro` + `src/scripts/calendar-dialog.js`）
  按每张照片的 EXIF 拍摄日期分组，直接显示当天的所有照片。
- `.github/workflows/deploy.yml`：push 到 `main` 后 `bun run check` + `bun run build` 并部署 Pages。

不要删除用户的原始照片素材（在仓库外 `MEDIA_DIR`/`AUDIO_DIR`）；仓库里只有处理产物。
