# PhotoSwipe 第五阶段 10 交接（2026-12-30）

## 1. 当前总目标与验收标准

完成[第五阶段桌面查看工具](docs/photoswipe-improvements.md)，使相册和当日灯箱支持全屏、倍率显示、逐级缩放与按序号跳转，并保持快捷键隔离、音乐连续、历史层级和焦点恢复。**01–10 均已完成本地验收。** 下方记录中的待办和工作区状态属于历史快照。

## 2. 已完成改动清单

- 新增 `src/scripts/lightbox-desktop.ts`。由 `registerDesktopTools` 管理大于 900px 的桌面断点与按键。`registerFullscreen` 保留播放器并只退出本灯箱申请的全屏。`registerZoom` 以适应屏幕为 100%，使用 PhotoSwipe 的缩放中心、动画与上限。`registerJump` 校验序号，按本次完整顺序调用 `goTo`。
- `src/scripts/lightbox-controls.ts` 的 `registerLightboxControls` 接入桌面操作，协调跳转、信息与分享面板，处理输入、播放器、模态弹窗、组合键、Tab 和 Esc。`src/styles/global.css` 补充桌面工具、输入框、校验提示和全屏拒绝提示。
- `tests/browser.e2e.ts` 增加 `openDesktopViewer`、`viewerButton`、`zoomRatio` 和 13 项“桌面看图”用例，补充单图和跨断点控件检查。`README.md`、`docs/photoswipe-improvements.md` 更新用法、验收与实测，本文件保留原交接。
- 本地 `main` 在 `3f00b4c`，领先本地跟踪的 `origin/main` 7 个提交。原有的 08、09 及播放器改动均保留，本次未暂存、提交、推送或部署。

## 3. 已运行验证与真实结果

- 旧构建首批 5 项新增测试均失败，缺少桌面入口。随后修正了连续缩放不能精确还原、窗口缩窄丢失焦点和全屏请求被拒时无反馈的问题。当前无未解决的测试失败。
- `bun --bun run format`、`bun --bun run format:check`、`bun --bun run check`、`bun --bun ./node_modules/typescript/bin/tsc --noEmit`、`make check-videos`、`git diff --check` 通过。Astro 检查 78 个文件，无错误、警告或提示。
- `MEDIA_DIR='' bun --bun run test:all` 通过 53 项基础测试、7 页构建、9 项产物检查和 144 项 Chromium 测试。`PLAYWRIGHT_BROWSERS_PATH=/tmp/us-playwright TEST_WEBKIT=1 bun --bun run test:e2e` 通过 144 项 WebKit 测试。各 1,486 个断言，无失败或跳过。13 项新增用例另在每个引擎连续跑 3 次，全部通过。
- 40 组桌面安全区、动效与全屏布局检查通过。两引擎各 3 次全屏缩窄并重新打开也通过。仍有 Biome 两条原配置提示和 Vite 字体路径运行时解析提示。未覆盖真机 Safari、系统级全屏快捷键、实际读屏软件或线上环境。

## 4. 未完成事项与下一步第一条指令

1. 五个阶段均已验收，无待实现事项。接手时先运行 `git status --short --branch -uall && git diff --check`，核对工作区，注意新增的 `src/scripts/lightbox-desktop.ts` 还未跟踪。
2. 用户需要补充设备验收时，可在真机 Safari 复核全屏退出、键盘和读屏反馈。仅预览时使用 `make dev MEDIA_DIR=''`。
3. 仅在用户明确要求时处理正常代码提交或发布。08、09、10 和播放器共用部分样式、文档与测试，不要遗漏未跟踪文件或使用照片专用的 `make deploy`。

## 5. 关键约束与已排雷结论

- 继续使用 Bun、Biome、Astro strict 和 `/us/`。本次未操作外部原图、音频、入库媒体及数据清单。不要在源目录完整性未知时运行 `make media`。
- 全屏使用 `document.documentElement`，确保播放器可见。浏览器可能自行消费 Esc，状态以 `fullscreenchange` 为准。Chromium 全屏中直接调整窗口会报 `To resize minimized/maximized/fullscreen window, restore it to normal state first.`，可用视口模拟检查断点。
- PhotoSwipe 5.4.4 使用严格相等选择双击方向。缩回到下限附近须使用原始 `zoomLevels.initial`。分享与恢复仍按稳定照片标识，跳转序号只适用于本次实际顺序，不重排网格。

---

# PhotoSwipe 第四阶段 09 交接（2026-12-30）

## 1. 当前总目标与验收标准

完成[第四阶段](docs/photoswipe-improvements.md)的图片分档、长相册节点精简与自适应预加载，在弱网和节省流量时减少未查看大图的请求，保持顺序、占位、重试、焦点和连续翻页。**01–09 已通过本地验收。第五阶段 10 尚未实施。** 下方各次交接中的状态为历史记录。

## 2. 已完成改动清单

- 新增 `src/scripts/photo-preload.ts`。由 `photoPreloadMode` 读取网络提示，`registerPhotoPreload` 管理相邻大图加载和方向。节省流量或 2G 及以下只取当前大图，3G 等当前图成功后沿浏览方向预取一张，其他情况沿用默认范围。
- `src/scripts/lightbox.ts` 的 `createLightbox` 在每次打开相册和当日灯箱时注册策略。`src/scripts/photo-preview.ts` 的 `loadSlide` 在受限网络下跳过首页和相册轮播的低优先级预取。
- `src/pages/albums/[slug].astro` 和 `src/scripts/day-grid.ts` 的 `createEntry` 为照片链接设置 `data-astro-prefetch="false"`，避免 Astro 在鼠标按下或恢复焦点时把大图当成页面预取。
- `tests/browser.e2e.ts` 新增 `simulateConnection`、`observePhotoRequests` 和 9 项回归。`tests/assets.test.ts` 逐张核对构建后的预取属性。`README.md`、`docs/photoswipe-improvements.md` 和本文件记录策略、测量方法与验收结果。
- 工作区还保留原有的 08 及音乐播放器改动。当前本地 `main` 在 `3f00b4c`，相对本地跟踪的 `origin/main` 领先 7 个提交。本轮未暂存、提交、推送或部署。

## 3. 已运行验证与真实结果

- 旧构建复现了点击时重复请求和受限网络下仍预取三张相邻图。只设 `[0, 0]` 仍请求当前图和左右各一张大图。网络切换后多取一张、跨多张误判方向也已修复。
- `bun --bun run format`、`bun --bun run format:check`、`bun --bun run check`、`bun --bun ./node_modules/typescript/bin/tsc --noEmit`、`make check-videos`、`git diff --check` 通过。Astro 检查 77 个文件，无错误、警告或提示。
- `MEDIA_DIR='' bun --bun run test:all` 通过 53 项基础测试、7 页构建、9 项产物检查和 131 项 Chromium 测试。`PLAYWRIGHT_BROWSERS_PATH=/tmp/us-playwright TEST_WEBKIT=1 bun --bun run test:e2e` 通过 131 项 WebKit 测试。9 项新增用例另在两套引擎各重复三次，全过。
- 完成 40 组视口、动效与 DPR 检查和 54 次灯箱对照。固定样本只看一张即退出时，默认、3G、节省流量三档分别请求 4、2、1 张大图，未查看大图分别为 440.3、168.8、0 KiB。节省流量时首次查看新图需等待下载。完整条件和中位数见方案。
- 无未解决的测试失败。保留 Biome 两条配置提示和 Vite 字体路径运行时解析提示。未测试真机 Safari、真实移动网络或线上缓存。

## 4. 未完成事项与下一步第一条指令

