import { parseArgs } from "node:util";
import { chromium, type Browser, type Page } from "playwright";
import { build, preview, type PreviewServer } from "vite";
import { shuffle } from "../helpers/shuffle";
import { collectEnvironment, readChromeGpuReport } from "./environment";
import { readProcessMemory } from "./process-memory";

// ---------------------------------------------------------------------------
// Usage (bun run bench -- --help):
//   bun run bench                          full plan, 10 reps, cold start
//   bun run bench -- --modes compute --reps 3
//   bun run bench -- --cache warm          warm start (same page loaded once before)
//   bun run bench -- --gpu-timing --reps 3 separate GPU timing session
//   bun run bench -- --dry-run             only write and print the plan
// ---------------------------------------------------------------------------

const ALL_MODES = [
  "noninstanced",
  "instanced",
  "batched",
  "compute",
  "postprocessing",
  "gltf",
] as const;
const ALL_ARMS = ["A", "B", "C"] as const;
type Mode = (typeof ALL_MODES)[number];
type Arm = (typeof ALL_ARMS)[number];

const N_VALUES: Record<Mode, number[]> = {
  // S1: up to 20k, where issue #30560 shows the effect.
  noninstanced: [1000, 2500, 5000, 10_000, 20_000],
  instanced: [1000, 2500, 5000, 10_000, 100_000, 1_000_000],
  // Same n as S1, so single meshes and batching can be compared directly.
  batched: [1000, 2500, 5000, 10_000, 20_000],
  // Powers of two (16k ... 1M) map cleanly onto compute workgroups.
  compute: [16_384, 65_536, 262_144, 1_048_576],
  postprocessing: [1000, 10_000],
  // S5 mixed scene: n houses with 6 meshes each, shadow pass + main pass.
  gltf: [10, 50, 100, 250, 500],
};

// Rough worst-case CPU+GPU cost per object and frame (ms), measured in smoke
// tests with generous headroom. Only used to size the timeout.
const COST_PER_OBJECT_MS: Record<Mode, number> = {
  noninstanced: 0.01,
  instanced: 0.0002,
  batched: 0.005,
  compute: 0.00002,
  postprocessing: 0.001,
  gltf: 0.02,
};
const FRAMES_PER_RUN = 720;

const BROWSER_ARGS = [
  "--enable-webgpu-developer-features", // unquantized timestamps, full adapter info
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--disable-background-timer-throttling",
  "--disable-gpu-vsync",
  "--disable-frame-rate-limit",
  "--disable-component-extensions-with-background-pages",
  "--disable-extensions",
  "--enable-blink-features=ForceEagerMeasureMemory",
];
// The fresh browser profile starts Chromium's shader cache empty, but the GPU
// driver keeps its own cache on disk. Disabled so "cold" really is cold and
// "warm" only means Chromium's cache.
const BROWSER_ENV: Record<string, string> = {
  __GL_SHADER_DISK_CACHE: "0", // NVIDIA (OpenGL and Vulkan)
  MESA_SHADER_CACHE_DISABLE: "true", // Mesa (AMD, Intel)
};
const EXECUTABLE_PATH = "/usr/bin/chromium";
const VIEWPORT = { width: 1280, height: 720 };

const { values: cli } = parseArgs({
  options: {
    modes: { type: "string", default: ALL_MODES.join(",") },
    arms: { type: "string", default: ALL_ARMS.join(",") },
    n: { type: "string" },
    reps: { type: "string", default: "10" },
    cache: { type: "string", default: "cold" },
    "gpu-timing": { type: "boolean", default: false },
    seed: { type: "string", default: "67" },
    "order-seed": { type: "string", default: "1" },
    "dry-run": { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});

if (cli.help) {
  console.log(`Options:
  --modes a,b       ${ALL_MODES.join(", ")} (default: all)
  --arms A,B,C      (default: all)
  --n 1000,5000     overrides the n list of every selected mode
  --reps N          runs per configuration (default 10)
  --cache cold|warm|both   cold = fresh profile, warm = page loaded once before
  --gpu-timing      GPU timing session (frame times not comparable to normal runs)
  --seed N          scene seed (default 67)
  --order-seed N    seed for the run order (default 1)
  --dry-run         only write and print the plan`);
  process.exit(0);
}

function parseList<T extends string>(raw: string, allowed: readonly T[]): T[] {
  const list = raw.split(",").map((s) => s.trim()) as T[];
  for (const item of list) {
    if (!allowed.includes(item)) {
      throw new Error(`"${item}" is not one of ${allowed.join(", ")}`);
    }
  }
  return list;
}
function parseInteger(raw: string, name: string) {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`--${name} must be a non-negative integer, got "${raw}"`);
  }
  return value;
}

