# 日历相册四阶段优化交接

## 1. 当前总目标与验收标准

完成日历操作、照片日历与分享、时间线与触屏、静态分片与资源释放四阶段优化，保留原有日期链接、首页与相册行为，两个浏览器引擎通过验收。四阶段均已本地完成。未提交、推送或部署。下面旧记录仅供参考。

## 2. 已完成改动清单

- `docs/calendar-improvements.md` 记录清单、取舍、基线和验收。`README.md` 更新浏览和分享说明。`HANDOFF.md` 记录本次续接。
- `src/lib/calendar.ts` 的 moveCalendarDate 处理日期键盘移动。`src/scripts/music-player.js` 的 initMusicPlayer 与 `src/scripts/lightbox.js` 的 createLightbox、cancelDayViewer、waitForLightbox 处理焦点和异步关闭。`src/scripts/gallery-mode.js` 与 `src/scripts/day-position.js` 的 trackDayPosition 跟随最后看的照片、切日和转屏。
- `src/components/CalendarDialog.astro`、`src/scripts/calendar-dialog.js` 与 `src/styles/global.css` 实现月历缩略图、进度、相册链接和加载失败重试。`src/scripts/calendar-history.js` 的 calendarHistory、`src/scripts/calendar-share.js` 的 registerPhotoShare 管理单张链接及历史。
- `src/scripts/calendar-browse.js` 的 buildTimeline、enableCalendarSwipe 提供时间线与轻扫切换，支持最近拍摄日、未标记日期。
- `src/lib/calendar-data.ts` 的 calendarFiles 与 `src/pages/calendar/[key].json.ts` 输出静态目录和分组。`src/scripts/day-grid.js` 的 mountDayGrid 和 `src/scripts/photo-preview.js` 的 photoPreviewObserver 管理分批渲染和观察器释放。
- `tests/calendar.test.ts`、`tests/assets.test.ts`、`tests/browser.e2e.ts` 覆盖以上行为。在此前日历基础上继续工作，原有 `scripts/optimize-images.ts`、`src/layouts/BaseLayout.astro`、`src/scripts/hero.js` 与 `tests/images.test.ts` 变动保留。

## 3. 已运行验证与真实结果

- Bun 1.5.0。`bun run format`、`bun run format:check`、`bun --bun run check` 通过。类型检查 54 个文件无错误、警告或提示。Biome 保留两条原有的配置提示。
- `bun --bun run test:all` 通过，基础 25 项，构建 4 页，产物 7 项，Chromium 54 项。临时安装 WebKit 并运行 `TEST_WEBKIT=1 bun --bun run test:e2e`，54 项全部通过。两引擎各验证 13 组视口。无未解决测试失败，未验证真机 Safari 和线上部署。
- 本地首页 HTML 从 181,002 降至 104,533 字节。日历目录 4,225 字节，按需读取。25 个拍摄日共 301 张，另有 25 张无日期，覆盖相册全部 326 张。

### 本地预览复核

- `make -n dev` 的有效原图配置在本次环境中为路径不存在，跳过同步。环境和挂载可能变动，普通 `make dev` 可能执行同步。
- `make -n dev MEDIA_DIR=''` 展开为 `MEDIA_DIR="" bun dev`，可跳过原图同步。使用临时目录及合成 WebP 跑 `scripts/optimize-images.ts`，原图路径不存在与变量为空时均退出 0；目录存在但为空时触发防清空保护，退出 1。三次均逐字节确认两份 WebP 和三份配置不变。未用真实原图运行同步，未启动常驻预览。
- 代码依据为 `scripts/optimize-images.ts:446-466`、`scripts/optimize-images.ts:502-519` 和 `scripts/optimize-images.ts:668-679`。若源目录存在且仅部分缺图，仍可能清理旧产物。只看站点时推荐显式清空 MEDIA_DIR。

## 4. 未完成事项与下一步第一条指令

1. 功能验收已完成。继续前核对 `git status --short --branch` 和 `git diff --check`，注意新文档、脚本和静态端点尚未跟踪。
2. 用户要求发布时再处理正常代码提交、推送和部署验证。没有发布要求时无需额外操作。

## 5. 关键约束与已排雷结论

