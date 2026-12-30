# us · 照片与影像

记录我和老婆的旅行的个人照片与影像作品集，基于 Astro 静态生成，部署到 GitHub Pages（`/us/`）。

## 快速开始

本地需要 Bun 1.5 或更高版本。要和 CI 保持一致，请使用 **Bun 1.5.0**。Bun 自带包管理器。

```sh
bun install
make dev        # 同步素材，按需更新标题字体，启动本地预览
```

## Make 快捷命令

| 命令                 | 说明                                                                       |
| -------------------- | -------------------------------------------------------------------------- |
| `make dev`           | 快速本地预览（同步素材 → 按需更新标题字体 → `astro dev`）                  |
| `make check-hero`    | 快速照片检查：hero 照片必须是横图（宽 > 高）                               |
| `make preview-media` | 只读预览相册、照片增删和文案字段变化，不生成图片                           |
| `make media`         | 预处理原图 → `public/media`，并同步 manifest / `site.json` / `albums.json` |
| `make videos`        | 生成独立视频清单与多尺寸 WebP，`REFRESH=1` 可刷新自动获取的封面            |
| `make check-videos`  | 离线校验视频配置、链接、清单与图片                                         |
| `make audio`         | 快速音频处理：AUDIO_DIR 源 → public/audio m4a（入库，需 ffmpeg）           |
| `make check-hidden`  | 统计素材目录中的 AppleDouble、孤立文件和 `.DS_Store` 占用                  |
| `make clean-hidden`  | 预览可清理的文件，命令行显式追加 `APPLY=1` 才删除                          |
| `make deploy`        | 仅照片变更的快速部署：check-hero → commit → push                           |

快速部署可自定义提交信息（默认模板 `photos: update photos YYYY-MM-DD`）：

```sh
make deploy PHOTO_MSG="photos: 新增九寨沟 hero 照片"
```

其它 bun 脚本：`bun run build`（构建）、`bun run check`（Astro 类型检查）、`bun run format`（Biome 格式化）、`bun run check:hero`。

## 自动化测试

```sh
bun test                                      # 快速回归，无需浏览器或仓库外素材
bunx --bun playwright install --only-shell chromium  # 首次运行浏览器测试时安装
bun run test:all                              # 快速回归 → 构建 → 产物检查 → 浏览器测试
```

- `bun test` 校验相册排序与封面、WebP 尺寸、歌单、标题字体子集和快速部署限制。预处理测试使用临时目录里的合成素材，部署测试只向临时本地 Git 仓库推送。
- 完整验证需要 `ffmpeg` 和 `ffprobe`。本机缺少工具时，Bun 会标记并跳过依赖它们的测试。CI 会先准备好这两个工具。
- `bun run test:all` 在构建时清空子进程的 `MEDIA_DIR`，直接使用已入库的照片。已有最新 `dist/` 时，可单独运行 `bun run test:dist` 检查页面及媒体，或运行 `bun run test:e2e` 测试桌面和手机尺寸下的相册、看图、日历及音频交互。
- 浏览器测试在本机随机端口提供 `/us/`。若 Chromium 缺少 AAC 解码支持，可用已安装的 Google Chrome 运行 `TEST_CHROME=1 bun run test:e2e`。CI 使用 Chrome。
- 如需复测 WebKit，首次运行 `bunx --bun playwright install webkit`，再对最新的 `dist/` 运行 `TEST_WEBKIT=1 bun run test:e2e`。这能验证灯箱在解码后才插入大图时的淡入效果，真机 Safari 仍需单独验收。
- 相册动效测试会主动开启正常动画，检查封面和详情页共享的图片容器、返回时的横纵滚动位置、首图和网格的缩放起点、看图时的轮播暂停以及浏览器后退后的再次看图。减少动效模式另有独立用例。
- 布局测试覆盖手机横竖屏切图、音乐按钮与提示气泡遮挡、桌面卡片换行、导航空白处点图、键盘焦点、日历往返，以及查看右栏照片后切回单列的位置。
- 慢网测试会暂缓清晰图响应，逐帧检查占位图到清晰图的淡入，验证远处照片延迟加载和下载失败时保留预览。
- `bun test --coverage` 只统计当前进程加载的模块，预处理子进程和浏览器中的代码不会计入该百分比。

