"""Evaluates one or more runner sessions.

    bun run analyze                                  # all sessions in results/raw
    bun run analyze results/raw/2026-11-24/22-01-47  # specific sessions
    bun run analyze -- --out results/analysis/pilot --include-invalid

Writes to the output folder:
    runs.csv              one row per run (per-run medians, p95, startup, ...)
    summary_<metric>.csv  per configuration and arm: median over runs + 95 % bootstrap CI
    compare_<metric>.csv  pairwise arm comparisons: Mann-Whitney U, Holm, A12
    screenshots.csv       pixel differences between arms (+ screenshot_diffs/)
    *.png / *.pdf         figures
    report.md             checks and key tables in one file
"""

from __future__ import annotations

import argparse
import sys
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).parent))

import plots  # noqa: E402
import screenshots  # noqa: E402
from load import load, usable  # noqa: E402
from stats import compare_arms, summarize_configs  # noqa: E402

# metric column -> (label, run filter). Frame-based metrics only from normal
# runs; GPU time only from gpuTiming runs (their frame loop waits for the GPU).
METRICS = {
    "frame_median": ("Median Frame-Zeit [ms]", "normal"),
    "frame_p95": ("p95 Frame-Zeit [ms]", "normal"),
    "cpu_median": ("Median CPU-Zeit pro Frame [ms]", "normal"),
    "update_median": ("Median Szenen-Update [ms]", "normal"),
    "prepareAndSubmit_median": ("Median render()-Aufruf: Vorbereitung und Übergabe [ms]", "normal"),
    "gpu_median": ("Median GPU-Zeit pro Frame [ms]", "gpu"),
    "startup_timeToFirstFrame": ("Zeit bis zum ersten Frame [ms]", "normal"),
}

# Refresh intervals at which a frame time median would hint at active VSync.
REFRESH_INTERVALS_MS = [1000 / hz for hz in (60, 75, 90, 120, 144, 165, 240)]


def markdown_table(df: pd.DataFrame, floatfmt: str = "{:.3g}") -> str:
    if df.empty:
        return "_keine Daten_\n"
    cols = list(df.columns)
    lines = ["| " + " | ".join(map(str, cols)) + " |", "|" + "---|" * len(cols)]
    for _, row in df.iterrows():
        cells = [floatfmt.format(v) if isinstance(v, float) else str(v) for v in row]
        lines.append("| " + " | ".join(cells) + " |")
    return "\n".join(lines) + "\n"


