"""Pixel comparison of the last-frame screenshots between arms.

Shows that all arms draw the same image (fairness check, e.g. for the bloom
strength adjustment in S4 or 1-px points in S3).
"""

from __future__ import annotations

from itertools import combinations
from pathlib import Path

import numpy as np
import pandas as pd
from PIL import Image

# A channel difference above this counts as a visibly different pixel (~2 %).
PIXEL_THRESHOLD = 5 / 255


def _load(path: str) -> np.ndarray:
    return np.asarray(Image.open(path).convert("RGB"), dtype=np.float32) / 255


def compare(runs: pd.DataFrame, out_dir: Path) -> pd.DataFrame:
    """Compares the first repetition of each arm per session, scenario, n and cache."""
    data = runs.dropna(subset=["screenshot"])
    data = data[~data["gpu_timing"]]
    rows = []
    diff_dir = out_dir / "screenshot_diffs"
    for keys, group in data.groupby(["session", "mode", "n", "cache"], observed=True):
        first_rep = group.sort_values("rep").groupby("arm", observed=True).head(1)
        shots = {row.arm: row.screenshot for row in first_rep.itertuples()}
        for a, b in combinations(sorted(shots), 2):
            img_a, img_b = _load(shots[a]), _load(shots[b])
            if img_a.shape != img_b.shape:
                rows.append(dict(zip(["session", "mode", "n", "cache"], keys)) | {"pair": f"{a}-{b}", "note": "size differs"})
                continue
            diff = np.abs(img_a - img_b)
            rows.append(
                dict(zip(["session", "mode", "n", "cache"], keys))
                | {
                    "pair": f"{a}-{b}",
                    "rmse": float(np.sqrt(np.mean(diff**2))),
                    "pixels_different_pct": float(100 * np.mean(diff.max(axis=2) > PIXEL_THRESHOLD)),
                    "max_channel_diff": float(diff.max()),
                }
            )
            # Amplified difference image (x10) for the appendix.
            diff_dir.mkdir(parents=True, exist_ok=True)
            amplified = np.clip(diff * 10, 0, 1)
            Image.fromarray((amplified * 255).astype(np.uint8)).save(
                diff_dir / f"{keys[0].replace('/', '_')}_{keys[1]}_n-{keys[2]}_{keys[3]}_{a}-{b}.png"
            )
    return pd.DataFrame(rows)