## 原始素材在仓库外

**原图与音频源不在仓库里**，仓库只提交处理后的产物（换机器时用环境变量指定源目录）：

| 素材            | 仓库外源目录（默认）                             | 仓库内产物                                                                      |
| --------------- | ------------------------------------------------ | ------------------------------------------------------------------------------- |
| hero / 相册原图 | `MEDIA_DIR`，默认 `/Users/mac/Pictures/us/media` | `public/media/**` + `media-manifest.json`（并同步 `site.json` / `albums.json`） |
| 音乐源          | `AUDIO_DIR`，默认 `/Users/mac/Pictures/us/audio` | `public/audio/*.m4a` + `audio-manifest.json`                                    |
| 视频封面        | 仓库内 `src/media/covers/`（手选图或 B 站缓存）  | 同左、`public/media/covers/**`、`src/data/video-manifest.json`                  |

```sh
make preview-media MEDIA_DIR=/path/to/media  # 先核对相册变更
make media MEDIA_DIR=/path/to/media   # 原图 → WebP
make audio AUDIO_DIR=/path/to/music   # 音频源 → AAC 64k m4a
```

未设置 `MEDIA_DIR` 时（如 CI / 协作者克隆），预处理脚本会优雅跳过，直接使用已入库的产物——
`bun run build` 不需要原图、也不需要 ffmpeg。

## 照片规则

### hero 轮播

#### hero 照片必须是横图

hero 是全屏背景（`object-fit: cover`），竖图或方图会被严重裁切，所以 `src/data/site.json`
`hero.slides` 引用的照片必须是**横图（宽 > 高）**。

```sh
make check-hero
```

检查脚本 `scripts/check-hero.ts` 按图片实际宽高判断（兼容 EXIF 方向），不合格会以非 0 退出并列出文件。
`make media` 会在优化/同步 `hero.slides` 之后校验，`make deploy` 在部署前校验；CI 上（无 MEDIA_DIR）自动跳过。

新增 / 替换 hero 照片：

1. 把横图放进 `MEDIA_DIR/hero/`（默认 `/Users/mac/Pictures/us/media/hero/`）
2. 运行 `make media`：会自动把新增横图补进 `src/data/site.json` 的 `hero.slides`
   （默认 `grayscale: 0`、`focus: "center"`，按 EXIF 拍摄日期、文件名排序；非横图自动跳过并提示；
   源目录里删除的图或变成非横图的图会自动从 `slides` 移除）
3. 需要调整顺序或 `grayscale`/`focus` 时手动编辑 `site.json`，已有 slide 的配置每次同步都会保留

注意：只从 `site.json` 的 `hero.slides` 删掉某张图没用，下次 `make media` 会把它重新补回来；
要从轮播排除某张图，请把源文件移出 `MEDIA_DIR/hero/`。

#### hero 配置（`src/data/site.json` → `hero`）

| 字段                     | 说明                                                                                                                                    |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `title` / `titleLines`   | 大标题。`titleLines` 每个元素单独一行，优先于 `title`                                                                                   |
| `subtitle` / `subtitles` | 副标题文案。渲染 `subtitle` 作为首屏文字；`subtitles` 有 2 句以上时，每次轮播切换随机换一句（需要先配置 `subtitle` 才会显示副标题区域） |
| `intervalMs`             | 自动轮播间隔（毫秒，默认 5000）                                                                                                         |
| `grayscale`              | 全局默认灰度 0–1（CSS `filter: grayscale(...)`），可被单张 slide 覆盖                                                                   |
| `slides[]`               | 每项包含 `image`（相对 `MEDIA_DIR` 的路径），可选 `grayscale`、`focus` 和 `mobileFocus`。焦点采用 CSS `object-position` 写法。          |

- `focus` 控制默认构图。视口宽度不超过 900px 时优先使用 `mobileFocus`。例如，保留 `"focus": "center"`，再为人物偏右的横图设置 `"mobileFocus": "65% 50%"`。占位图与清晰图共用焦点。未填写时沿用默认构图。同步已有照片会保留这些字段。
- 每张 hero 图的 EXIF 拍摄日期写在 `media-manifest.json` 的 `hero` 条目 `date` 字段（`YYYY-MM-DD`）。
- 未设置 `MEDIA_DIR` 时（CI / 构建）不会改写 `site.json` 和 `albums.json`。