1. 第四阶段已完成。接续时先执行 `git status --short --branch -uall && git diff --check`，核对未跟踪的预加载脚本和此前播放器文件。08、09 与播放器共用部分文档和浏览器测试文件。
2. 若明确进入第五阶段，先读方案 10、`src/scripts/lightbox-controls.ts`、`src/scripts/lightbox.ts` 和 `tests/browser.e2e.ts`，评估全屏支持、缩放、按序号跳转和快捷键冲突。先补能复现目标行为的用例。
3. 仅在用户明确要求时处理正常代码提交或发布。不要用 `make deploy`。

## 5. 关键约束与已排雷结论

- 继续使用 Bun、Biome、Astro strict 和 `/us/`。本轮只读已入库媒体，未运行 `make media`。提交 `3f00b4c` 中 6 本相册的 321 张照片均已有中间图。07 交接中的旧清单数量只适用于当时的快照，外部原图是否完整仍需在再次同步前单独确认。
- PhotoSwipe 5.4.4 的相邻节点和额外预取走不同路径。保留两侧占位图，避免空图解码，预取直接使用灯箱缓存。网络变化只影响后续请求。不要移除完整网格链接或改变 400px 的观察范围。

---

# PhotoSwipe 第四阶段 08 交接（2026-12-29）

## 1. 当前总目标与验收标准

完成第四阶段 08 的大相册节点精简，详情页 hero 只维护当前、前一张和后一张节点，保留完整灯箱入口、随机顺序、封面转场、缩放起点、关闭定位和跨页释放。**08 的代码、构建、Chromium 与 WebKit 回归已通过。09 自适应预加载尚未实施。**

## 2. 已完成改动清单

- `src/pages/albums/[slug].astro` 的 hero 模板只输出服务端初始封面，避免为整本相册生成 245 个 slide 和 420 个图片节点。网格链接仍完整保留。
- `src/scripts/shuffle-album.ts` 在正式页面从完整网格链接计算随机顺序和封面，写入 `data-hero-cover`。旧测试夹具或缺少 PhotoSwipe 尺寸的旧清单保留原排序路径。
- `src/scripts/album-hero.ts` 新增有限 hero 节点池，从网格入口读取照片地址、构图、占位图和图注，按当前索引维护最多三个 slide，自动前进时只低优先级预取下一张，`teardownAlbumHero` 清理定时器和监听器。
- `tests/browser.e2e.ts` 新增“大相册只保留三张轮播节点”用例，并更新有限节点与完整灯箱顺序断言。
- `README.md`、`docs/photoswipe-improvements.md` 记录 08 的实现、测量、边界和回归结果。当前未提交、未推送、未部署，工作区还保留用户此前音乐播放器改动。

## 3. 已运行验证与真实结果

- 390×844、DPR 2 的 `us` 相册从 1,882 个 DOM 节点降到 1,224 个，hero slide 从 245 个降到 3 个，hero 图片节点从 420 个降到 5 个，首屏仍只加载 2 张媒体图片。浏览器 `performance.memory` 在本机返回量化固定值，未作为收益结论。
- `bun --bun run check`、`bun --bun ./node_modules/typescript/bin/tsc --noEmit`、`git diff --check` 通过。Biome 保留现有 schema 版本和 `recommended` 弃用提示。
- `bun test` 通过 53 项基础测试。最终构建执行 `MEDIA_DIR='' bun --bun run test:all` 的基础、构建、产物与 Chromium 结果为 53、7、9、122 项全部通过。
- `PLAYWRIGHT_BROWSERS_PATH=/tmp/us-playwright TEST_WEBKIT=1 bun --bun run test:e2e` 通过 122 项 WebKit 测试、1,213 个断言，无失败或跳过。新增用例覆盖有限节点、完整末张直达、封面边界和照片预览。
- 未测试真机 Safari、线上缓存命中和完整原图源目录上的中间档生成。没有运行 `make media`，未改写入库媒体清单。

## 4. 未完成事项与下一步第一条指令

1. 先运行 `git status --short --branch -uall && git diff --check`，确认 08 的页面、脚本、测试和文档改动没有混入媒体产物，并保留音乐播放器未提交改动。
2. 若继续第四阶段 09，先阅读 `docs/photoswipe-improvements.md` 的 09 方案和 `src/scripts/lightbox.ts` 的 PhotoSwipe 初始化，测量当前默认相邻预加载与页面轮播预取的请求、等待和无用流量，再决定是否实现。
3. 若不做 09，更新方案中 09 的决定和本交接，等待用户明确提交、推送或部署。不要运行 `make deploy`。

## 5. 关键约束与已排雷结论

- 继续使用 Bun、Biome、Astro strict 和 `/us/`。不碰仓库外原始照片、音乐或已入库媒体，不使用现有 WebP 作为原图，不在源目录不完整时运行 `make media`。
- PhotoSwipe 的 `children: 'a[data-pswp]'` 依赖完整网格入口，hero 节点池不能移除网格链接。节点池索引必须和网格顺序一致，当前照片、前后相邻照片之外的 slide 不能留在 DOM。
- 服务器初始封面仍保留首图转场和无脚本显示。客户端完成 shuffle 后再重建节点池，并在带 `?photo=` 的入口为活动 slide 设置共享封面缩略图，避免缩放起点和预览背景退化。
- 旧的轻量测试夹具没有 `data-pswp-width` 和 `document.createElement`，保留兼容排序/轮播路径只是测试兼容，不影响正式页面的有限节点池。

# 音乐按钮和自动播放优化交接（2026-12-29）

## 1. 当前总目标与验收标准

完成音乐播放器前三阶段，保证首次恢复可靠、播放和暂停可直接操作、关闭自动播放零音频请求、刷新续播和跨页连续。前三阶段已通过本地验收，尚未提交、推送或部署。下方原 PhotoSwipe 交接完整保留，属于另一项任务。

## 2. 已完成改动清单

- `docs/music-player-improvements.md`、`README.md` 记录问题、阶段、决策、使用说明和双引擎验证。
- `src/components/MusicPlayer.astro`、`src/styles/global.css` 增加独立唱片和歌单按钮、进度环、加载和错误反馈、上一首、44px 操作区域及灯箱避让。
- `src/scripts/music-player.ts` 的 `initMusicPlayer`、`setState`、`play`、`togglePlayback`、`seekTo`、`revealTrack` 处理点击恢复、请求失效、按需加载、定位、跨页和状态同步。
- `src/scripts/player-preferences.ts` 的 `resolvePlayerPrefs`、`readPlayerPrefs`、`savePlayerPrefs` 处理稳定 ID、旧下标、进度和受限存储。
- `tests/player-preferences.test.ts`、`tests/browser.e2e.ts` 新增偏好和真实操作测试，包含 `blockedPlayer`、`waitForMusic` 和按需加载检查。本文件新增本节。

## 3. 已运行验证与真实结果

- `bun run format`、`bun run format:check`、`bun run check`、`git diff --check` 通过。Biome 有两条原配置迁移信息，Astro 0 错误和警告。
- `MEDIA_DIR='' bun run test:all` 通过 53 项基础测试、7 页构建、9 项产物检查和 121 项 Chromium 测试。
- `PLAYWRIGHT_BROWSERS_PATH=/tmp/us-playwright TEST_WEBKIT=1 bun run test:e2e` 121 项通过。双引擎各 25 项专项也通过。独立上下文不改写 play 方法时，两引擎首次轻触背景均播放，关闭偏好均为零音频请求。
- 当前无失败。中途 WebKit 慢网和两项 Chromium 相册用例曾报 `TimeoutError: goto: Timeout 7000ms exceeded.`。慢网改为 DOM 绑定后操作，后两项单独复测与全量重跑通过。

## 4. 未完成事项与下一步第一条指令

1. 先运行 `git status --short --branch`，阅读 `docs/music-player-improvements.md`。前三阶段已完成，不重复实现。没有收到发布指令。
2. 可选真机复核 iOS Safari 和 Android Chrome 上的触屏、切后台和耳机中断。第四阶段仅是备选方案，等用户指定范围。
3. 如果用户要接续旧的 PhotoSwipe 工作，按下方原记录处理。

