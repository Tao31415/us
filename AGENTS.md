# AGENTS.md

本仓库是个人照片与影像作品集站点（Astro 静态输出，部署到 GitHub Pages，`base: /us/`）。
内容主题是「我和老婆的旅行」，hero 轮播与图注都围绕两人旅行。

## 常用命令

运行时与包管理器是 **bun**（不用 node/pnpm/npx）；格式化与 lint 是 **biome**（不用 prettier）。

| 命令                   | 说明                                                                       |
| ---------------------- | -------------------------------------------------------------------------- |
| `make dev`             | 快速本地预览（同步素材 → 按需更新标题字体 → `astro dev`）                  |
| `make check-hero`      | 快速照片检查：hero 照片必须全部为横图（宽 > 高）                           |
| `make preview-media`   | 只读预览相册、照片增删与文案变化                                           |
| `make media`           | 预处理原图 → `public/media`，并同步 manifest / `site.json` / `albums.json` |
| `make videos`          | 生成独立视频清单与多尺寸 WebP，`REFRESH=1` 可刷新自动获取的封面            |
| `make check-videos`    | 离线校验视频配置、链接、清单与图片                                         |
| `make audio`           | 快速音频处理：AUDIO_DIR 源 → public/audio m4a（入库，需 ffmpeg）           |
| `make check-hidden`    | 统计素材目录的 macOS 伴随文件、孤立文件与磁盘占用                          |
| `make clean-hidden`    | 默认列出候选文件，命令行显式传入 `APPLY=1` 才执行清理                      |
| `make deploy`          | 仅照片变更的快速部署（check-hero → commit → push）                         |
| `bun run build`        | 构建到 `dist/`（CI 使用，不需要 MEDIA_DIR）                                |
| `bun run check`        | Astro 类型检查                                                             |
| `bun run format`       | Biome 格式化（`biome check --write .`）                                    |
| `bun run format:check` | 只读检查格式和 lint                                                        |
| `bun test`             | 快速回归，使用合成素材和临时目录                                           |
| `bun run test:dist`    | 校验已有的 `dist/` 页面与媒体引用                                          |
| `bun run test:e2e`     | 用 Playwright 测试已有的 `dist/`，本地随机端口提供 `/us/`                  |
| `bun run test:all`     | 快速回归 → 清空构建子进程的 `MEDIA_DIR` 后构建 → 产物检查 → 浏览器测试     |

`make deploy` 支持自定义提交信息：`make deploy PHOTO_MSG="photos: 你的提交信息"`，
默认模板为 `photos: update photos YYYY-MM-DD`。

## 技术栈与验证

- 运行时与包管理器使用 **Bun ≥ 1.5**。脚本、测试和一次性命令均使用 Bun，避免 node、pnpm 和 npx。
- 格式化与 lint 使用 **Biome**（`biome.jsonc`）。修改代码后运行 `bun run format`。保留 `.astro` 的纯格式化配置，关闭 lint 和自动整理 import，避免删除模板引用。
- 本地完整验证依次执行 `bun run format:check`、`bun run check`、`bun run test:all`。首次可用 `bunx --bun playwright install --only-shell chromium` 安装测试浏览器。完整媒体检查需要 ffmpeg 和 ffprobe。若 Chromium 无法解码 AAC，可用已安装的 Chrome 执行 `TEST_CHROME=1 bun run test:e2e`。
- 可选 WebKit 验证使用 `bunx --bun playwright install webkit` 和 `TEST_WEBKIT=1 bun run test:e2e`。PhotoSwipe 在 WebKit 上会等大图解码后再插入 DOM，慢网测试应先确认缩略图可见，放行请求后再逐帧验证淡入。
- [部署工作流](.github/workflows/deploy.yml) 在面向 main 的 PR、推送到 main 和手动触发时运行。CI 固定使用 Bun 1.5.0，执行 `bun install --frozen-lockfile`、`bunx --bun biome check .` 与 `bun --bun run check`，准备 ffmpeg、ffprobe 和 Chrome，再运行 `TEST_CHROME=1 bun --bun run test:all`。PR 仅验证，其他触发方式在成功后上传 `dist/` 并部署 Pages。

## 原始素材在仓库外（重要）

**原图与音频源都不在仓库里**，仓库只提交处理后的产物：