#### hero 标题字体（按需子集）

hero 标题（`.hero-title`）和相册详情标题（`.detail__title`）都用 **霞鹜文楷（LXGW WenKai Lite Bold）**，
只打包标题用到的字符子集，产物是 `public/fonts/*.woff2` 和 `src/styles/hero-font.css`
（由 `scripts/build-hero-font.ts` 生成）。
`make dev` 和 `bun dev` 在素材同步后、启动 Astro 前自动执行 `bun run build:font --if-needed`。
字体和 CSS 已覆盖全部标题时直接复用，不需要字体源包和 Python。新增用字、字体缺失或 CSS 覆盖记录失效时自动生成。
依赖缺失会中止本次启动，补齐后重新执行即可。开发服务器运行中改标题，重启 `make dev` 即可重新检查。
单独运行 `make media`、`bun run build` 和 CI 不自动生成字体。需要强制精简多余字符时可手动生成。

```sh
# 首次或升级字体版本时解包 npm 源（默认解到 /tmp/lxgw_pkg/package，已解包过可跳过）
mkdir -p /tmp/lxgw_pkg && curl -fsSL https://registry.npmjs.org/lxgw-wenkai-lite-webfont/-/lxgw-wenkai-lite-webfont-1.7.0.tgz | tar -xz -C /tmp/lxgw_pkg

# 自动收集 hero.title / hero.titleLines 和相册标题用到的字符并生成子集
bun run build:font

# 需要额外字符时追加（可选）
bun run build:font "额外文字"
```

- 源目录不同时用 `LXGW_PKG_DIR=/path/to/package` 指定（脚本默认 `/tmp/lxgw_pkg/package`）。
- 覆盖 `.hero-title` 与 `.detail__title`；`subtitle` / `subtitles` 和相册描述用常规字体，无需重新生成。
- 字体更新属于代码变更，走正常 `git commit`，不要用 `make deploy`（许可证 SIL OFL，见 `public/fonts/OFL.txt`）。

### 图片预处理

原图按用途放在 `MEDIA_DIR`（默认 `/Users/mac/Pictures/us/media`）：

- `hero/`：hero 轮播图
- `photos/<slug>/`：相册照片
- `photos/<slug>/index.json`：可选的相册文案，示例见下文

`make media` 运行 `scripts/optimize-images.ts`（sharp）生成到 `public/media/`：

- hero：1600px / 2800px WebP、32px 模糊占位图
- 相册：最大宽度 600px 的缩略图、最大宽度 960px 的中间图、最大宽度 1800px 的大图、24px 模糊占位图。中间图缺失时，旧清单仍回退到原有两档
- 支持 jpg/png/webp/avif/tiff 及 iPhone 的 HEIC/HEIF（sharp 自身不带 HEVC 解码器，
  HEIC 会先用 macOS `sips` 或其它平台的 `ffmpeg` 转成 JPEG 再处理）
- 清单 `src/data/media-manifest.json` 每次都由源目录全量重建：hero 与每张照片都从 EXIF
  读出拍摄日期 `date`（日历按照片 `date` 分组）
- 同步 `src/data/site.json` 的 `hero.slides`：删除源目录已删除/非横图的 slide，自动补上新增横图；
  已有 slide 的顺序、`grayscale`/`focus` 等手填字段保留，其余 `site.json` 字段不动
- 若 hero 源照片全为竖图或方图，脚本会在清理旧产物及写入配置前中止
- 同步 `src/data/albums.json` 时按源目录增删相册和照片，保留已有相册的顺序与同名照片的图注和替代文字。
  目录改名按旧册移除、新册添加处理。只有文案的空目录不会新建相册。

这些产物**提交入库**：`public/media/` 与 `media-manifest.json` 是生成产物，不要手改；
`site.json` / `albums.json` 中的轮播、相册和照片列表随素材同步。切换到另一块盘或整理相册后，
先运行 `make preview-media`。即使源目录不为空，`make media` 和 `make dev` 也会移除源目录缺少的相册和旧产物。

