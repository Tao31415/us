# 旅行相册布局与文档交接

## 1. 当前总目标与验收标准

记录布局问题、逐项修复并同步 README 和 AGENTS。通过静态构建、产物、浏览器、格式和类型检查，保留原有照片、音频、标题与未提交工作。当前请求已完成。

## 2. 已完成改动清单

- `docs/layout-issues.md` 记录 12 项复现、验收与结果。`README.md` 补充浏览方式、构图、内容维护与测试。`AGENTS.md` 同步断点、交互、预加载约束、测试和 CI。
- `scripts/optimize-images.ts` 的 `HeroSlideConfig`、`src/components/Hero.astro`、`src/scripts/hero.js` 的 `initHero` 支持手机焦点、首尾切换、准确序号与快捷键隔离。
- `src/styles/global.css`、`src/components/AlbumGrid.astro`、`src/scripts/scroll-row.js` 的 `initScrollRow` 调整首屏、桌面三列、导航点击穿透、渐变层级和响应式布局。
- `src/pages/albums/[slug].astro`、`src/scripts/shuffle-album.js` 的 `shuffleAlbumGallery`、`src/scripts/album-hero.js` 的 `initAlbumHero` 修正封面排除、灯箱顺序、可读名称与首图键盘操作。
- `src/components/GalleryMode.astro`、`src/scripts/gallery-mode.js` 的 `initGalleryModes` 和 `findAnchor`、`src/scripts/init.js` 实现双列总览与切换定位。查看右栏再切回单列时优先保留刚打开的照片。
- `src/layouts/BaseLayout.astro`、`src/components/CalendarDialog.astro`、`src/scripts/calendar-dialog.js` 的 `initCalendarDialog` 限制日历渲染、首次打开时解析、支持当日照片切换布局。
- `tests/album-cover-sync.test.js`、`tests/assets.test.ts`、`tests/images.test.ts`、`tests/browser.e2e.ts` 增补封面、日历、构图同步和浏览器回归测试。
- 续接复测时，`src/styles/global.css` 调整横屏标题、`.hero-indicators` 底距与窄屏 `.player-hint` 位置，并用 `@starting-style` 修复 WebKit 灯箱淡入。`tests/browser.e2e.ts` 增加可选 `TEST_WEBKIT=1`、遮挡检查，调整 `checkFade` 和返回位置用例。同步更新 `README.md`、`AGENTS.md`、`docs/layout-issues.md` 和本交接记录。

## 3. 已运行验证与真实结果

- `bun run test:all` 通过。22 项基础测试、4 页生产构建、6 项产物检查、33 项 Chromium 浏览器测试，无失败。同一份构建产物上 `TEST_WEBKIT=1 bun run test:e2e` 通过 33 项。WebKit 返回位置用例单独连续通过 15 次。
- `bun run check` 通过，45 个文件无错误、警告或提示。`bun run format`、`bun run format:check` 通过。Biome 有两条原有配置提示，涉及 schema 版本与 recommended 字段。
- Chromium 和 WebKit 各复测 44 组视口，未见控件遮挡和字幕裁切。两种引擎各用正常与减少动效模拟触屏往返，验证首尾切图、相册、灯箱、总览、日历和音乐连续性。WebKit 安装在本轮临时目录，后续复测首次可运行 `bunx --bun playwright install webkit`。
- 暂无未解决的测试失败。尚未在真机 Safari 或线上环境验证。

## 4. 未完成事项与下一步第一条指令

1. 新会话先运行 `git status --short --branch` 和 `git log -1 --oneline`，核对本地提交和工作区状态。完整读取上述关键文件，尤其是 `docs/layout-issues.md`、`AGENTS.md` 与 `README.md`。
2. 当前开发与文档任务已验收，无需重复修改。如要继续验收，优先在真实手机浏览器检查构图、横屏控件、灯箱和音乐。
3. 只有用户提供或确认素材时才补旅行日期、感言和逐图焦点。未授权发布。

## 5. 关键约束与已排雷结论

- Bun ≥1.5、Biome、Astro 静态输出、站点前缀 `/us/`。使用已入库素材即可完整测试，不操作仓库外原图或音频。标题变化才需要重建字体。
- 不能只测整页溢出，轮播控件会被局部裁切。固定导航空白应允许穿透，音乐进度条按方向键不能切换背景。网格排除实际初始封面，灯箱保留所有照片。
- 915×412 横屏会走桌面指示条，需验证末条可点。自动播放提示可穿透，需比较控件边界。WebKit 慢网下先确认缩略图已显示，再放行大图并检查淡入。返回位置测试直接点击可见卡片中心，避免定位器点击前的二次滚动。
- 本地 main 基线为 `2edd95c`，开始时已领先本地远端跟踪分支 3 个提交。代码与文档改动不走 `make deploy`，不要自动提交、推送或覆盖本地更改。