- 不碰仓库外原始素材和入库媒体，不走照片专用的 make deploy。完整测试使用 Bun 与 Biome。临时 WebKit 目录不作为项目依赖。
- 单张分享标识取自相册目录和文件名，不取列表序号。旧版日期地址继续有效。无日期组使用 date=undated。灯箱打开前历史记录和异步请求要一起考虑，浏览器后退导致的关闭不能再弹出新记录。
- 日期加载为异步操作，需等待对应视图就绪再读取张数。长列表首帧保留所有链接和比例，再按帧补图。不要恢复为首页内联整份照片数据。

---

# 日历相册交接

## 1. 当前总目标与验收标准

完成日历选月、切日、日期分享和逐层后退，解决慢网错图、背景操作、播放器按键冲突和预览范围问题，确保本地检查及两套浏览器测试通过。已完成本地验收，未提交、推送或部署。

## 2. 已完成改动清单

- `src/lib/calendar.ts` 新增 isCalendarDate、shiftMonth 和 monthGrid。`scripts/optimize-images.ts` 的 exifDate 逐项校验真实日期后回退。
- `src/components/CalendarDialog.astro` 和 `src/scripts/calendar-dialog.js` 的 initCalendarDialog、renderMonth、dayPhoto、copyDay 实现有图月份、日期计数、连续切日、吸顶工具栏、当日链接与手动复制、焦点恢复。只在打开时解析索引并按需拼接 srcset。
- `src/layouts/BaseLayout.astro` 在 ClientRouter 之前引入 `src/scripts/calendar-history.js`。calendarHistory 管理首页、月历、当日、灯箱的历史记录及分享直达。
- `src/scripts/lightbox.js` 的 createLightbox、cancelDayViewer 和 restoreDayViewer 处理关闭与前进、加载失败。`src/scripts/music-player.js` 的 initMusicPlayer 单独消费 Esc，`src/scripts/hero.js` 的 tick 在弹窗打开时暂停轮播。
- `src/scripts/photo-preview.js` 的 initPhotoPreviews 支持指定观察根。`src/scripts/gallery-mode.js` 的 visibleArea 扣除吸顶栏。`src/styles/global.css` 调整日历、当日工具栏、底页滚动及照片锚点。
- `tests/calendar.test.ts`、`tests/images.test.ts`、`tests/browser.e2e.ts` 覆盖日期规则、EXIF 和真实操作。`README.md` 已更新使用说明。本次交接保留上一轮记录。

## 3. 已运行验证与真实结果

- Bun 1.5.0。`bun run format` 和 `bun run format:check` 通过，Biome 仍提示配置版本及 recommended 弃用。`bun --bun run check` 检查 48 个文件，0 错误、警告及提示。
- `bun --bun run test:all` 通过，快速回归 24 项，构建成功，产物检查 6 项，Chromium 41 项。`TEST_WEBKIT=1 bun --bun run test:e2e` 41 项通过，使用临时安装的 WebKit。无剩余失败。
- 两种引擎各测 11 组视口，含 320px、900px 两侧及 915×412，工具栏无水平溢出或被遮挡。日历仍有 25 个日期和 301 张照片，首页 HTML 从 217,099 降至 181,002 字节。未测真机 Safari 或线上部署。

## 4. 未完成事项与下一步第一条指令

1. 当前实现已验收。继续工作时先运行 `git status --short` 与 `git diff --check`，注意三个新增文件尚未跟踪。
2. 若用户要求发布，再按代码变更流程处理提交与推送。没有发布任务时无需额外操作。

## 5. 关键约束与已排雷结论

- 不动仓库外原始照片、音乐与现有媒体产物。使用 Bun 和 Biome。当前包含代码变更，不能走 make deploy。复测 WebKit 可用 `bunx --bun playwright install webkit`。
- Chromium 的 window popstate 监听必须先于 Astro 注册，仅设置捕获阶段仍可能导致整页替换。右栏定位要预留图片比例，在照片链接设置 scroll-margin 而非给吸顶按钮所在容器统一设置 scroll-padding。400px 预览观察根要指向当日弹窗。
- 临时浏览器与探测脚本已清理。静态分享地址使用 /us/?date=YYYY-MM-DD，首页入口保留 #calendar。此前的交接仅作历史参考。