### 相册文案与隐藏文件

可在 `MEDIA_DIR/photos/<slug>/index.json` 里维护文案。只写一个字段也可以。

```json
{ "title": "海边漫步", "description": "沿着海岸线走到日落。" }
```

- `title`、`description`、`date`、`no` 接受非空字符串，`tags` 接受非空字符串数组。有效字段优先于 `albums.json`，缺失或空值保留已有字段，新册缺省留空。格式错误会警告并回退。标题变化后执行 `bun run build:font`。
- `make check-hidden` 只统计，`make clean-hidden` 列出候选。确认可以丢弃扩展属性、资源叉及 Finder 设置后，才运行 `make clean-hidden APPLY=1`。只检查照片时传入 `AUDIO_DIR=''`，只检查音频时传入 `MEDIA_DIR=''`。预览和执行时使用相同的目录参数。
- 正常处理不会清理源目录。详见[相册同步与素材目录清理](docs/media-sync.md)。

### 影像与视频封面

在 [站点配置](src/data/site.json) 的 `videos` 数组中按顺序填写 `title` 和 `url`。B 站兼容旧字段 `bvid`，分 P 用播放页的 `?p=2`。抖音作品编号保留在链接中。两平台的分享短链只在首次本地导入时展开，解析失败时请换完整播放页。

1. 如需手选封面，把可公开的 JPG、PNG、WebP 或 AVIF 放入 `src/media/covers/`，在条目中用 `cover` 填文件名。B 站未指定时先查本地缓存，再尝试取图。抖音需手选图片，可省略 `cover` 并使用 `<作品编号>.jpg`。
2. 运行 `make videos` 更新清单和图片，或用 `make videos REFRESH=1` 刷新 B 站自动封面。再运行 `make check-videos` 离线检查。只预览时用 `make dev MEDIA_DIR=''`，无需原图。
3. 一起提交配置、`src/media/covers/`、`public/media/covers/` 和 `src/data/video-manifest.json`。视频变更走常规流程，不能用 `make deploy`。构建不会连接视频平台，缺图或清单过期会报错。

列表为空时，首页隐藏「影像」和导航入口。有作品时，访客可从 `/us/#videos` 浏览，点击封面或片名在新窗口前往对应平台。

每张影像卡片的「分享」会复制稳定的 `/us/#video-...` 地址。浏览器拒绝剪贴板权限时，页面会显示可选中的链接输入框。清晰封面下载失败会保留模糊占位，并提供「重新加载封面」按钮；重试只重新请求当前卡片，不会触发平台请求。

要把作品放进某本相册，在视频条目中填可选的 `albumSlug`，值取自 [albums.json](src/data/albums.json) 对应相册的 `slug`。同一本相册可以关联多条作品。首页卡片下方会出现相册链接，相册首图下方会显示「相关影像」。点击「在首页查看」可定位到原作品或具体分 P。省略这个字段的作品只展示在首页。相册目录改名或删除后，记得同步更新或去掉关联并运行 `make check-videos`。详见[影像模块分析与优化方案](docs/video-improvements.md)。

### 照片预览与加载

- 首页和相册轮播先确定顺序，再优先加载当前图。自动播放时通常低优先级预取下一张。浏览器报告节省流量或 3G 及以下网速时，轮播切换到下一张才加载它。相册首屏只保留当前、前一张和后一张节点，网格仍保留整本相册的灯箱入口。鼠标悬停或焦点在轮播内时暂停自动翻页，两者都移出后才恢复。轮播滚出屏幕后暂停翻页和后续预取。
- 相册和当日照片的灯箱在节省流量、2G 或更慢的网络下只请求当前大图。3G 下等当前图成功加载，再沿翻页方向预取一张。其他网络及未提供网络信息的浏览器沿用 PhotoSwipe 的默认范围。网络变化影响后续请求，已经开始的下载可能继续完成。
- 相册网格、日历照片距离视口 400px 以内时，才加载占位图并按显示尺寸选择清晰图。点击封面进入相册或打开全屏看图时，优先沿用已有的缩略图。
- 清晰图解码完成后在预览上淡入，下载失败时保留预览。已显示的缓存图不会重新变模糊。开启系统「减少动态效果」后直接显示清晰图并停用自动轮播。