## 5. 关键约束与已排雷结论

只用 Bun、Biome 和本地媒体，勿动原始照片音频，代码改动不能使用 `make deploy`。保留 `transition:persist` 和灯箱焦点顺序。触屏的 pointerdown 可能早于激活，禁止全局按键触发音乐。模拟首次拒绝时只拦第一次请求，避免覆盖刷新后已保存的偏好。慢网拦截不要等待整个页面 load。

---

# PhotoSwipe 第四阶段 07 交接（2026-12-29）

## 1. 当前总目标与验收标准

完成第四阶段 07 的 960px 中间图接入，在手机单列和较小总览中按设备像素比选择合适档位，保留 600px 总览、1800px 灯箱、照片顺序、转场与旧清单兼容。**07 的代码、样本测量、构建和双引擎回归已通过，08–10 尚未实施。**

## 2. 已完成改动清单

- `scripts/optimize-images.ts` 新增可选 `medium`、`mediumWidth`、`mediumHeight` 字段，并从仓库外原图独立生成 `-medium.webp`（最大宽度 960px、质量 78），沿用内容哈希、增量复用和陈旧产物清理。
- `src/lib/media.ts` 扩展 `PhotoMedia`。新增不携带媒体清单的 `src/lib/photo-srcset.ts`，统一生成按宽度排序的候选并在同宽时保留更清晰的后档，`media.ts` 仅重导出给服务端调用者。`src/pages/albums/[slug].astro` 和 `src/scripts/day-grid.ts` 使用该生成器，避免日历客户端捆绑完整媒体清单。`src/lib/calendar-data.ts` 把中间图与尺寸传入当日清单。
- `tests/images.test.ts` 验证 2,400px 源图生成 960×640，中间图从 480px 源图不放大。`tests/assets.test.ts` 验证三档 `srcset`、旧清单回退和日历字段。
- `README.md`、`docs/photoswipe-improvements.md` 和本文件记录 07 的实现、样本体积、PSNR、DPR 选择和源目录边界。
- 当前未提交、未推送、未部署。没有改写入库的 `public/media`、`src/data/media-manifest.json` 或相册配置，因为默认 `MEDIA_DIR` 目前只有 `kl/` 的 21 张原图，若全量运行会触发防清空风险并删除另外 305 张已入库照片。

## 3. 已运行验证与真实结果

- 以 3 张仓库外 HEIC 原图在临时目录生成 600/960/1800px 候选。960px 相对 1800px 分别减少 50.9%、47.2% 和 51.8%，对 960px 无损缩放参考的 PSNR 为 41.18、38.11、40.06 dB。Chromium 临时服务在 390px 单列与 1440px 三列、DPR 1/2/3 均选择 600/960/1800px，灯箱仍使用 1800px。
- `bun --bun run format:check`、`bun --bun run check`、`bun --bun ./node_modules/typescript/bin/tsc --noEmit`、`make check-videos`、`bun test` 均通过。基础测试 41 项，Astro 检查 70 个文件。
- `MEDIA_DIR='' bun --bun run test:all` 通过 41 项基础测试、4 页构建、9 项产物检查、113 项 Chromium 测试。`PLAYWRIGHT_BROWSERS_PATH=/tmp/us-playwright TEST_WEBKIT=1 bun --bun run test:e2e` 通过 113 项 WebKit 测试。两引擎各 1,130 个断言，无失败或跳过。
- 未测试真机 Safari、线上缓存命中和完整原图集。Biome 原有 schema 版本与 `recommended` 弃用提示，以及 Vite 字体路径运行时解析提示仍存在。

## 4. 未完成事项与下一步第一条指令

1. 先执行 `git status --short --branch -uall && git log -3 --oneline && git diff --check`，确认 07 的 8 个代码/测试路径和 3 个文档路径仍在工作区，未误改媒体产物。
2. 进入 08 前阅读第四阶段方案中“精简长相册节点”，以及 `src/scripts/album-hero.ts`、`src/scripts/init.ts`、`src/scripts/photo-preview.ts`、`src/scripts/gallery-mode.ts` 和 `tests/browser.e2e.ts`。先用浏览器测量 245 张相册当前节点数、首屏请求、长任务与内存，再设计只维护当前/前后轮播节点的方案，必须保留完整灯箱链接和随机顺序。
3. 若要把 07 的中间图真正发布，先补齐与 `albums.json` 对应的全部原图源，再运行 `make media` 并比较清单、产物增量和双引擎回归。不能用现有 1800px WebP 作为原图输入，也不能在源目录不完整时运行全量媒体处理。

## 5. 关键约束与已排雷结论

- 继续使用 Bun、Biome、Astro strict 和 `/us/`。不触碰仓库外源素材，不手改媒体清单，不走 `make deploy`。07 仅生成临时候选，没有写入正式媒体产物。
- `medium`、尺寸字段均为可选，旧清单通过 `photoSrcset` 回退到 thumb/large。相同宽度时后出现的更清晰档位覆盖前者，避免小源图产生重复候选。灯箱链接保持 large，不能把中间图用于 PhotoSwipe 原图。
- 默认 `MEDIA_DIR` 只含 21 张 `kl` 原图，而正式清单有 326 张照片。全量 `make media` 会按防清空保护中止或清理缺失照片，必须先确认完整源目录。

---

# PhotoSwipe 第三阶段交接（2026-12-29）

## 1. 当前总目标与验收标准

完成[第三阶段 05 相册单张分享和 06 照片信息](docs/photoswipe-improvements.md)，让单张链接在重排、刷新及前进后退时定位同一张，信息只读取实际字段，并能跳至拍摄日。**第三阶段 5 项验收全部通过，累计完成 01–06。**

## 2. 已完成改动清单

- 新增 `src/scripts/album-history.ts`。由 `albumHistory` 管理相册与灯箱两层记录，`requestedCover` 保留刷新前的初始封面，`albumPhotoAddress` 生成单张地址。`src/layouts/BaseLayout.astro` 在 ClientRouter 前注册监听，`src/scripts/shuffle-album.ts` 用记录恢复封面。`src/scripts/init.ts` 的 `initGalleries` 在换页后先排好网格并初始化轮播。
- `src/scripts/lightbox.ts` 的 `createLightbox`、`cancelViewer`、`teardownLightbox` 处理直达、等待取消、重试、后退及快速前进。`src/scripts/calendar-share.ts` 的 `registerPhotoShare` 共用成功提示和复制框，保留日历原地址。`src/scripts/lightbox-controls.ts` 的 `registerLightboxControls`、`moveFocus` 管理信息、分享、Tab 和 Esc。`src/scripts/music-player.ts` 的 `initMusicPlayer` 在焦点进入灯箱时收起播放器面板。
- 新增 `src/scripts/lightbox-info.ts`，`registerPhotoInfo`、`renderInfo` 按当前照片更新字段与当日链接。`src/pages/albums/[slug].astro`、`src/lib/calendar-data.ts` 的 `calendarFiles`、`src/scripts/day-grid.ts` 的 `createEntry` 区分拍摄日、画面描述和图注。`src/styles/global.css` 调整窄屏、独立滚动、焦点环、安全区和重试位置。
- `tests/browser.e2e.ts` 新增 16 项并更新已有历史与工具栏断言，`tests/assets.test.ts` 逐张核对入口和日期分组。`README.md`、`docs/photoswipe-improvements.md` 和本文件同步操作说明与验收记录，旧交接原文保留在下方。
- 按用户要求将 01–06 的实现、测试和文档合并为一次本地提交，覆盖 24 个文件，父提交为 `ee6125e`。未推送、未部署。下方各阶段的工作区状态为历史记录。

## 3. 已运行验证与真实结果

