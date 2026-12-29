type PhotoVariant = { src?: string; width?: number };

export type PhotoSrcsetInput = {
  thumb?: string;
  thumbWidth?: number;
  medium?: string;
  mediumWidth?: number;
  large?: string;
  width?: number;
};

/**
 * 按宽度生成稳定的 srcset。小图恰好与原图同宽时只保留较清晰的后档，
 * 这样旧清单缺少 medium 或小尺寸照片时仍是合法的回退集合。
 */
export function photoSrcset(base: string, photo: PhotoSrcsetInput): string | undefined {
  const variants: PhotoVariant[] = [
    { src: photo.thumb, width: photo.thumbWidth },
    { src: photo.medium, width: photo.mediumWidth },
    { src: photo.large, width: photo.width },
  ];
  const byWidth = new Map<number, string>();
  for (const variant of variants) {
    if (variant.src && variant.width && variant.width > 0) {
      byWidth.set(variant.width, `${base}${variant.src} ${variant.width}w`);
    }
  }
  return (
    [...byWidth.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, value]) => value)
      .join(', ') || undefined
  );
}