## 布局与浏览

首页选择“相册”浏览旅行，或打开“日历”，点日期查看当天照片。在手机上还可以从首屏底部点“浏览相册”，左右滑动挑选相册。

### 按拍摄日找照片

- **月历**　有照片的日期会显示一张缩略图，日期下方是照片张数。点年月标题选择有图的月份，左右箭头逐月翻页，也可跳过空月或点“最近拍摄日”。空日期仍可打开。
- **时间线**　按年月倒序浏览，每天显示代表照片、相册名和张数。点“未标记日期”单独查看缺少有效拍摄日的照片。
- **连续看图**　当日工具栏显示当前张数与总数。点相册名可在原相册打开当前照片。关闭灯箱后定位到最后看的那张，同一次浏览期间切日再回来也会记住位置。
- **触屏**　在日期网格或照片上向左滑动去下个月或下一个拍摄日，向右滑动返回。竖滑滚动，双指缩放和全屏灯箱保留自己的手势。
- **键盘**　Tab 进入日期区，左右键移动一天，上下键移动一周。Home 和 End 到周首、周末，Page Up 和 Page Down 翻月，回车打开。播放器展开时，进度条的左右键只调音乐，Esc 先收起播放器。
- **分享**　点当日工具栏的链接按钮复制整天的地址。打开大图后点“分享”复制当前单张的地址。剪贴板不可用时会显示可手动复制的链接。单张链接失效时回到所在日期。
- **返回**　浏览器后退依次退出灯箱、当日照片和日历。翻月、切日和灯箱翻图不会增加同层历史记录。关闭当日弹窗可以直接回首页。日历打开时首页暂停自动切图，音乐仍可继续播放。

| 入口       | 地址                                    |
| ---------- | --------------------------------------- |
| 打开月历   | `/us/#calendar`                         |
| 当日照片   | `/us/?date=YYYY-MM-DD`                  |
| 指定照片   | `/us/?date=YYYY-MM-DD&photo=<照片标识>` |
| 未标记日期 | `/us/?date=undated`                     |

单张标识由相册目录名和源文件名生成，同一天新增或重排照片不影响已有链接。重命名文件、移动相册或改动拍摄日后，需重新复制链接。

构建时，`src/pages/calendar/[key].json.ts` 在 `dist/calendar/` 生成带内容指纹的静态目录和各组照片清单。首次打开日历才请求目录，选择日期后只取对应清单。网络异常时点“重试”，关闭或切日会取消旧请求。构建检查和测试结果见[日历优化记录](docs/calendar-improvements.md)。

### 布局与看图

| 视口宽度  | 首页                         | 相册详情           | 日历当日照片       |
| --------- | ---------------------------- | ------------------ | ------------------ |
| ≤ 600px   | 前后切图，横滑相册           | 单列大图或双列总览 | 单列大图或双列总览 |
| 601–900px | 前后切图，横滑相册           | 双列               | 单列大图或双列总览 |
| > 900px   | 指示条切图，三列相册自动换行 | 三列               | 双列               |