- 修改前，05 的首批 7 项和 06 的首批 5 项分别复现缺少相册分享、直达、历史层和信息入口。额外复现了 WebKit 播放后面板未收起、直达等待中后退失焦、从拍摄日返回时轮播起点错误、重试提示遮挡。首次全量中新用例遇到末张恰好是隐藏封面，已让网格断言选取两端都有可见入口的一段。上述回归全部通过。
- Bun 1.5.0、PhotoSwipe 5.4.4。`bun --bun run format`、`bun --bun run format:check`、`bun --bun run check`、`bun --bun ./node_modules/typescript/bin/tsc --noEmit`、`make check-videos` 通过。Astro 检查 69 个文件，0 错误、警告和提示。
- `MEDIA_DIR='' bun --bun run test:all` 通过 39 项基础、4 页构建、8 项产物和 Chromium 113 项。`PLAYWRIGHT_BROWSERS_PATH=/tmp/us-playwright TEST_WEBKIT=1 bun --bun run test:e2e` 通过 WebKit 113 项。每套引擎 1,130 个断言，无失败或跳过。新增 16 项另用 `--rerun-each 3` 各通过 48 次。
- 额外通过 112 组相册布局及命中检查，以及临时站点的 12 组图注和描述组合。未测试真机 Safari、实际读屏软件或线上站点。保留两条既有 Biome 配置提示和 Vite 字体运行时解析提示。

## 4. 未完成事项与下一步第一条指令

1. 本次 05、06 已完成。下次先执行 `git status --short --branch -uall && git log -3 --oneline && git diff --check`，核对本地提交和工作区，再阅读[第四阶段方案](docs/photoswipe-improvements.md)。
2. 用户要求进入第四阶段时，先做 07 的对照。阅读 `scripts/optimize-images.ts`、`src/lib/media.ts`、`src/pages/albums/[slug].astro`、`src/lib/calendar-data.ts`、`src/scripts/day-grid.ts` 和相关测试。先用隔离样本检查 960px 档的尺寸、画质、传输量与仓库增量，不能把已有 WebP 的二次编码结果当作原图试验。
3. 再评估 08 的首屏节点精简，保留完整灯箱顺序和所有照片入口。09 依实测收益决定，10 属可选增强。07–10 尚未实施。

## 5. 关键约束与已排雷结论

- 保持 Bun、Biome、Astro strict 和 `/us/`。本轮只读入库素材，未改照片、音频及数据清单。本次仅本地提交，不推送、不部署，不走 `make deploy`。WebKit 临时缓存过期时可用 Bun 重新安装。
- 普通 `?photo=<文件名>` 只指定首图，`&view=1` 才直达灯箱。历史记录保留 Astro 及其他组件的字段。正常点击成功后才加层，直达先补相册层，翻页只替换。后退触发的关闭不能再退一次。恢复顺序以当前 DOM 和文件名为准，不能使用旧序号或重排浏览中的网格。
- 当前清单只记录处理后的展示尺寸，未提供原图尺寸。相册日期不能代替拍摄日。信息面板只显示明确填写的描述和图注，缩略图替代文字可以回退。WebKit 在模块被拦截时可能延迟 load，慢网后退测试等导航提交再放行请求。短横屏失败时，重试占用图注位置，完整内容可在信息中滚动查看。

---

# PhotoSwipe 第二阶段交接（2026-12-29）

## 1. 当前总目标与验收标准

完成 [PhotoSwipe 与照片查看页优化方案](docs/photoswipe-improvements.md) 第二阶段 03、04。相册和当日照片可收起、找回看图控件，保留缩放和翻页，退出入口唯一，键盘、音乐和读屏状态互不干扰。**第二阶段 5 项验收已通过，累计完成 01–04。** 下一阶段为 05 相册单张分享和 06 照片信息。

## 2. 已完成改动清单

- 新增 `src/scripts/lightbox-controls.ts`。`registerLightboxControls` 管理开场、唯一返回按钮、显隐和背景隔离，`bindGestures` 处理鼠标单击与双击及取消，`moveFocus` 管理灯箱和播放器的 Tab 顺序，`describePhotos`、`bindZoomLabel` 更新图注、读屏状态和操作名称。
- `src/scripts/lightbox.ts` 的 `createLightbox` 接入上述控件，移除默认关闭按钮和重复的焦点处理。`src/scripts/calendar-share.ts` 的 `registerPhotoShare` 返回清理函数，收起时作废迟到的复制回调。`src/scripts/music-player.ts` 的 `initMusicPlayer` 更新展开与收起名称，收起后恢复焦点，键盘回到灯箱时收起面板。
- `src/styles/global.css` 更新显隐、焦点环、44px 按钮、图注、安全区、分享框与播放器布局，禁止看图时滚动底页。`tests/browser.e2e.ts` 新增 11 项用例，补充单图、失败和日历分享断言。`README.md` 和 `docs/photoswipe-improvements.md` 更新操作与验收记录，`HANDOFF.md` 保留前一阶段原文。
- 本地 `main` 仍在 `ee6125e`，领先本地跟踪的 `origin/main` 3 个提交。两阶段工作区合计 15 个变动路径，含未跟踪的方案、`lightbox-controls.ts`、`lightbox-feedback.ts`。未暂存、未提交、未推送、未部署。

## 3. 已运行验证与真实结果

- 修改前触屏轻触后透明度仍为 1，重复关闭按钮仍存在，320px 下返回按钮不足 44px。排查过程中另复现开场结束和延迟单击抢焦点、PageDown 使底页滚动 804px、568×320 横屏控件重叠。对应回归已通过。
- Bun 1.5.0、PhotoSwipe 5.4.4。`bun --bun run format`、`bun --bun run format:check`、`bun --bun run check`、`bun --bun ./node_modules/typescript/bin/tsc --noEmit`、`make check-videos` 通过。Astro 检查 67 个文件，0 错误、警告和提示。
- `MEDIA_DIR='' bun --bun run test:all` 通过 39 项基础测试、4 页构建、8 项产物和 Chromium 97 项。`PLAYWRIGHT_BROWSERS_PATH=/tmp/us-playwright TEST_WEBKIT=1 bun --bun run test:e2e` 通过 WebKit 97 项。两引擎各 952 个断言，无跳过或失败。新增 11 项另用 `--rerun-each 3` 各通过 33 次。
- 检查 9 个视口、正常和减少动效、模拟安全区与控件实际命中。Chromium 另用多点触摸输入验证双指放大、横滑和下拉退出。未测试真机 Safari、实际读屏软件或线上站点。保留 Biome 原有两条配置提示和 Vite 字体运行时解析提示。

## 4. 未完成事项与下一步第一条指令

1. 先执行 `git status --short --branch -uall && git log -3 --oneline && git diff --check`，阅读 [第三阶段方案](docs/photoswipe-improvements.md)、`src/scripts/lightbox.ts`、`src/scripts/lightbox-controls.ts`、`src/scripts/calendar-share.ts`、`src/scripts/calendar-history.ts`、`src/scripts/transitions.ts` 和 `tests/browser.e2e.ts`。
2. 用户要求进入下一阶段后先做 05。先验证普通 `?photo=` 只选封面，再确定单张直达标记，补充乱序、失效标识、剪贴板降级、关闭和历史前进后退测试。复用现有分享和焦点逻辑。
3. 再做 06。区分处理尺寸与原图尺寸、描述与图注，只展示已有信息。完成双引擎全量验证后再勾选。05–10 均未实施。

## 5. 关键约束与已排雷结论

