export interface MemorySnapshot {
  renderer: Record<string, number>;
  userAgentBytes: number | null;
  userAgentBytesByType: Record<string, number> | null;
}

const UA_MEMORY_TIMEOUT_MS = 30_000;

type UaMemoryResult = {
  bytes: number;
  breakdown: { bytes: number; types: string[] }[];
};

export async function takeMemorySnapshot(
  rendererMemory: object,
): Promise<MemorySnapshot> {
  const renderer = Object.fromEntries(
    Object.entries(rendererMemory).filter(([, v]) => typeof v === "number"),
  ) as Record<string, number>;

  const perf = performance as Performance & {
    measureUserAgentSpecificMemory?: () => Promise<UaMemoryResult>;
  };
  if (!crossOriginIsolated || !perf.measureUserAgentSpecificMemory) {
    return { renderer, userAgentBytes: null, userAgentBytesByType: null };
  }

  const result = await Promise.race([
    perf.measureUserAgentSpecificMemory().catch(() => null),
    new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), UA_MEMORY_TIMEOUT_MS),
    ),
  ]);
  if (!result) {
    return { renderer, userAgentBytes: null, userAgentBytesByType: null };
  }

  const byType: Record<string, number> = {};
  for (const entry of result.breakdown) {
    const type =
      entry.types.length > 0 ? entry.types.join("+") : "unattributed";
    byType[type] = (byType[type] ?? 0) + entry.bytes;
  }
  return {
    renderer,
    userAgentBytes: result.bytes,
    userAgentBytesByType: byType,
  };
}