- **找照片**　网格至少有两张照片时，小屏会显示“大图 / 总览”。双列按先上后下、先左后右排列。切换布局时优先保留刚打开且仍在屏幕内的照片，否则尽量保留屏幕中部的照片。
- **看大图**　初始封面在相册顶部单独展示，下方网格省略这一张。轮播切换时网格顺序保持不变。点封面或缩略图，或用 Tab 聚焦后按回车打开灯箱。灯箱包含整本相册。按 Esc、点返回或下拉关闭后，从最后查看的照片继续浏览。若最后一张是初始封面，会回到对应首图。
- **分享单张照片**　在相册大图里点“分享”，复制的是 `/us/albums/<slug>/?photo=<文件名>&view=1`。对方打开后直接看到这张照片，顺序打乱也能找到。浏览器不允许复制时，可从已选中的输入框手动复制。文件移走或改名后，旧链接会停在原相册。只有 `?photo=<文件名>` 的链接仍用于选择封面。
- **后退与前进**　打开大图后，浏览器后退一次回到相册，前进可重看最后一张。翻图、复制链接和查看信息都不会增加历史层级。
- **照片信息**　在相册或日历的大图里点“信息”，可查看所属相册、拍摄日期、展示尺寸、画面描述与完整图注。缺少的内容会自动省略。展示尺寸取自站点处理后的大图。有拍摄日期时，点“查看当日照片”可浏览同一天的照片。
- **沉浸看图**　轻触或单击照片或周围留白，收起工具栏、翻页按钮和图注。再点一次即可恢复，翻页或转屏会保持当前选择。双击放大或还原，也可以双指缩放、左右滑动翻页。播放器始终可用。左上角根据入口显示“返回相册”或“返回当日照片”。
- **灯箱键盘操作**　按 Tab 可找回工具栏。用 Tab 和 Shift+Tab 在看图控件与播放器间移动，回车操作按钮或链接。左右键翻页，Z 键切换缩放。Esc 可收起播放器、照片信息、手动复制框或跳转框。全屏看图时先退出全屏，再按 Esc 返回相册或当日照片。
- **桌面全屏与缩放**　窗口宽度大于 900px 时，相册和当日照片都可用。点“全屏”或按 F 进入或退出浏览器全屏，播放器仍可用。浏览器不支持时隐藏入口。按 `+`（或 `=`）和 `-` 逐级缩放，点倍率或按 `0` 恢复适应屏幕。100% 表示照片完整适应当前窗口。
- **按序号跳转**　在桌面灯箱点“跳转”，输入 1 到总张数之间的整数，按回车或点“前往”。序号按这次打开的顺序计算，包含相册首图。跳转只更新当前照片，再按一次后退即可回到网格或首图。要把照片发给别人，请用“分享”，刷新后的序号可能会变。
- **网络慢或加载失败**　等待打开时可按 Esc 或点“取消打开”。查看器加载失败时点“重试打开”，单张大图失败时点“重新加载这张照片”。重试期间保留可用的预览，音乐继续播放。
- **用键盘**　首页背景或轮播控件获得焦点时，按左右方向键切图。焦点在播放器进度条时，左右键只向前或向后调整 5 秒。开启系统“减少动态效果”后，轮播仍可手动切换。
- **继续浏览**　从相册返回首页时保留浏览位置。音乐在站内切页和看大图时保持连续。日历选择器打开时暂时遮住播放器。

连续看图、弱网恢复、桌面工具、无障碍和大相册性能的实测与验收结果见 [PhotoSwipe 与照片查看页优化方案](docs/photoswipe-improvements.md)。

### 维护构图和图注

- 人物在手机上被裁切时，可为对应横图单独设置 手机焦点 `mobileFocus`（见上方 hero 配置）。它只影响 900px 及以下的布局。
- 在相册的 `index.json` 或 `src/data/albums.json` 中填写 `date`（确认过的月份或日期）与 `description`（一句旅途记忆）。在 `albums.json` 中按照片填写 `alt`（画面描述）和 `caption`（展示图注）。缺少图注时缩略图底部保留原色。
- 相册日期用于展示。日历依次读取 EXIF 的 DateTimeOriginal、DateTimeDigitized 和 DateTime，使用首个有效的拍摄日。缺少有效日期的照片归到“未标记日期”，也保留在原相册。

开发与回归可参阅 [AGENTS.md](AGENTS.md) 和 [布局问题及验证记录](docs/layout-issues.md)。

## 音乐

播放器音乐由 `scripts/optimize-audio.ts`（需 ffmpeg）从 `AUDIO_DIR` 的源文件
（mp3/flac/ogg…）统一转成 **AAC 64k m4a**（音质优于同码率 mp3，全浏览器兼容）：

```sh
make audio                                              # 处理默认歌单
make audio AUDIO_DIR=... AUDIO_EXTRA="新歌名.mp3"        # 临时追加单曲（仅本次运行）
```

- 改歌单/调整顺序：编辑脚本顶部的 `PLAYLIST` 数组，每项写显示歌名 `name` 和 `AUDIO_DIR`
  下的源文件名 `file`（含扩展名）；`id` 是输出文件名（ASCII 英文 slug），歌名含中文等
  非 ASCII 字符时必须手写，`artist` 可选