- 继续使用 Bun、Biome、Astro strict 和 `/us/`。只使用已入库产物，不碰仓库外的原始照片或音乐。延续暂不提交、推送和部署的要求，含代码的变更不走 `make deploy`。
- PhotoSwipe 在开场结束才绑定默认键盘，自动聚焦会覆盖开场期间的用户操作。灯箱和播放器现在共用 Tab 范围，背景通过 `inert` 隔离，退出交给相册或日历恢复最后一张。新增可交互元素时同步检查 `moveFocus`、Esc 优先级和隐藏状态。
- 只在开场结束补一次显示标记，不能在翻页、缩放或旋转时强制显示。只检查透明度或点击中心会漏掉不可见按钮和提示气泡，需同时检查焦点、辅助功能树、命中及边界。WebKit 临时缓存失效时用 Bun 重新安装。

---

# PhotoSwipe 第一阶段交接（2026-12-29）

## 1. 当前总目标与验收标准

完成 [PhotoSwipe 与照片查看页优化方案](docs/photoswipe-improvements.md) 第一阶段 01、02，关闭后能从最后一张接着看，慢网可以取消，模块和单张图片失败都能重试，转场、音乐及日历历史保持正常。**7 项验收已全部通过。** 后续从第二阶段 03、04 开始。

## 2. 已完成改动清单

- `src/scripts/lightbox.ts` 的 `createLightbox`、`loadModule`、`cancelPendingViewer`、`prepareLightboxNavigation` 处理实际网格的翻图通知、关闭后焦点、隐藏封面、连续点选和路由离开。`src/scripts/transitions.ts` 的 `initTransitions` 在准备导航和页面离开时撤销待打开操作。
- `src/scripts/gallery-mode.ts` 的 `focusAlbumPhoto` 处理可见范围、焦点和转屏。`src/scripts/album-hero.ts` 的 `initAlbumHero` 收到 `lightbox:hero` 后通过原有 `show` 恢复对应封面。`src/env.d.ts` 补齐事件类型。
- 新增 `src/scripts/lightbox-feedback.ts`，`showOpening` 负责延迟提示、取消和模块重试，`registerPhotoRetry` 保留预览并通过 `refreshSlideContent` 单独刷新当前图。`src/scripts/calendar-dialog.ts` 的 `initCalendarDialog` 在日历状态栏提供原照片重试，保留原有逐层历史。`src/styles/global.css` 增加提示和操作按钮样式。
- `tests/browser.e2e.ts` 增加 `turnPhoto`、`albumFocus`、`finishModule` 和 15 项浏览器用例，扩展原有单图、轮播暂停和右栏定位断言。`README.md` 补充操作说明，`docs/photoswipe-improvements.md` 记录验收结果，`HANDOFF.md` 在历史交接前添加本节。
- 接手时本地 `main` 在 `ee6125e`，领先本地跟踪的 `origin/main` 3 个提交，已有三份未提交文档。当前合计 12 个变动路径，包含未跟踪的方案与新脚本。未暂存、未提交、未推送、未部署。

## 3. 已运行验证与真实结果

- 修改前新增测试复现第 8 张退出后焦点回到第 2 张、隐藏封面无焦点、转屏后照片移出视口、Esc 取消后仍弹出灯箱和缺少重试按钮。关闭动画中后退也曾出现旧页重新获得焦点。对应回归已通过。
- Bun 1.5.0、PhotoSwipe 5.4.4。`bun --bun run format`、`bun --bun run format:check`、`bun --bun run check`、`bun --bun ./node_modules/typescript/bin/tsc --noEmit`、`make check-videos` 通过。Astro 检查 66 个文件，0 错误、警告、提示。
- `MEDIA_DIR='' bun --bun run test:all` 通过基础 39 项、4 页构建、产物 8 项、Chromium 86 项。`PLAYWRIGHT_BROWSERS_PATH=/tmp/us-playwright TEST_WEBKIT=1 bun --bun run test:e2e` 通过 WebKit 86 项。两引擎各 780 个断言，无失败或跳过。
- 另在相同构建上跑 8 个视口 × 2 种动效 × 2 个引擎，共 32 组。模块失败、图片失败、按钮边界和命中、重试解码、相邻翻图后退出位置全部通过。未验证真机 Safari 或线上站点。Biome 原有 schema 版本和 recommended 弃用提示、Vite 字体路径运行时解析提示仍在。

## 4. 未完成事项与下一步第一条指令

1. 新会话先执行 `git status --short --branch -uall && git log -3 --oneline && git diff --check`，核对上述路径和提交状态。阅读 [方案第二阶段](docs/photoswipe-improvements.md) 和 `src/scripts/lightbox.ts`、`src/scripts/lightbox-feedback.ts`、`src/styles/global.css`、`src/scripts/music-player.ts`、`tests/browser.e2e.ts`。
2. 用户要求继续下一阶段时从 03 开始。在浏览器用例中复现轻触后工具栏仍然可见，保留首次打开动画被打断时能找回控件的保护。覆盖手势、键盘、播放器 Esc 和减少动效。
3. 再做 04，合并重复返回入口，区分相册与当日照片的返回名称，检查中文名称、44px 触控区域、320px 窄屏与 915×412 横屏。完整回归通过后再勾选。03–10 均未实施。

## 5. 关键约束与已排雷结论

- 继续使用 Bun、Biome、Astro strict 和 `/us/`。只用已入库的处理产物，不触碰仓库外源素材或手改媒体清单，不走 `make deploy`。沿用暂不提交、推送、部署的要求。
- 保留动态导入和 PhotoSwipe 的请求编号保护。取消等待时清除 `shouldOpen` 并移除监听器。浏览器仍可能完成模块下载。路由离开时抑制焦点恢复与等待关闭动画分开处理，避免相互阻塞。
- WebKit 转屏会自行调整滚动值。判断照片是否仍可见需考虑原可见范围和分栏后的页底。下拉测试等待背景实际变淡后再松手。测试图片失败时留意浏览器复用已解码资源，额外视口验证仅在测试页面为目标图片设置独立查询参数，等缩略图加载完成再测。临时 WebKit 缓存若失效可用 Bun 重新安装。

---

# PhotoSwipe 与照片查看页交接（历史方案，2026-12-29）

## 1. 当前总目标与验收标准

本轮只记录 [PhotoSwipe 与照片查看页优化方案](docs/photoswipe-improvements.md)，已完成 5 个阶段、10 个事项的现状、实测、建议与验收清单。**优化尚未实施。** 后续目标是从最后查看的照片继续浏览，弱网可取消和重试，保留转场、日历历史与音乐连续性。完成各阶段需通过对应新增用例与两套浏览器回归。

## 2. 已完成改动清单

- 本地 `main` 位于 `ee6125e`，相对本地跟踪的 `origin/main` 领先 3 个提交，依次是日历 `f7f1adb`、影像 `defe223`、TypeScript 迁移 `ee6125e`。23 个客户端脚本与封面同步测试已迁移。下方旧记录中的未提交状态和 JavaScript 源路径属于历史信息，当前以 TypeScript 文件为准。
- 新增 [docs/photoswipe-improvements.md](docs/photoswipe-improvements.md)，记录 01–10 的优先级、复现方法、代码入口、验收和性能试算。建议先完成 01–08，09 按实测收益决定，10 为可选增强。
- [README.md](README.md) 的“布局与看图”增加方案入口。`HANDOFF.md` 顶部增加本节，分隔线以下原文保留。本轮仅上述 3 个文档，未提交、未推送、未部署。

## 3. 已运行验证与真实结果