def checks(all_runs: pd.DataFrame, runs: pd.DataFrame) -> list[str]:
    out = []
    out.append(
        f"- Runs gesamt: {len(all_runs)}, davon Aufwärm-Runs: {int(all_runs['warmup_run'].sum())}, "
        f"ungültig: {int((~all_runs['valid']).sum())}, ausgewertet: {len(runs)}"
    )
    invalid = all_runs[~all_runs["valid"] & ~all_runs["warmup_run"]]
    for row in invalid.itertuples():
        out.append(f"  - ungültig: `{row.run_id}`: {row.warnings}")

    # Same seed + scenario + n must give the same scene input in every arm.
    fp = runs.groupby(["mode", "n", "seed"], observed=True)["fingerprint"].nunique()
    bad = fp[fp > 1]
    out.append(
        "- Fingerprint: in allen Armen gleich"
        if bad.empty
        else f"- **Fingerprint unterschiedlich** bei: {', '.join(map(str, bad.index))}"
    )

    if not runs["cross_origin_isolated"].all():
        out.append("- **Nicht alle Runs cross-origin-isolated** (Timer auf 100 µs vergröbert)")
    else:
        out.append("- Alle Runs cross-origin-isolated (Timer-Auflösung ca. 5 µs)")

    apis = runs.groupby("arm", observed=True)["api"].unique()
    out.append("- Backend je Arm: " + ", ".join(f"{a}: {', '.join(v)}" for a, v in apis.items()))
    out.append(f"- GPU(s): {', '.join(sorted(set(runs['gpu_info'])))}")
    out.append(f"- Canvas: {', '.join(sorted(set(runs['canvas'])))}, three r{', '.join(sorted(set(runs['three_revision'])))}")

    normal = runs[~runs["gpu_timing"]].dropna(subset=["frame_median"])
    if not normal.empty:
        below = (normal["frame_median"] < 16.0).mean() * 100
        # VSync-locked runs sit on a refresh interval AND have very regular frames.
        near_refresh = normal["frame_median"].apply(
            lambda v: any(abs(v - r) / r < 0.02 for r in REFRESH_INTERVALS_MS)
        )
        regular = (normal["frame_p95"] - normal["frame_median"]) / normal["frame_median"] < 0.05
        suspicious = normal[near_refresh & regular]
        out.append(
            f"- VSync-Prüfung: {below:.0f} % der Runs haben eine Median-Frame-Zeit unter 16 ms; "
            f"{len(suspicious)} Runs sehen nach VSync aus (Median ±2 % an einem Bildwiederholintervall, p95 < Median + 5 %)"
        )
        for row in suspicious.itertuples():
            out.append(f"  - `{row.run_id}`: Median {row.frame_median:.2f} ms")
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("sessions", nargs="*", default=["results/raw"])
    parser.add_argument("--out", default=None)
    parser.add_argument("--include-invalid", action="store_true")
    args = parser.parse_args()

    out_dir = Path(args.out or f"results/analysis/{datetime.now():%Y-%m-%d_%H-%M-%S}")
    out_dir.mkdir(parents=True, exist_ok=True)

    dataset = load(args.sessions)
    all_runs = dataset.runs
    if all_runs.empty:
        print("Keine Ergebnisse (schemaVersion 2 oder 3) gefunden in:", ", ".join(args.sessions))
        return
    runs = usable(all_runs, args.include_invalid)
    all_runs.to_csv(out_dir / "runs.csv", index=False)

    report = [f"# Auswertung {datetime.now():%Y-%m-%d %H:%M}", "", f"Quellen: {', '.join(args.sessions)}", ""]
    if dataset.skipped_old_schema:
        report.append(f"_{dataset.skipped_old_schema} Ergebnisdateien im alten Format übersprungen._\n")
    report += ["## Prüfungen", "", *checks(all_runs, runs), ""]

    for metric, (label, kind) in METRICS.items():
        if metric not in runs:
            continue
        subset = runs[runs["gpu_timing"]] if kind == "gpu" else runs[~runs["gpu_timing"]]
        subset = subset.dropna(subset=[metric])
        if subset.empty:
            continue
        summary = summarize_configs(subset, metric)
        comparison = compare_arms(subset, metric)
        summary.to_csv(out_dir / f"summary_{metric}.csv", index=False)
        comparison.to_csv(out_dir / f"compare_{metric}.csv", index=False)

        report += [f"## {label} (`{metric}`)", ""]
        report.append(
            markdown_table(
                summary[["mode", "n", "cache", "arm", "runs", "median", "ci95_low", "ci95_high"]]
            )
        )
        if not comparison.empty:
            report.append(
                markdown_table(
                    comparison[
                        ["mode", "n", "cache", "pair", "ratio_first_to_second", "p_holm", "a12", "effect"]
                    ]
                )
            )
        if metric != "startup_timeToFirstFrame":
            plots.scaling(subset, metric, label, out_dir, f"scaling_{metric}")

    normal = runs[~runs["gpu_timing"]]
    plots.startup_boxplot(normal, out_dir)
    if not normal.empty:
        warmup = int(pd.read_json(normal["file"].iloc[0], typ="series")["warmupFrames"])
        plots.warmup_trace(normal, dataset.frame_traces, warmup, out_dir)

    startup_cols = [c for c in runs.columns if c.startswith("startup_")]
    startup = normal.groupby(["mode", "cache", "arm"], observed=True)[startup_cols].median().reset_index()
    startup.to_csv(out_dir / "startup_components_median.csv", index=False)
    report += ["## Startzeit-Komponenten (Median über Runs, ms)", "", markdown_table(startup)]

    mem_cols = [c for c in runs.columns if c.startswith("mem_")]
    if mem_cols:
        memory = normal.groupby(["mode", "n", "arm"], observed=True)[mem_cols].median().reset_index()
        memory = memory.dropna(axis=1, how="all")
        memory.to_csv(out_dir / "memory_median.csv", index=False)
        # The report shows the main columns only, all mem_three_* columns stay in the CSV.
        shown = [
            "mem_gpu_process_vram_mib",
            "mem_gpu_process_pss_mib",
            "mem_largest_renderer_pss_mib",
            "mem_all_processes_pss_mib",
            "mem_js_heap_mib",
            "mem_three_total",
        ]
        shown = ["mode", "n", "arm", *[c for c in shown if c in memory]]
        report += [
            "## Speicher nach dem letzten Frame (Median über Runs, MiB)",
            "",
            "`mem_gpu_process_*`: GPU-Prozess von Chromium (VRAM laut nvidia-smi, Arbeitsspeicher als PSS). "
            "`mem_largest_renderer_pss_mib`: größter Renderer-Prozess, vermutlich der Tab. "
            "`mem_js_heap_mib`: `measureUserAgentSpecificMemory()`, nur JS-Heap und DOM. "
            "`mem_three_total`: Byte-Schätzung von three.js (`renderer.info.memory.total`), nur B/C. "
            "Alle Spalten in `memory_median.csv`.",
            "",
            markdown_table(memory[shown]),
        ]

    shots = screenshots.compare(runs, out_dir)
    shots.to_csv(out_dir / "screenshots.csv", index=False)
    report += ["## Screenshot-Vergleich (erste Wiederholung je Arm)", "", markdown_table(shots)]

    (out_dir / "report.md").write_text("\n".join(report))
    print(f"{len(runs)} Runs ausgewertet -> {out_dir}")
    print("\n".join(checks(all_runs, runs)))


if __name__ == "__main__":
    np.seterr(all="ignore")
    main()
