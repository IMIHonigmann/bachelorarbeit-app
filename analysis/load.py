"""Load runner results (results/raw/<date>/<time>/SUCCESSFUL/*.json) into pandas.

One row per run. Per-run metrics are recomputed from the per-frame arrays
(sample frames only, warm-up excluded), so every run is aggregated the same way
regardless of how the page summarized it.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd

ARMS = ["A", "B", "C"]
ARM_LABELS = {
    "A": "A: WebGLRenderer",
    "B": "B: WebGPURenderer (WebGL2)",
    "C": "C: WebGPURenderer (WebGPU)",
}
MODES = ["noninstanced", "batched", "instanced", "compute", "postprocessing"]
MODE_LABELS = {
    "noninstanced": "S1 Einzel-Meshes",
    "batched": "S2 BatchedMesh",
    "instanced": "S2 InstancedMesh",
    "compute": "S3 Partikel/Compute",
    "postprocessing": "S4 Post-Processing",
}
STARTUP_FIELDS = [
    "navToMain",
    "moduleLoad",
    "rendererInitTime",
    "sceneBuildTime",
    "firstFrame",
    "firstFrameGpu",
    "timeToFirstFrame",
]


@dataclass
class Dataset:
    runs: pd.DataFrame
    # run_id -> full frameMs array (warm-up included), for the warm-up plot
    frame_traces: dict[str, np.ndarray] = field(default_factory=dict)
    skipped_old_schema: int = 0


def find_result_files(paths: list[str | Path]) -> list[Path]:
    files: list[Path] = []
    for p in map(Path, paths):
        if p.is_file() and p.suffix == ".json":
            files.append(p)
        elif p.is_dir():
            files.extend(sorted(p.rglob("SUCCESSFUL/*.json")))
    return files


def _stats(values: np.ndarray, prefix: str) -> dict[str, float]:
    values = values[~np.isnan(values)]
    if values.size == 0:
        return {}
    return {
        f"{prefix}_median": float(np.median(values)),
        f"{prefix}_mean": float(np.mean(values)),
        f"{prefix}_p95": float(np.percentile(values, 95)),
        f"{prefix}_p99": float(np.percentile(values, 99)),
    }


def _array(values) -> np.ndarray:
    return np.array([np.nan if v is None else v for v in values], dtype=float)


def load(paths: list[str | Path]) -> Dataset:
    rows = []
    traces: dict[str, np.ndarray] = {}
    skipped = 0

    for file in find_result_files(paths):
        data = json.loads(file.read_text())
        if data.get("schemaVersion") != 2:
            skipped += 1
            continue

        session_dir = file.parent.parent
        run_id = f"{session_dir.parent.name}/{session_dir.name}/{file.stem}"
        warmup_frames = data["warmupFrames"]
        frames = data["frames"]
        config = data["config"]
        run = data.get("run", {})
        env = data["environment"]

        row = {
            "run_id": run_id,
            "session": f"{session_dir.parent.name}/{session_dir.name}",
            "file": str(file),
            "screenshot": str(file.with_suffix(".png")) if file.with_suffix(".png").exists() else None,
            "mode": config["mode"],
            "n": config["n"],
            "arm": config["arm"],
            "seed": config["seed"],
            "cache": config.get("cache") or "unknown",
            "gpu_timing": bool(config.get("gpuTiming")),
            "warmup_run": bool(run.get("warmup")) or file.name.startswith("WARMUP-"),
            "rep": run.get("rep"),
            "order": run.get("order"),
            "api": env["api"],
            "gpu_info": env["gpuInfo"],
            "three_revision": env["threeRevision"],
            "cross_origin_isolated": env["crossOriginIsolated"],
            "canvas": f'{env["canvas"]["width"]}x{env["canvas"]["height"]}',
            "draw_calls": data["drawCalls"],
            "compute_calls": data.get("computeCalls"),
            "fingerprint": data["fingerprint"],
            "valid": data["valid"],
            "warnings": " | ".join(data["warnings"]),
            "date": data["date"],
        }
        for key in ("frameMs", "cpuMs", "updateMs", "prepareAndSubmitMs"):
            prefix = key.removesuffix("Ms")
            row.update(_stats(_array(frames[key][warmup_frames:]), prefix))
        if frames.get("gpuMs") is not None:
            row.update(_stats(_array(frames["gpuMs"][warmup_frames:]), "gpu"))
        for key in STARTUP_FIELDS:
            row[f"startup_{key}"] = data["startup"].get(key)

        rows.append(row)
        traces[run_id] = _array(frames["frameMs"])

    runs = pd.DataFrame(rows)
    if not runs.empty:
        runs["arm"] = pd.Categorical(runs["arm"], ARMS, ordered=True)
        runs = runs.sort_values(["mode", "n", "arm", "cache", "rep"]).reset_index(drop=True)
    return Dataset(runs=runs, frame_traces=traces, skipped_old_schema=skipped)


def usable(runs: pd.DataFrame, include_invalid: bool = False) -> pd.DataFrame:
    """Runs that count: no warm-up run, and (unless asked) only valid runs."""
    keep = ~runs["warmup_run"]
    if not include_invalid:
        keep &= runs["valid"]
    return runs[keep]
