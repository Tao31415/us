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
