import os from "node:os";
import type { Browser } from "playwright";

async function readJsonVersion(path: string) {
  try {
    return (await Bun.file(path).json()).version as string;
  } catch {
    return null;
  }
}

async function git(args: string[]) {
  const proc = Bun.spawn(["git", ...args], {
    stdout: "pipe",
    stderr: "ignore",
  });
  const out = (await new Response(proc.stdout).text()).trim();
  return (await proc.exited) === 0 ? out : null;
}

/** Everything about the machine and software a reader needs to reproduce a session. */
export async function collectEnvironment(
  browser: Browser,
  launch: {
    executablePath: string;
    args: string[];
    env: Record<string, string>;
  },
) {
  const cdp = await browser.newBrowserCDPSession();
  // GPU devices, driver versions, feature status and the full command line
  // (including the flags Playwright adds on its own).
  const systemInfo = await cdp.send("SystemInfo.getInfo");
  await cdp.detach();

  return {
    collectedAt: new Date().toISOString(),
    git: {
      commit: await git(["rev-parse", "HEAD"]),
      branch: await git(["rev-parse", "--abbrev-ref", "HEAD"]),
      dirty: ((await git(["status", "--porcelain", "--", "src"])) ?? "") !== "",
    },
    browser: {
      version: browser.version(),
      executablePath: launch.executablePath,
      ourArgs: launch.args,
      extraEnv: launch.env,
      commandLine: systemInfo.commandLine,
    },
    versions: {
      bun: Bun.version,
      three: await readJsonVersion("node_modules/three/package.json"),
      vite: await readJsonVersion("node_modules/vite/package.json"),
      playwright: await readJsonVersion("node_modules/playwright/package.json"),
    },
    os: {
      platform: process.platform,
      type: os.type(),
      release: os.release(),
      arch: os.arch(),
      cpu: os.cpus()[0]?.model ?? null,
      cpuCount: os.cpus().length,
      totalMemGB: +(os.totalmem() / 1024 ** 3).toFixed(1),
    },
    systemInfo,
  };
}

/**
 * The text of chrome://gpu, i.e. what "Download Report to File" on that page saves.
 * The page renders into shadow DOM, so the text is collected recursively.
 */
export async function readChromeGpuReport(browser: Browser) {
  const page = await browser.newPage();
  try {
    await page.goto("chrome://gpu");
    await page.waitForTimeout(2000);
    return await page.evaluate(() => {
      const out: string[] = [];
      const walk = (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          const text = node.textContent?.trim();
          if (text) out.push(text);
          return;
        }
        if (node instanceof Element) {
          if (node.tagName === "STYLE" || node.tagName === "SCRIPT") return;
          if (node.shadowRoot) node.shadowRoot.childNodes.forEach(walk);
          if (["TR", "DIV", "H2", "H3", "LI", "P"].includes(node.tagName)) {
            out.push("\n");
          }
        }
        node.childNodes.forEach(walk);
      };
      walk(document.body);
      return out
        .join(" ")
        .replace(/ *\n */g, "\n")
        .replace(/\n+/g, "\n")
        .trim();
    });
  } finally {
    await page.close();
  }
}