const modes = parseList(cli.modes!, ALL_MODES);
const arms = parseList(cli.arms!, ALL_ARMS);
const nOverride = cli.n?.split(",").map((s) => parseInteger(s, "n"));
const reps = parseInteger(cli.reps!, "reps");
const caches = parseList(cli.cache === "both" ? "cold,warm" : cli.cache!, [
  "cold",
  "warm",
] as const);
const gpuTiming = cli["gpu-timing"]!;
const SCENE_SEED = parseInteger(cli.seed!, "seed");
const ORDER_SEED = parseInteger(cli["order-seed"]!, "order-seed");

type Combo = {
  mode: Mode;
  arm: Arm;
  n: number;
  cache: "cold" | "warm";
  rep: number;
  warmup: boolean;
};

const combos: Combo[] = [];
for (const mode of modes) {
  for (const n of nOverride ?? N_VALUES[mode]) {
    for (const arm of arms) {
      for (const cache of caches) {
        for (let rep = 1; rep <= reps; rep++) {
          combos.push({ mode, arm, n, cache, rep, warmup: false });
        }
      }
    }
  }
}
// Random order so slow drifts (thermals, background load) spread over all arms.
// Own seed: changing the scene seed must not change the order and vice versa.
const plan = shuffle(combos, ORDER_SEED);
// Brings GPU clocks and the OS file cache up before the first real run; ignored in the analysis.
plan.unshift({
  mode: "instanced",
  arm: "C",
  n: 1000,
  cache: "cold",
  rep: 1,
  warmup: true,
});

// Local time for the folder name, without ":" (not allowed on Windows).
const now = new Date();
const berlin = (opts: Intl.DateTimeFormatOptions) =>
  now.toLocaleString("sv-SE", { timeZone: "Europe/Berlin", ...opts });
const sessionDir = `results/raw/${berlin({ dateStyle: "short" })}/${berlin({ timeStyle: "medium" }).replaceAll(":", "-")}${gpuTiming ? "_gpu-timing" : ""}`;

await Bun.write(
  `${sessionDir}/plan.json`,
  JSON.stringify(
    {
      sceneSeed: SCENE_SEED,
      orderSeed: ORDER_SEED,
      gpuTiming,
      reps,
      modes,
      arms,
      caches,
      nValues: Object.fromEntries(
        modes.map((m) => [m, nOverride ?? N_VALUES[m]]),
      ),
      runs: plan,
    },
    null,
    2,
  ),
);
console.log(`${plan.length} runs (incl. 1 warm-up) planned in ${sessionDir}`);
if (cli["dry-run"]) process.exit(0);

function timeoutFor(combo: Combo) {
  return 60_000 + FRAMES_PER_RUN * combo.n * COST_PER_OBJECT_MS[combo.mode] * 2;
}

function runQuery(combo: Combo) {
  const query = new URLSearchParams({
    arm: combo.arm,
    mode: combo.mode,
    n: String(combo.n),
    seed: String(SCENE_SEED),
    cache: combo.cache,
  });
  if (gpuTiming) query.set("gpuTiming", "1");
  return query.toString();
}

function fileBase(combo: Combo) {
  const rep = String(combo.rep).padStart(2, "0");
  return `${combo.warmup ? "WARMUP-" : ""}mode-${combo.mode}_arm-${combo.arm}_n-${combo.n}_cache-${combo.cache}_rep-${rep}`;
}

async function launchBrowser() {
  // Every launch gets a fresh temporary profile: no shared GPU process,
  // JIT state or shader cache between runs.
  return chromium.launch({
    executablePath: EXECUTABLE_PATH,
    headless: false,
    args: BROWSER_ARGS,
    env: { ...(process.env as Record<string, string>), ...BROWSER_ENV },
  });
}

