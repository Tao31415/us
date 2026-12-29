# 快速开发 / 照片检查 / 预处理 / 部署入口
# 用法：make help

# 快速部署的 commit message 模板，可用 `make deploy PHOTO_MSG="..."` 覆盖
PHOTO_MSG ?= photos: update photos $(shell date +%Y-%m-%d)

# 原始素材目录（仓库外，不进 git）：hero/相册原图与音频源
MEDIA_DIR ?= /Users/mac/Pictures/us/media
AUDIO_DIR ?= /Users/mac/Pictures/us/audio

.PHONY: help dev check-hero preview-media media deploy audio videos check-videos check-hidden clean-hidden

help:
	@echo "make dev          启动本地 dev 预览（预处理并同步数据 + astro dev）"
	@echo "make check-hero   快速照片检查：hero 照片必须全部为横图（宽 > 高）"
	@echo "make preview-media 只读预览相册、照片和文案变更，不生成图片"
	@echo "make media        快速照片预处理（MEDIA_DIR 原图 → public/media WebP，入库）"
	@echo "make videos       更新视频封面和清单（REFRESH=1 刷新自动封面）"
	@echo "make check-videos 离线校验视频链接、封面和清单"
	@echo "make audio        快速音频处理：统一转 AAC 64k m4a → public/audio（需 ffmpeg）"
	@echo "make check-hidden 统计素材目录中的 macOS 伴随文件与磁盘占用"
	@echo "make clean-hidden 预览清理清单，显式追加 APPLY=1 才删除"
	@echo "make deploy       仅照片变更的快速部署（check-hero → commit → push）"
	@echo ""
	@echo "  make deploy PHOTO_MSG=\"photos: 你的提交信息\"  自定义提交信息"
	@echo "  默认模板: $(PHOTO_MSG)"
	@echo "  make media MEDIA_DIR=/path/to/media             指定图片源目录"
	@echo "  make audio AUDIO_DIR=/path/to/music             指定音频源目录"
	@echo "  make audio AUDIO_EXTRA=\"新歌名.mp3\"              追加单曲（源文件名）"

# 传递 MEDIA_DIR，让 prepare:media 按源目录预处理并同步 manifest/site.json/albums.json
dev:
	MEDIA_DIR="$(MEDIA_DIR)" bun dev

check-hero:
	MEDIA_DIR="$(MEDIA_DIR)" bun scripts/check-hero.ts

preview-media:
	@MEDIA_DIR="$(MEDIA_DIR)" bun scripts/optimize-images.ts --preview

# 先预处理/同步 site.json 的 hero.slides（会移除已删除的图），再校验 hero 横图
media:
	MEDIA_DIR="$(MEDIA_DIR)" bun scripts/optimize-images.ts
	MEDIA_DIR="$(MEDIA_DIR)" bun scripts/check-hero.ts

# 追加的单曲（源文件名，空格分隔），如 make audio AUDIO_EXTRA="新歌名.mp3"
AUDIO_EXTRA ?=

audio:
	AUDIO_DIR="$(AUDIO_DIR)" bun scripts/optimize-audio.ts $(AUDIO_EXTRA)

check-hidden:
	@MEDIA_DIR="$(MEDIA_DIR)" AUDIO_DIR="$(AUDIO_DIR)" bun scripts/clean-hidden.ts

# 只接受本次 make 命令行传入的 APPLY=1，防止继承同名环境变量而误删。
clean-hidden:
ifeq ($(origin APPLY):$(APPLY),command line:1)
	@MEDIA_DIR="$(MEDIA_DIR)" AUDIO_DIR="$(AUDIO_DIR)" bun scripts/clean-hidden.ts --apply
else
	@MEDIA_DIR="$(MEDIA_DIR)" AUDIO_DIR="$(AUDIO_DIR)" bun scripts/clean-hidden.ts --list
endif

videos:
	bun run prepare:videos $(if $(filter 1,$(REFRESH)),--refresh)

check-videos:
	bun run check:videos

deploy: check-hero
	sh scripts/deploy-photos.sh "$(PHOTO_MSG)"
