import { createHash } from 'node:crypto';
import { albums } from './albums';
import { isCalendarDate } from './calendar';
import { type PhotoMedia, photoMedia } from './media';

function fingerprint(input: string) {
  return createHash('sha256').update(input).digest('hex').slice(0, 16);
}

export interface CalendarEntry {
  date: string;
  count: number;
  thumb: string;
  album: string;
  url: string;
}

export type DayPhoto = Omit<PhotoMedia, 'aspect' | 'date'> & {
  id: string;
  album: string;
  href: string;
  alt: string;
  caption: string;
};

// 只在构建阶段读取相册，客户端先取目录，再按需请求其中一天。
export function calendarFiles(base: string) {
  const days = new Map<string, DayPhoto[]>();
  for (const album of albums) {
    for (const photo of album.photos) {
      const media = photoMedia(album.slug, photo.file);
      if (!media) continue;
      const date = isCalendarDate(media.date) ? media.date : 'undated';
      const group = days.get(date) ?? [];
      group.push({
        // 分享链接使用稳定标识。往同一天加照片时不改变已有链接。
        id: fingerprint(`${album.slug}/${photo.file}`),
        album: album.title || album.slug,
        href:
          base +
          'albums/' +
          encodeURIComponent(album.slug) +
          '/?photo=' +
          encodeURIComponent(photo.file),
        thumb: base + media.thumb,
        medium: media.medium ? base + media.medium : undefined,
        large: base + media.large,
        placeholder: media.placeholder ? base + media.placeholder : '',
        width: media.width,
        height: media.height,
        thumbWidth: media.thumbWidth,
        thumbHeight: media.thumbHeight,
        mediumWidth: media.mediumWidth,
        mediumHeight: media.mediumHeight,
        caption: photo.caption ?? '',
        alt: photo.alt ?? '',
      });
      days.set(date, group);
    }
  }
  const files = new Map<string, string>();
  function add(name: string, data: unknown) {
    const body = JSON.stringify(data);
    const key = `${name}-${fingerprint(body)}`;
    files.set(key, body);
    return `${base}calendar/${key}.json`;
  }
  const rows = [...days.keys()].sort().map<CalendarEntry>((date) => {
    const photos = days.get(date) ?? [];
    return {
      date,
      count: photos.length,
      thumb: photos[0].thumb,
      album: [...new Set(photos.map((p) => p.album))].join(' · '),
      url: add(date, photos),
    };
  });
  const index = add('index', rows);
  const latestMonth = rows.findLast((row) => row.date !== 'undated')?.date.slice(0, 7);
  return { index, latestMonth, files };
}