- **迁移提交前的基线**　Bun 1.5.0。`bun --bun run format:check`、`bun --bun run check` 和 TypeScript `tsc --noEmit` 通过，Astro 检查 65 个文件，0 错误、警告和提示。`MEDIA_DIR='' bun --bun run test:all` 通过基础 39 项、构建 4 页、产物 8 项、Chromium 71 项。`PLAYWRIGHT_BROWSERS_PATH=/tmp/us-playwright TEST_WEBKIT=1 bun --bun run test:e2e` 通过 WebKit 71 项。Biome 原有两条配置信息和 Vite 字体路径运行时解析提示仍在。
- **提交后的专项复现**　用 Bun 本地服务和 Playwright 测试已有构建。两引擎均出现第 2 张翻至第 8 张后 Esc 回到第 2 张、等待模块时 Esc 无法取消、相册模块失败无提示、大图失败只显示 “The image cannot be loaded”、轻触后顶栏仍显示。旧回归未覆盖这些情形。未测真机 Safari 或线上站点。
- **性能样本**　245 张相册约 1,861 个 DOM 元素。390px 宽、DPR 2 的单列样本选择了 1800px 图。抽样 25 张已处理 WebP，内存缩至 960px 后均值约 178 → 53 KiB。约 70% 是单图试算，正式收益需要外部原图验证。
- **本轮文档检查**　用 Bun 检查 5 个阶段、10 个连续编号、25 条未勾选验收项、方案与新增入口的本地链接及旧交接原文。`git diff --check` 及新增文件空白检查通过。文档阶段未重跑应用测试。

## 4. 未完成事项与下一步第一条指令

1. 接手时先执行 `git status --short --branch -uall && git log -3 --oneline && git diff --check`，读取本文件和[方案第一阶段](docs/photoswipe-improvements.md)，核对上述文档是否已提交。当前仅完成记录，后续按用户要求进入实施。
2. 获准实施后先做 01。在 [tests/browser.e2e.ts](tests/browser.e2e.ts) 用可见网格链接复现连续翻图后 Esc 的定位问题。比较 [lightbox.ts](src/scripts/lightbox.ts) 的 `createLightbox`、[gallery-mode.ts](src/scripts/gallery-mode.ts) 的 `initGalleryModes` 和 [day-position.ts](src/scripts/day-position.ts) 的 `trackDayPosition`。先让测试复现失败，再修复焦点、定位与隐藏封面回退。
3. 再做 02。拦截首次模块和大图请求，覆盖慢网取消、失败重试、连续点击、离开和前进后退。核对 [calendar-dialog.ts](src/scripts/calendar-dialog.ts) 的日历错误恢复与 [transitions.ts](src/scripts/transitions.ts) 的页面切换。按方案跑完整回归后再勾选验收项。

## 5. 关键约束与已排雷结论

- 相册灯箱绑定 `#album-gallery`，布局切换监听子节点 `#album-photos`。现有翻图和关闭事件只在日历分支转发，向父节点派发事件不会传给子节点。恢复位置时避开路由离开，不能重排网格或丢掉初始封面链接。
- `src/styles/global.css` 强制显示顶栏是为了规避开场动画被打断后找不到返回按钮。调整显隐要保留保护逻辑。PhotoSwipe 模块取消还需阻止迟到打开，不能只隐藏加载提示。已有 `?photo=` 用于首页封面转场，分享直达的独立标记尚未定案。
- 使用 Bun、Biome、Astro strict 与 `/us/`。不操作外部原始素材，不手改已入库的媒体和清单，不使用照片快速部署。临时 WebKit 缓存可能失效。文档与后续代码按用户要求单独提交或发布。

---

# 旅行相册与影像优化第二阶段交接（2026-12-29）

## 1. 当前总目标与验收标准

完成影像首版后的分享与封面失败恢复，并保留影像锚点历史、轮播暂停和短链分 P 修复。验收要求离线校验、格式、类型、构建、产物和双引擎全量回归通过。本节记录最新状态。下文保留此前的影像首版、日历和部署历史。

## 2. 已完成改动清单

- `src/scripts/transitions.js` 的 `saveHomeScroll` 保留原有 Astro 和日历状态，把离开首页时的横纵位置、影像标识和影像行位置写入当前历史记录。`initTransitions` 在历史前进或后退时跳过写入，避免覆盖目的记录。`prepareAlbumTransition` 和 `restoreHomeScroll` 区分旧记录和主动跳转。新点击「在首页查看」仍定位到指定分 P，历史返回可恢复离开时的链接焦点。
- `src/scripts/hero.js`、`src/scripts/album-hero.js` 的 `tick` 分别检查指针悬停与 `:focus-within`。单独移走鼠标或焦点不会撤销另一种暂停条件。
- `scripts/video-remote.ts` 的 `prepareRedirects` 按规范短链复用本批结果，保留清单缓存和每个分 P 的显式参数优先规则。
- `tests/browser.e2e.ts` 新增首页及相册的两条组合暂停测试，以及同一锚点两次进入、连续后退和前进的定位测试。灯箱关闭的恢复测试明确移走焦点和指针。此前同一会话还修正了日历关闭后悬停导致的偶发断言，见下文的续接复验。
- `tests/album-cover-sync.test.js` 的 `FakeElement.matches` 和 `buildDetailDom` 模拟焦点与首图按钮，校验暂停期间封面保持不变。`tests/videos.test.ts` 的 `simulateNetwork` 和新增用例让相同短链第二次请求失败，验证三条作品能共用一次跳转并离线复用。
- `src/components/VideoGrid.astro` 为每条卡片加入稳定锚点分享按钮和封面重试按钮。`src/scripts/video-share.js` 提供剪贴板复制与手动输入框降级，`src/scripts/video-cover-retry.js` 只重试当前封面并保留失败占位。`src/styles/global.css` 增加控件样式并限制长标题的网格溢出，`src/scripts/init.js` 绑定新行为。
- `tests/browser.e2e.ts` 新增分享成功、剪贴板失败降级和封面失败重试三条真实浏览器用例。`README.md`、`docs/video-improvements.md` 记录维护方式和验收范围，`HANDOFF.md` 更新本节。

## 3. 已运行验证与真实结果

- 修复前在 Chromium 和本地脚本跑 4 条新增用例，0 通过、4 失败。横滑位置 628 变成 0，两个轮播在焦点仍保留时切图，同批第二次请求报 `videos[1] 链接解析失败`。第一次全量检查另出现 `unsupported selector part: :focus-within`，确认是单测的模拟 DOM 缺少支持，已补齐，封面同步 9 项通过。
- 单独检查 320、390、600px，Chromium 和 WebKit 均能恢复横向位置 488、628、1027px。390px 额外检查无锚点后退和页面「返回」，也都恢复到 628px。共 10 组通过。两引擎均通过包含灯箱恢复的 5 项针对性检查。
- 本机 Bun 1.5.0，`make check-videos`、`bun --bun run format`、`bun --bun run format:check`、`bun --bun run check` 均通过。类型检查 61 个文件，0 错误、警告和提示。Biome 有两条原有配置提示。
- `bun test` 通过 37 项基础测试，`bun --bun run test:dist` 通过 8 项产物检查，`bun --bun run build` 生成 4 页，Chromium 与 WebKit 浏览器全量各通过 70 项。新增的分享与重试用例分别验证复制成功、剪贴板失败时的可选中地址、清晰图失败后的占位保持和带缓存参数的当前图重试。Biome 保留 schema 版本和 recommended 字段的两条原有提示。WebKit 使用 `/tmp/us-playwright` 临时缓存，未验证真机 Safari、真实抖音跳转或线上部署。

## 4. 未完成事项与下一步第一条指令

1. 先运行 `git status --short --branch -uall && git diff --check`。当前本地 `main` 在 `f7f1adb`，领先本地跟踪的 `origin/main` 一个提交。影像首版和本节新增改动均未暂存、未提交、未推送、未部署。
2. 双引擎复验已通过。若用户要求发布，再按普通代码流程整理全部未提交路径，不能用 `make deploy`。
3. 后续候选是窄窗口横滑操作和首页封面索引精简。首页内联相册数据约 79 KB，整页 gzip 约 12 KB，需先测实际收益。不得自行推断实际旅行时间、片名或图注。

## 5. 关键约束与已排雷结论

