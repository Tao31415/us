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