---

# 旅行相册与 GitHub Actions 运行时交接

## 1. 当前总目标与验收标准

让 GitHub Actions 项目命令固定使用与本机一致的 Bun 1.5.0，验证工作流、格式、类型、构建、产物与浏览器测试，并处理官方 Action 的 Node.js 20 弃用提示。以下记录本地验证结果，线上验收以对应提交的 Actions 日志为准。

## 2. 已完成改动清单

### 本次工作流变更

- `.github/workflows/deploy.yml` 的 `build` 固定 `oven-sh/setup-bun@v2` 的 `bun-version` 为 `1.5.0`，用 `bunx --bun biome check .`、`bun --bun run check`、`TEST_CHROME=1 bun --bun run test:all`。保留原触发方式、权限和 PR 验证范围。
- `build` 更新到 `actions/checkout@v7`、`actions/configure-pages@v6`、`actions/upload-pages-artifact@v5`，启用 `include-hidden-files` 保留 `dist/.nojekyll`。`deploy` 更新到 `actions/deploy-pages@v5`。
- `README.md` 快速开始与部署说明、`AGENTS.md` 技术栈与验证同步版本和运行方式。`HANDOFF.md` 记录本次交接。

### 已发布的布局工作

此前 4 个提交已推送至 `origin/main`，最新 `75b8374`。[上一轮 Actions](https://github.com/Tao31415/us/actions/runs/52468134084) 构建和部署成功，线上首页、相册与新版样式已核对。下列改动已完成，无需重复操作。

- `docs/layout-issues.md` 记录 12 项复现、验收与结果。`README.md` 补充浏览方式、构图、内容维护与测试。`AGENTS.md` 同步断点、交互、预加载约束、测试和 CI。
- `scripts/optimize-images.ts` 的 `HeroSlideConfig`、`src/components/Hero.astro`、`src/scripts/hero.js` 的 `initHero` 支持手机焦点、首尾切换、准确序号与快捷键隔离。
- `src/styles/global.css`、`src/components/AlbumGrid.astro`、`src/scripts/scroll-row.js` 的 `initScrollRow` 调整首屏、桌面三列、导航点击穿透、渐变层级和响应式布局。
- `src/pages/albums/[slug].astro`、`src/scripts/shuffle-album.js` 的 `shuffleAlbumGallery`、`src/scripts/album-hero.js` 的 `initAlbumHero` 修正封面排除、灯箱顺序、可读名称与首图键盘操作。
- `src/components/GalleryMode.astro`、`src/scripts/gallery-mode.js` 的 `initGalleryModes` 和 `findAnchor`、`src/scripts/init.js` 实现双列总览与切换定位。查看右栏再切回单列时优先保留刚打开的照片。
- `src/layouts/BaseLayout.astro`、`src/components/CalendarDialog.astro`、`src/scripts/calendar-dialog.js` 的 `initCalendarDialog` 限制日历渲染、首次打开时解析、支持当日照片切换布局。
- `tests/album-cover-sync.test.js`、`tests/assets.test.ts`、`tests/images.test.ts`、`tests/browser.e2e.ts` 增补封面、日历、构图同步和浏览器回归测试。
- 续接复测时，`src/styles/global.css` 调整横屏标题、`.hero-indicators` 底距与窄屏 `.player-hint` 位置，并用 `@starting-style` 修复 WebKit 灯箱淡入。`tests/browser.e2e.ts` 增加可选 `TEST_WEBKIT=1`、遮挡检查，调整 `checkFade` 和返回位置用例。同步更新 `README.md`、`AGENTS.md`、`docs/layout-issues.md` 和本交接记录。

## 3. 已运行验证与真实结果

- 本机 `bun --revision` 为 `1.5.0+9749a871a`，上次 Actions 日志也是 `bun install v1.5.0 (9749a871a)`。原先 `1.5.x` 允许更新补丁版本。
- 当前配置通过 `mise x actionlint@1.7.12 shellcheck@0.12.0 -- actionlint .github/workflows/deploy.yml`、`git diff --check`。用 Bun 解析 YAML 并用 `gh api` 核对每个官方 Action 的输入、运行时和部署输出。检出、配置、上传内部步骤和发布均声明 node24。
- `bun install --frozen-lockfile` 无依赖变动，`bun run format`、`bun run format:check`、`bunx --bun biome check .`、`bun run check`、`bun --bun run check` 通过。`bun --bun run test:all` 在本机使用 Chromium，22 项基础、6 项产物和 33 项浏览器测试全过。
- 最初直接运行 `actionlint` 报 `No version is set for shim: actionlint`，指定上述两个工具版本后通过，无需修改全局配置。

### 续接复验（2026-12-29）

- 确认 `main` 与本地 `origin/main` 均在 `75b8374`，仅上列四个文件有改动。`actionlint`、格式、类型与 Chromium 全套测试再次通过。Biome 仍有下文所列的两条配置提示。
- 在临时副本中按 CI 顺序执行 `bun install --frozen-lockfile`、`bunx --bun biome check .`、`bun --bun run check` 和 `TEST_CHROME=1 bun --bun run test:all`。仅在验证进程的 PATH 首位放置调用即报错的 `node` 脚本，全部命令通过。Chrome 159.0.8154.113 下 22 项基础、6 项产物、33 项浏览器测试全部通过。两次构建各生成 4 页，产物路径一致，唯一隐藏文件为 `dist/.nojekyll`。
- 本机未安装系统 Chrome。此次在临时目录解包并校验 Google 签名，仅在临时副本中用 Bun 测试预加载脚本为 Playwright 指定 Chrome 路径，保留 `channel: 'chrome'`。未修改仓库测试或系统应用。复核了 `setup-bun` 和 Pages 上传步骤内引用的 `upload-artifact`，两者也声明 `node24`。

### 此前布局验证

- `bun run test:all` 通过。22 项基础测试、4 页生产构建、6 项产物检查、33 项 Chromium 浏览器测试，无失败。同一份构建产物上 `TEST_WEBKIT=1 bun run test:e2e` 通过 33 项。WebKit 返回位置用例单独连续通过 15 次。
- `bun run check` 通过，45 个文件无错误、警告或提示。`bun run format`、`bun run format:check` 通过。Biome 有两条原有配置提示，涉及 schema 版本与 recommended 字段。
- Chromium 和 WebKit 各复测 44 组视口，未见控件遮挡和字幕裁切。两种引擎各用正常与减少动效模拟触屏往返，验证首尾切图、相册、灯箱、总览、日历和音乐连续性。WebKit 安装在本轮临时目录，后续复测首次可运行 `bunx --bun playwright install webkit`。
- 暂无未解决的测试失败。真机 Safari 尚无验证条件。

## 4. 未完成事项与下一步第一条指令

1. 用 `git status --short --branch` 核对本地状态。推送后用 `gh run list --workflow deploy.yml --commit "$(git rev-parse HEAD)"` 定位对应提交的运行。
2. 用 `gh run view <运行编号> --log` 核对 Bun 版本、Chrome 测试、Node.js 20 弃用提示和 Pages 部署结果。
3. 运行成功后检查线上 `/us/` 首页和相册页。若有失败，先用 `gh run view <运行编号> --log-failed` 定位失败步骤。

## 5. 关键约束与已排雷结论

- Bun ≥1.5、Biome、Astro 静态输出、站点前缀 `/us/`。使用已入库素材即可完整测试，不操作仓库外原图或音频。标题变化才需要重建字体。
- 不能只测整页溢出，轮播控件会被局部裁切。固定导航空白应允许穿透，音乐进度条按方向键不能切换背景。网格排除实际初始封面，灯箱保留所有照片。
- 915×412 横屏会走桌面指示条，需验证末条可点。自动播放提示可穿透，需比较控件边界。WebKit 慢网下先确认缩略图已显示，再放行大图并检查淡入。返回位置测试直接点击可见卡片中心，避免定位器点击前的二次滚动。
- 本次工作流变更基于 `75b8374`。工作流改动不走 `make deploy`。
- 官方 JavaScript Action 的运行时由其 `action.yml` 中的 `runs.using` 声明，无法用 setup-bun 替换。Bun 可控制项目脚本和命令。不要手动修改仓库外素材、相册日期或图注。