- 沿用用户暂不提交的要求。未经明确授权不录入此前仅用于临时验证的链接，不推送，不部署。正式视频列表仍为空。原始媒体在仓库外，只预览使用 `make dev MEDIA_DIR=''`。代码和影像变更不走 `make deploy`。
- 本项目用 Bun 与 Biome。测试使用临时合成素材，禁止在自动化测试、构建与预览中请求真实平台。不要手改媒体产物。保留 `/us/` 前缀、正常及减少动效、音乐连续和会话封面同步。
- Astro 的历史导航在准备阶段已切换到目的记录，不能无条件写回当前位置。只用当前 URL 的锚点无法区分两次访问。暂停逻辑要同时检查悬停和焦点，不能用同一个布尔值相互覆盖。短链清单应保存原始跳转的默认分 P，各条目的覆盖值在解析作品时处理。

---

# 影像外链、相册关联和加载性能交接（历史记录，2026-12-29）

## 1. 当前总目标与验收标准

在无照片源时可靠准备 B 站和抖音封面，支持横竖版展示、可选的影像与相册双向跳转，确保首页初次加载不请求远处封面、站内往返音乐连续、离线构建和两套浏览器全站回归通过。**前三阶段及相册关联、性能回归均已完成本地验收，用户明确暂不提交。** 当前状态以本节为准。下文是此前交接记录。

## 2. 已完成改动清单

- `Makefile` 和 `package.json` 新增 `make videos`、`make videos REFRESH=1`、`make check-videos` 及对应 Bun 入口。开发和构建只做视频离线检查。原 `scripts/fetch-bili-covers.ts` 已由新流程取代并删除。
- `src/lib/videos.ts` 的 `parseTarget`、`shortLink`、`resolveVideos`、`withCovers` 处理 BVID、分 P、抖音长数字编号、规范化、去重与封面必填检查。`src/data/video-manifest.json` 是新生成的空清单，正式 `site.json` 保持空列表。
- `scripts/prepare-videos.ts` 的 `prepare`、`fetchCover` 选择手选图、缓存或 B 站下载。`scripts/video-remote.ts` 的 `prepareRedirects`、`downloadCover` 处理跳转、超时、体积和解码。`scripts/video-covers.ts` 的 `makeCover`、`checkCover`、`publish` 等比生成图片，整批验证后再写文件并清理旧清单中失去引用的 WebP。`scripts/check-videos.ts` 负责离线校验。
- `scripts/optimize-images.ts` 和 `src/lib/media.ts` 移除旧封面处理和查询，照片清理限于 hero 和 photos。未重写入库照片清单、相册配置或媒体。
- `src/components/SiteHeader.astro`、`src/components/VideoGrid.astro`、`src/styles/global.css` 实现按需导航、单条精选、横竖等高并排、分组和手机横滑，复用已有预览和拖动逻辑。
- 续接修复了影像和相册共用的 `src/scripts/scroll-row.js`。在横滑区外松手时，行内收不到本次点击，拖动标记会残留。`initScrollRow` 现在每次按下指针都重置标记，并放行键盘和辅助技术触发的点击。`tests/browser.e2e.ts` 用 `dragVideoRow` 复现行内和行外松手，`mockVideoPages` 拦截新窗口的平台请求。
- `tests/videos.test.ts`、`tests/images.test.ts`、`tests/assets.test.ts`、`tests/video-fixture.ts`、`tests/browser.e2e.ts` 增补真实命令、产物和临时站点回归。自动测试模拟平台响应。
- 本轮新增 `scripts/video-config.ts` 的 `readVideoConfig`，导入和校验脚本从当前工作目录读取关联相册。`src/lib/videos.ts` 的 `resolveVideos` 校验可选的 `albumSlug`，每条影像最多关联一本相册，同一本可含多条。关联只写在站点配置中。修正 `scripts/video-covers.ts` 的 `coverPlan`、`makeCover`、`checkCover`，按校正方向后的宽高统一计算取整尺寸，处理参数变更纳入指纹。
- `src/components/VideoGrid.astro` 分离原生播放和站内链接，在 `src/pages/albums/[slug].astro` 的首图下复用同一组件，只展示该相册关联的作品。`src/styles/global.css` 处理链接命中、焦点与间距。`src/scripts/transitions.js` 的 `saveHomeScroll`、`restoreHomeScroll`、`prepareAlbumTransition`、`initTransitions` 恢复横滑位置、优先定位明确指定的影像锚点，避免套用相册封面转场。
- `tests/videos.test.ts` 覆盖失效关联与小图，`tests/assets.test.ts` 核对双向地址，`tests/video-fixture.ts` 的 `withVideoSite` 支持临时相册详情、关联与 12 张不同封面，`tests/browser.e2e.ts` 验证真实操作和加载范围。`README.md` 和 `docs/video-improvements.md` 补充维护方法、关联规则及验收。
- `README.md`、`AGENTS.md`、`.gitignore` 更新说明。`docs/video-improvements.md` 保留旧版本分析并补充首版实测，`docs/images/video-cover-comparison.webp` 为原有合成裁切对照，`docs/images/video-grid-preview.webp` 为合成插画的正式组件截图。此处更新 `HANDOFF.md`。

## 3. 已运行验证与真实结果

- 已在隔离副本复现旧测试在封面索引缺失时仍通过的问题。新增断言后能准确失败，切换到独立清单后通过。另复现并修复同批导入部分失败残留 WebP、短链显式分 P 被覆盖的问题。
- 续接时两引擎原有 61 项均通过。另在 390px 视口拖出影像横滑区松手，首次回车或切至 1024px 后首次点击均未打开作品。修复前新增用例报 `Timeout 5000ms exceeded while waiting for event "popup"`，修复后两引擎均通过。另在首页相册分别验证行外松手后的回车、窄屏点击和切到宽屏后点击，两引擎共 6 组均进入正确相册。
- Bun 1.5.0 下 `make check-videos`、`bun --bun run format`、`bun --bun run format:check`、`bun --bun run check` 均通过，61 个文件无类型错误、警告或提示。`bun --bun run test:all` 通过 36 项基础、4 页构建、8 项产物、65 项 Chromium。相同构建下 `TEST_WEBKIT=1 bun --bun run test:e2e` 通过 65 项，WebKit 安装在临时目录。两套引擎在 390×800 和 1440×680 的 12 条合成影像首页均未发出首屏封面请求，末张滚动后解码成功，无外部请求。
- 另以两条关联、一条独立的合成作品准备临时站点并运行产物检查，8 项全过。18 组方向及原图尺寸生成 53 个产物，比例和尺寸均符合预期。270×480 的小竖图原来被 JPEG 快速缩放到 28×51，准备后无法通过校验，现为 28×50。
- Biome 保留 schema 版本和 recommended 字段的两条原有提示。Vite 提示 `/us/fonts/lxgwwenkai-bold-title.woff2` 留到运行时解析，字体产物检查和浏览器回归通过。无剩余失败。
- 临时验证了用户授权的两条 B 站播放页，均成功取图、转码。停用外部请求后构建与 8 项产物检查通过。Chromium 和 WebKit 分别检查 320、390、915、1440px，均可解码两张本地封面，播放链接正确，页面未请求第三方资源。抖音跳转使用模拟响应，未测真实抖音作品、平台实际播放、真机 Safari 或线上部署。

### 续接复验（2026-12-29）