- 产物 `public/audio/*.m4a`（ASCII 英文文件名）与 `src/data/audio-manifest.json` 提交入库；
  不在歌单里的旧 m4a 会被脚本自动清理。若一首歌都匹配不到，脚本会中止并保留原有产物和歌单
- 源文件只读，不复制进仓库
- 播放器在 `BaseLayout` 中带 `transition:persist`，首页与相册页之间切换、PhotoSwipe
  看图时按钮保持可见、音乐不中断（`.player` 的 `z-index` 高于看图遮罩；日历弹窗是
  top layer 模态，打开时会盖住按钮）
- 左侧唱片可直接播放、暂停和重试，右侧按钮展开歌单。唱片外环代表进度，音波表示已开始播放。面板内可以切换上一首、下一首，拖动进度，或用左右键每次调节 5 秒，Home 和 End 跳转到首尾。Esc 先收起面板。
- 初次访问会尝试自动播放。若浏览器拦截，可点唱片或轻触首页背景。导航、切图、打开日历和键盘浏览不会顺带开启音乐。文件加载失败后可重试当前歌曲或切换歌曲。
- 播放偏好、歌曲 ID 和进度保存在 `localStorage` 的 `us:player-prefs`。手动暂停后刷新只读取歌单，预选进度也不请求音频。重新播放时从保存位置继续，距结尾不足或等于 5 秒时从头开始。存储不可用时本页操作仍有效。
- 复现步骤、测试范围与取舍见[音乐按钮与自动播放优化](docs/music-player-improvements.md)。

## 快速部署（仅照片/音频产物变更）

日常代码改动请正常 `git commit` + `git push`。**只改了照片或图注**时使用：

```sh
make deploy
```

`make deploy` 的约束（见 `scripts/deploy-photos.sh`）：

1. 先执行 `make check-hero`，hero 有竖图会直接中止
2. 只允许 `public/media/**`、`public/audio/**`、`src/data/site.json`、`src/data/albums.json`、
   照片与音频清单、`src/media/covers/**` 有改动；
   检测到其它文件（代码、样式、脚本、配置等）改动会列出并中止，不会误提交
3. 要求当前在 `main` 分支
4. 只暂存这些路径，用模板 commit message 提交，然后 `git push origin main`
5. 推送后由 `.github/workflows/deploy.yml` 自动构建并部署到 GitHub Pages

## 目录结构

```
src/
  components/   Hero.astro（轮播）、MusicPlayer.astro、AlbumGrid、CalendarDialog、GalleryMode 等
  data/         site.json（站点/hero 配置）、albums.json（相册）、照片、音频、视频清单
  layouts/      BaseLayout.astro
  media/covers/ 视频封面（手选图片或 B 站缓存，入库）
  pages/        index.astro、albums/[slug].astro
  scripts/      hero.ts、gallery-mode.ts、music-player.ts、calendar-dialog.ts 等前端脚本
  styles/       global.css、tokens.css、hero-font.css（生成）
scripts/
  check-hero.ts        hero 横图检查（读 MEDIA_DIR）
  optimize-images.ts   图片预处理（MEDIA_DIR 原图 → public/media WebP）
  optimize-audio.ts    音频预处理（AUDIO_DIR 源 → public/audio m4a，需 ffmpeg）
  build-hero-font.ts   hero 标题字体按需子集化
  prepare-videos.ts    本地准备封面与独立清单
  check-videos.ts      离线检查视频配置及产物
  deploy-photos.sh      仅照片/音频产物变更的快速部署
public/media/           预处理生成的 WebP（入库）
public/audio/           音乐 m4a（入库）
public/fonts/           hero 标题字体子集（入库）
.github/workflows/      GitHub Pages 部署 workflow
Makefile                快速命令入口
```

## 部署

工作流用 `oven-sh/setup-bun` 安装固定版本的 Bun，并用 `--bun` 运行项目的检查、构建和测试命令。检出代码和发布 Pages 的官方 Action 使用各自声明的运行时，由 GitHub 托管的 runner 提供。

面向 `main` 的 PR、推送到 `main` 和手动触发的工作流都会执行依赖安装、Biome 检查、Astro 类型检查及 `bun run test:all`。
PR 仅运行检查。推送和手动触发时，全部检查通过后才会上传 `dist/` 并部署到 GitHub Pages。
