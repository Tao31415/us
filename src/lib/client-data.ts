/** DOM、存储和历史记录都可能来自旧版页面，先检查结构再读取字段。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 写入本页状态时保留 Astro 与其他组件的字段。 */
export function historyFields(): Record<string, unknown> {
  const state: unknown = history.state;
  return isRecord(state) ? state : {};
}

export function readDataList<T>(
  raw: string | undefined,
  isItem: (value: unknown) => value is T,
): T[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (Array.isArray(data) && data.every(isItem)) return data;
  } catch {
    // 单个 data-* 的内容不完整时，保留组件的静态内容。
  }
  return [];
}
