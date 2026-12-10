import type { Browser } from "playwright";

export type ProcessMemory = {
  type: string;
  pid: number;
  pssMiB: number | null;
  vramMiB: number | null;
};

async function readNvidiaMemory() {
  const byPid = new Map<number, number>();
  try {
    const proc = Bun.spawn(["nvidia-smi", "-q", "-d", "PIDS"], {
      stdout: "pipe",
      stderr: "ignore",
    });
    const out = await new Response(proc.stdout).text();
    if ((await proc.exited) !== 0) return byPid;
    let pid: number | null = null;
    for (const line of out.split("\n")) {
      const pidMatch = line.match(/Process ID\s*:\s*(\d+)/);
      if (pidMatch) pid = Number(pidMatch[1]);
      const memMatch = line.match(/Used GPU Memory\s*:\s*(\d+)\s*MiB/);
      if (memMatch && pid !== null) {
        byPid.set(pid, (byPid.get(pid) ?? 0) + Number(memMatch[1]));
      }
    }
  } catch {
    // nvidia-smi not installed
  }
  return byPid;
}

async function readPssMiB(pid: number) {
  try {
    const text = await Bun.file(`/proc/${pid}/smaps_rollup`).text();
    const kb = text.match(/^Pss:\s+(\d+) kB/m)?.[1];
    return kb === undefined ? null : +(Number(kb) / 1024).toFixed(1);
  } catch {
    return null; // not Linux, or the process is gone
  }
}

export async function readProcessMemory(
  browser: Browser,
): Promise<ProcessMemory[]> {
  const cdp = await browser.newBrowserCDPSession();
  try {
    const { processInfo } = (await cdp.send("SystemInfo.getProcessInfo")) as {
      processInfo: { type: string; id: number }[];
    };
    const vram = await readNvidiaMemory();
    return await Promise.all(
      processInfo.map(async (p) => ({
        type: p.type,
        pid: p.id,
        pssMiB: await readPssMiB(p.id),
        vramMiB: vram.get(p.id) ?? null,
      })),
    );
  } finally {
    await cdp.detach().catch(() => {});
  }
}