async function newBenchPage(browser: Browser) {
  const page = await browser.newPage({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
  });
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") {
      console.log(`  [page ${msg.type()}]`, msg.text());
    }
  });
  page.on("pageerror", (err) => console.log("  [page error]", err.message));
  return page;
}

let server: PreviewServer | null = null;
let browser: Browser | null = null;

// Ctrl+C does not run finally blocks, so close browser and server explicitly.
process.on("SIGINT", async () => {
  console.log("\nInterrupted, closing browser and server ...");
  await browser?.close().catch(() => {});
  await server?.close().catch(() => {});
  process.exit(130);
});

let succeeded = 0;
let failed = 0;

await build({ logLevel: "warn" });
server = await preview({
  preview: { port: 4173, strictPort: true },
  logLevel: "warn",
});

try {
  const baseUrl = server.resolvedUrls?.local[0];
  if (!baseUrl)
    throw new Error("Vite preview server did not report a local URL");

  // Session environment, once.
  browser = await launchBrowser();
  const environment = await collectEnvironment(browser, {
    executablePath: EXECUTABLE_PATH,
    args: BROWSER_ARGS,
    env: BROWSER_ENV,
  });
  await Bun.write(
    `${sessionDir}/environment.json`,
    JSON.stringify(environment, null, 2),
  );
  await Bun.write(
    `${sessionDir}/chrome-gpu.txt`,
    await readChromeGpuReport(browser),
  );
  await browser.close();
  browser = null;

  for (let i = 0; i < plan.length; i++) {
    const combo = plan[i];
    const query = runQuery(combo);
    const base = fileBase(combo);
    const label = `[${i + 1}/${plan.length}] ${base}`;
    const started = performance.now();

    let page: Page | null = null;
    try {
      browser = await launchBrowser();

      if (combo.cache === "warm") {
        // Load the same page once and wait until its first frame is on screen:
        // modules are in the HTTP cache and shaders in Chromium's cache.
        page = await newBenchPage(browser);
        await page.goto(`${baseUrl}?${query}`);
        await page.waitForFunction(
          () => window.__firstFrameDone === true,
          null,
          {
            timeout: timeoutFor(combo),
          },
        );
        await page.close();
      }

      page = await newBenchPage(browser);
      await page.goto(`${baseUrl}?${query}`);
      await page.waitForFunction(
        () => window.__benchResult !== undefined,
        null,
        {
          timeout: timeoutFor(combo),
        },
      );
      const raw = await page.evaluate(() => window.__benchResult);
      if (!raw) throw new Error("__benchResult disappeared");
      const { screenshotDataURL, ...result } = raw;
      const processMemory = await readProcessMemory(browser);

      const dir = `${sessionDir}/SUCCESSFUL`;
      if (screenshotDataURL) {
        const base64 = screenshotDataURL.slice(
          screenshotDataURL.indexOf(",") + 1,
        );
        await Bun.write(`${dir}/${base}.png`, Buffer.from(base64, "base64"));
      }
      await Bun.write(
        `${dir}/${base}.json`,
        JSON.stringify(
          { ...result, processMemory, run: { ...combo, order: i } },
          null,
          2,
        ),
      );
      succeeded++;
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      console.log(
        `${label} ok in ${seconds} s, frame p50 ${result.summary.frame.p50.toFixed(2)} ms${result.valid ? "" : " (INVALID: " + result.warnings.join("; ") + ")"}`,
      );
    } catch (e) {
      failed++;
      console.error(`${label} FAILED:`, String(e).split("\n")[0]);
      const consoleMessages = page
        ? await page.consoleMessages().catch(() => [])
        : [];
      await Bun.write(
        `${sessionDir}/ERRORED/${base}.json`,
        JSON.stringify(
          {
            query,
            run: { ...combo, order: i },
            error: String(e),
            date: new Date().toISOString(),
            console: consoleMessages.slice(-20).map((msg) => msg.text()),
          },
          null,
          2,
        ),
      );
    } finally {
      await browser?.close().catch(() => {});
      browser = null;
    }
  }
} finally {
  await browser?.close();
  await server.close();
}

console.log(
  `${succeeded} of ${plan.length} runs succeeded, ${failed} failed. Results: ${sessionDir}`,
);