| 素材                   | 仓库外源目录（Makefile 默认值）                  | 仓库内产物（提交）                                             |
| ---------------------- | ------------------------------------------------ | -------------------------------------------------------------- |
| hero / 相册原图        | `MEDIA_DIR`，默认 `/Users/mac/Pictures/us/media` | `public/media/**`、`src/data/media-manifest.json`              |
| 音乐源（mp3/flac/ogg） | `AUDIO_DIR`，默认 `/Users/mac/Pictures/us/audio` | `public/audio/*.m4a`、`src/data/audio-manifest.json`           |
| 视频封面               | 仓库内 `src/media/covers/`（手选图或 B 站缓存）  | 同左、`public/media/covers/**`、`src/data/video-manifest.json` |

- 换机器或源目录变了：`make media MEDIA_DIR=/path/to/media`、`make audio AUDIO_DIR=/path/to/music`
- **不要**把原始照片/音频复制回仓库；仓库里的原图目录 `src/media/hero|photos` 已移除
- 没有设置 `MEDIA_DIR` 时（如 CI），`optimize-images.ts` 跳过 hero/相册处理，
  不改写 `media-manifest.json` / `site.json` / `albums.json`；`check-hero.ts` 也跳过，
  构建直接使用已入库的照片。`prepare:media` 先离线校验视频，开发预览和 CI 均不拉取封面。
- 同步前可用 `make preview-media` 比较相册、照片文件名和文案。换盘或相册目录改名时特别注意移除项。预览不校验图片内容或封面。
- `MEDIA_DIR/photos/<slug>/index.json` 为可选的源文案。仅合并非空的 `title`、`description`、`no`、`date`、`tags`，缺失、空值或无效字段保留已有值。标题变化后重建字体。相册目录、图片和音频扫描忽略点文件与隐藏相册。
- 不在预处理、构建和部署中清理源目录。只有独立的 `make clean-hidden APPLY=1` 会删除经校验的 AppleDouble 文件及 `.DS_Store`，会丢失系统元数据。测试实际删除只用临时目录。详见[素材同步与清理](docs/media-sync.md)。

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
- `src/media/covers/**`（视频封面，手选或脚本拉取）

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
- `make dev` / `bun dev` 在素材同步之后、启动 Astro 之前执行 `bun run build:font --if-needed`。字体和 CSS 已覆盖标题用字时跳过，保留手工追加的字符，不依赖源包与 Python。仅开发启动自动检查，`make media`、构建和 CI 不自动生成。可用以下命令强制重建。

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

### 5. 响应式布局与图片显示

- 布局以 `src/styles/global.css` 为准。宽度大于 900px 时首页相册等宽三列，更多卡片换行。900px 及以下保留横滑，首屏使用 `100svh` 最小高度、前后按钮和“浏览相册”入口。切图按钮至少 44px 高，不能与播放器或自动播放提示重叠。检查 320px 窄屏、900px 断点两侧和 915×412 横屏的副标题、按钮命中和首尾循环。提示气泡允许点击穿透，需额外比较控件边界。
- `src/components/Hero.astro` 的可选 `mobileFocus` 在宽度不超过 900px 时覆盖 `focus`，两者都缺省时居中。占位图和清晰图必须共用焦点。同步保留手填构图，横图限制不变。`.hero-veil` 要在清晰图之上，保留中间区域的原色。
- 详情页默认在 ≤600px、601–900px、>900px 分别为一、二、三列。日历当日照片默认在 ≤900px 单列，其他宽度双列。单列布局有至少两张网格照片时，使用 `GalleryMode.astro` 与 `src/scripts/gallery-mode.ts` 在大图和双列总览之间切换。优先保留最近打开且仍可见的缩略图，尤其要覆盖右栏切回单列。只有带图注的缩略图才加底部渐变。

### 6. 相册顺序、键盘和加载