- 首次重跑时，Chromium 有 1 项失败。单独运行 `bun test ./tests/browser.e2e.ts -t '日历与当日照片打开期间' --timeout 30000 --rerun-each 15`，原用例 2 次报 `Expected: not "01"`。选日后按 Esc，指针下方重新露出首页轮播。等两帧再推进时钟时，6 次均触发正常的悬停暂停。此时弹窗已关闭，焦点已回到导航。
- 本次仅改动 `tests/browser.e2e.ts` 的这条用例及本记录。分别等待月历和当日弹窗打开，关闭后验证指针悬停时仍暂停、移回导航后恢复。未改轮播和日历逻辑。Chromium 和 WebKit 各连续通过 15 次。另在临时构建副本中逐一停用月历暂停、当日暂停、悬停暂停和移开恢复，两个引擎均在对应断言失败。
- 在临时站点用 4 条合成作品验证共享分 P 封面、跨相册关联、EXIF 竖图和方图。普通导入与 `REFRESH=1` 都未联网，生成 9 个 WebP，清单逐字节一致。构建后 8 项产物检查全过。正式列表仍为空。
- 修正后重跑 `make check-videos`、`bun --bun run format:check`、`bun --bun run check`、`bun --bun run test:all` 和 `TEST_WEBKIT=1 bun --bun run test:e2e` 均通过。基础 36 项、构建 4 页、产物 8 项、Chromium 与 WebKit 各 65 项，无跳过或失败。工作区仍为 30 个变动路径，暂存区为空。

## 4. 未完成事项与下一步第一条指令

1. 恢复时先运行 `git status --short --branch -uall && git diff --check`。本地 `main` 仍为已提交日历的 `f7f1adb`，领先本地跟踪的 `origin/main` 一个提交。影像改动未暂存、未提交、未推送、未部署。
2. 当前无待修的首版问题。若用户要正式录入，按 `README.md` 的影像小节填写经确认的条目，运行 `make videos && make check-videos`。此前两条链接仅限临时验证，不能自动录入。
3. 仅在用户明确要求时处理提交或发布。若提交，注意 30 个变动路径，含新增脚本、清单、测试与两张文档配图，勿遗漏删除旧脚本的改动。首页精选和独立列表待正式作品数量及反馈明确后再评估。

## 5. 关键约束与已排雷结论

- 空列表要隐藏入口。只预览时使用 `make dev MEDIA_DIR=''`，视频改动不走照片快速部署。不改仓库外原始素材。测试不使用真实链接或真实平台登录信息。
- 相册目录改名或移除后要一并更新 `albumSlug`。性能测试两组视口各建页面。同一页反复导航会恢复上一轮的滚动位置，改用 `about:blank` 则会因初始化脚本访问 localStorage 报 `Access is denied for this document.`，这两个方案均已弃用。
- 处理封面必须保留 EXIF 方向和原始比例。手选图缺失直接报错。自动刷新失败沿用有效缓存。各分 P 可共用同一源文件，不能因删除一个分 P 就删除仍有引用的产物。
- 测试站点在 `.astro/` 创建临时目录，使用项目依赖。跨目录软链接整个 node_modules 曾导致 Astro 编译元数据路径不一致。检查懒加载图片应先等设置 src 且实际加载完成再调用 decode。横滑后按左右两侧边界统计完整卡片。测试结束先关页面再清理临时站点，避免迟到的图片请求报 404。

---

# 影像模块分析与日历提交交接（历史记录，2026-12-29）

## 1. 当前总目标与验收标准

记录 B 站与抖音视频外链的封面预处理、响应式布局、现有故障与分阶段验收方案，确保下一位接手者能从 README 打开文档、查看配图并复现实测问题。**分析与文档已完成，影像功能尚未实施。** 下方历史记录中的提交状态以本节为准。

## 2. 已完成改动清单

- 日历四阶段改动已按用户要求提交到本地 `main`，提交为 `f7f1adb`，共 25 个文件。提交后工作区曾确认干净。当前相对本地跟踪的 `origin/main`（`a9a3e67`）领先 1 个提交，未推送、未部署。
- 本轮工作区有 4 个未提交文件。`README.md:139` 新增入口，`docs/video-improvements.md` 新增分析、复现、配置示例、预处理与验收方案，`docs/images/video-cover-comparison.webp` 新增合成灯塔插画裁切对照，`HANDOFF.md` 更新交接。两个新增文件尚未跟踪，暂存区为空。
- 仓库外的独立预览为 `~/Downloads/us-video-review-f7f1adb.html`，可以离线切换样式、视口和条目组合。预览使用虚构片名和合成插画，未加入仓库。文档配图可独立查看。
- 本轮未改业务代码。现有 `src/data/site.json` 的 `videos` 为空，`src/components/VideoGrid.astro` 只处理 BVID。文档提出的双平台链接解析、独立视频清单及 `make videos` 等命令均未实现。

## 3. 已运行验证与真实结果

- 日历提交前后通过 `git diff --cached --check`、`git show --check HEAD`，核对了提交树与暂存树一致。用户已验证，提交时未重跑全套测试。下方日历记录保留此前 Chromium 与 WebKit 各 54 项通过的结果。
- 在隔离副本中使用 Bun 1.5.0 和合成素材执行 `MEDIA_DIR='' bun --bun run build`、`bun run test:dist`。6 条链接生成 6 张 WebP，初始封面索引为空时首页有 6 张卡片、0 张封面，产物测试仍然 7/7 通过。完整同步合成照片再构建后有 6 张封面。更换一张图后，无照片源目录时索引仍指向旧图，完整同步后仍保留旧文件。
- 模拟图片请求返回 HTTP 200 和 HTML，下载脚本写入无效 JPG。连续两次转码报 `Input buffer contains unsupported image format`，第二次运行未重新下载。这是已复现、尚未修复的缓存问题。隔离副本已清理。
- 独立原型在 Chromium 下完成 11 组视口 × 2 套样式 × 7 种内容组合，共 154 个布局检查组合。验证了离线打开、键盘打开对照和 Esc 关闭后恢复焦点。尚未验证真实视频链接取图、正式页面外跳、影像模块的 WebKit 和真机表现。
- 文档通过 `git diff --check`，用临时 Git 索引覆盖新增文件。用 Bun 核对 README 和方案中的 23 个本地链接、源码行号与示例 JSON，用 Chromium 验证渲染后的 6 个表格和配图解码。配图为 1272 × 717 的 WebP，55,992 字节。

## 4. 未完成事项与下一步第一条指令

1. 先运行 `git status --short --branch -uall && git log -1 --oneline && git diff --check`，再读 `docs/video-improvements.md`。核对 4 个文档相关文件，避免遗漏两个新增文件或重复提交日历。
2. 当前只要求记录分析和更新交接。若用户要求提交文档，明确暂存上述 4 个路径，运行 `git diff --cached --check` 后正常提交。推送或部署按用户后续要求处理。
3. 若用户要求开始开发，先读方案第五节，从封面缺失回归测试入手。用 `tests/workspace.ts` 的隔离目录复现无照片源时的清单问题，在 `tests/assets.test.ts` 断言每条视频都有封面，再拆分视频预处理，随后处理双平台链接和横竖布局。

## 5. 关键约束与已排雷结论

- Astro 静态站点使用 `/us/` 前缀、Bun 和 Biome。不要动仓库外原始照片、音乐或已入库的媒体。只看站点可用 `make dev MEDIA_DIR=''`。文档和代码变更不走 `make deploy`。
- `scripts/optimize-images.ts` 的 `processCovers` 在无照片源时只生成文件，随后提前退出。`src/lib/media.ts` 的 `coverMedia` 读取旧清单。`tests/assets.test.ts:50-53` 跳过缺失条目。修复时保留无照片源不改写照片清单、站点和相册配置的约束。
- `scripts/fetch-bili-covers.ts` 的 `exists` 只检查大小，`saveCover` 直接落盘。建议验证图片能解码后再替换缓存，保留手选封面和上次有效产物。两家官方稿件查询接口有授权条件，不保证任意分享链接都能自动取图。
- 9∶16 竖封面裁成 16∶9 仅保留约 31.6% 的画面。390px 视口现有卡片宽 220px，右侧空出 130px。建议按实际方向分组，站内展示本地封面，点击原生外链前往平台观看。

---

# 日历相册四阶段优化交接（历史记录，已提交 f7f1adb）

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
