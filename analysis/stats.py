"""Statistics on per-run values (one value per run, e.g. the run's median frame time).

Runs are the unit of analysis: frames within a run are autocorrelated, runs are
independent (fresh browser, randomized order). Arms are compared with the
Mann-Whitney U test (unpaired: run k of arm A has nothing to do with run k of
arm C, so the paired Wilcoxon test does not apply), corrected with Holm, and the
effect size is Vargha-Delaney A12.
"""

from __future__ import annotations

from itertools import combinations

import numpy as np
import pandas as pd
from scipy.stats import mannwhitneyu

GROUP_KEYS = ["mode", "n", "cache", "gpu_timing"]


def bootstrap_ci(
    values: np.ndarray,
    stat=np.median,
    n_boot: int = 10_000,
    confidence: float = 0.95,
    seed: int = 0,
) -> tuple[float, float]:
    """Percentile bootstrap confidence interval of stat(values)."""
    values = np.asarray(values, dtype=float)
    values = values[~np.isnan(values)]
    if values.size < 2:
        return (np.nan, np.nan)
    rng = np.random.default_rng(seed)
    samples = rng.choice(values, size=(n_boot, values.size), replace=True)
    boot = stat(samples, axis=1)
    alpha = (1 - confidence) / 2
    return float(np.quantile(boot, alpha)), float(np.quantile(boot, 1 - alpha))


def a12(x: np.ndarray, y: np.ndarray) -> float:
    """Vargha-Delaney A12 = P(X > Y) + 0.5 * P(X = Y).

    0.5 = no effect. For times (lower is better), A12 < 0.5 means X is faster.
    """
    x = np.asarray(x, dtype=float)[:, None]
    y = np.asarray(y, dtype=float)[None, :]
    return float(((x > y).sum() + 0.5 * (x == y).sum()) / (x.size * y.size))


def a12_magnitude(value: float) -> str:
    """Thresholds from Vargha & Delaney (2000), symmetric around 0.5."""
    d = abs(value - 0.5)
    if d < 0.06:
        return "vernachlässigbar"
    if d < 0.14:
        return "klein"
    if d < 0.21:
        return "mittel"
    return "groß"


def holm(pvalues: np.ndarray) -> np.ndarray:
    """Holm-Bonferroni adjusted p-values (same order as the input)."""
    p = np.asarray(pvalues, dtype=float)
    adjusted = np.full_like(p, np.nan)
    valid = ~np.isnan(p)
    pv = p[valid]
    order = np.argsort(pv)
    m = pv.size
    running = 0.0
    out = np.empty(m)
    for rank, idx in enumerate(order):
        running = max(running, (m - rank) * pv[idx])
        out[idx] = min(1.0, running)
    adjusted[valid] = out
    return adjusted


def summarize_configs(runs: pd.DataFrame, metric: str) -> pd.DataFrame:
    """Per configuration and arm: number of runs, median over runs and its bootstrap CI."""
    rows = []
    for keys, group in runs.dropna(subset=[metric]).groupby(GROUP_KEYS + ["arm"], observed=True):
        values = group[metric].to_numpy()
        low, high = bootstrap_ci(values)
        rows.append(
            dict(zip(GROUP_KEYS + ["arm"], keys))
            | {
                "metric": metric,
                "runs": values.size,
                "median": float(np.median(values)),
                "ci95_low": low,
                "ci95_high": high,
                "iqr": float(np.subtract(*np.percentile(values, [75, 25]))),
            }
        )
    return pd.DataFrame(rows)


def compare_arms(runs: pd.DataFrame, metric: str) -> pd.DataFrame:
    """Pairwise arm comparisons per configuration; Holm over all rows of this metric."""
    rows = []
    for keys, group in runs.dropna(subset=[metric]).groupby(GROUP_KEYS, observed=True):
        by_arm = {arm: g[metric].to_numpy() for arm, g in group.groupby("arm", observed=True)}
        for first, second in combinations(sorted(by_arm), 2):
            x, y = by_arm[first], by_arm[second]
            if x.size < 2 or y.size < 2:
                continue
            test = mannwhitneyu(x, y, alternative="two-sided")
            effect = a12(x, y)
            rows.append(
                dict(zip(GROUP_KEYS, keys))
                | {
                    "metric": metric,
                    "pair": f"{first}-{second}",
                    "runs_first": x.size,
                    "runs_second": y.size,
                    "median_first": float(np.median(x)),
                    "median_second": float(np.median(y)),
                    "ratio_first_to_second": float(np.median(x) / np.median(y)),
                    "U": float(test.statistic),
                    "p": float(test.pvalue),
                    "a12": effect,
                    "effect": a12_magnitude(effect),
                }
            )
    table = pd.DataFrame(rows)
    if not table.empty:
        table["p_holm"] = holm(table["p"].to_numpy())
        table["significant_5pct"] = table["p_holm"] < 0.05
    return table