- `src/scripts/seed-order.ts` 与 `shuffle-album.ts` 维护会话内顺序。合法的 `?photo=` 优先，其次沿用会话封面，首次优先横图。网格只排除实际初始封面，不能固定隐藏文件列表第一张。保留全部 PhotoSwipe 链接，顺序与轮播一致。轮播切图同步首页封面，避免重排浏览中的网格。
- 详情导航容器允许点击穿透，链接单独响应。首图用原生按钮，照片链接应有可读名称。验证回车打开、Esc 关闭和焦点恢复。首页快捷键不得截获播放器、横滑相册或弹窗中的方向键，随机重排后可读序号应匹配显示序号。
- 保持首页封面到详情首图的转场、灯箱缩放起点、返回时的横纵滚动位置及播放器连续性。覆盖正常动效与减少动效，单图相册也能看图。
- `src/scripts/photo-preview.ts` 在重排后加载当前图，仅在自动播放时低优先级预取下一张。网格按距离视口 400px 的范围准备预览，清晰图解码后淡入，失败保留占位。详情页不应内联日历，首页首次打开日历时才解析日期索引。
- 修改相关行为时，优先在 `tests/browser.e2e.ts` 验证真实点击、键盘和往返行为。封面同步、媒体同步、构建产物分别由 `tests/album-cover-sync.test.ts`、`tests/images.test.ts`、`tests/assets.test.ts` 覆盖。复现条件见 [布局问题及验证记录](docs/layout-issues.md)。

### 7. 影像外链与本地封面

- 维护 `src/data/site.json` 的 `videos` 后运行 `make videos` 和 `make check-videos`。视频清单单独生成，变更走正常提交流程，不能扩大照片快速部署的允许范围。
- `src/lib/videos.ts` 统一解析 B 站与抖音链接。短链只在本地导入时展开。`scripts/prepare-videos.ts` 优先手选图，抖音使用本地封面。不要在构建、预览或自动化测试里请求真实平台。
- 空列表隐藏入口和影像区。沿用原始比例，按方向分组，手机横滑。按 [影像记录](docs/video-improvements.md) 验证 `tests/videos.test.ts`、`tests/assets.test.ts` 和 `tests/browser.e2e.ts`。浏览器用例在 `.astro/` 临时目录里构建合成站点，不改正式配置。
- 每条影像卡片的分享地址使用 `#video-...` 稳定锚点。剪贴板不可用时保留可选中的输入框。清晰封面失败时保留占位并只重试当前图片，不请求真实平台。

## 目录与产物

- `src/pages/`、`src/components/`、`src/layouts/`：页面、组件（`Hero.astro` 轮播、`MusicPlayer.astro`）、布局。
  `MusicPlayer.astro` 带 `transition:persist`，`.player` 的层级需高于 PhotoSwipe 看图遮罩，
  保证进入相册页或看图时按钮不消失、音乐不中断（日历弹窗是 top layer 模态，会盖住按钮）。
- `src/data/site.json`：站点文案、导航、hero 配置（`hero.slides` 由 `make media` 自动同步，其余手写）；
  `src/data/albums.json`：相册数据（相册/照片列表自动同步，文案可从相册的 `index.json` 导入，图注手填）。
- `public/media/` 与 `src/data/media-manifest.json`：`scripts/optimize-images.ts` 从
  `MEDIA_DIR` 原图生成的 WebP，**提交入库**，不要手改。
- `public/audio/` 与 `src/data/audio-manifest.json`：`scripts/optimize-audio.ts` 从
  `AUDIO_DIR` 源转出的 m4a，**提交入库**，不要手改。
- `scripts/optimize-images.ts`：sharp 预处理，hero 生成 1600/2800 WebP，相册生成
  thumb / large / lqip 占位图；支持 HEIC/HEIF（sharp 无 HEVC 解码器，先经 macOS `sips`
  或 `ffmpeg` 转 JPEG 再处理）；从 EXIF 读取 hero 与照片拍摄日期写入 manifest；每次全量重建
  `media-manifest.json`，并按实际源目录同步 `src/data/site.json` 的 `hero.slides` 和
  `src/data/albums.json`（按目录增删图片/相册，保留图注，按有效字段合并相册文案）。
- 日历弹窗（`src/components/CalendarDialog.astro` + `src/scripts/calendar-dialog.ts`）
  按每张照片的 EXIF 拍摄日期分组，直接显示当天的所有照片。
- `.github/workflows/deploy.yml` 的检查与部署条件见上方“技术栈与验证”。

不要删除用户的原始照片素材（在仓库外 `MEDIA_DIR`/`AUDIO_DIR`）；仓库里只有处理产物。
