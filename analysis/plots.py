"""Figures for the thesis (PNG for screen, PDF for LaTeX).

Arms always keep the same color, marker and line style (identity never by color
alone, also readable in black-and-white print). Palette validated for color
vision deficiency (worst adjacent pair dE 9.2).
"""

from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
from matplotlib.ticker import FuncFormatter, NullLocator  # noqa: E402

from load import ARM_LABELS, ARMS, MODE_LABELS, MODES  # noqa: E402
from stats import summarize_configs  # noqa: E402

ARM_STYLE = {
    "A": {"color": "#2a78d6", "marker": "o", "linestyle": "-"},
    "B": {"color": "#eb6834", "marker": "s", "linestyle": "--"},
    "C": {"color": "#1baf7a", "marker": "^", "linestyle": ":"},
}
INK = "#0b0b0b"
INK_SECONDARY = "#52514e"
GRID = "#e4e3df"

plt.rcParams.update(
    {
        "figure.dpi": 150,
        "savefig.dpi": 200,
        "font.size": 9,
        "axes.edgecolor": INK_SECONDARY,
        "axes.labelcolor": INK,
        "axes.titlesize": 10,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "axes.grid": True,
        "grid.color": GRID,
        "grid.linewidth": 0.6,
        "xtick.color": INK_SECONDARY,
        "ytick.color": INK_SECONDARY,
        "legend.frameon": False,
        "lines.linewidth": 1.5,
        "lines.markersize": 5,
        "figure.facecolor": "white",
        "axes.facecolor": "white",
    }
)


def _format_n(value: float) -> str:
    if value >= 1_000_000:
        return f"{value / 1_000_000:.2g}M"
    if value >= 1000:
        k = value / 1000
        # 2500 -> 2.5k, but powers of two like 16384 -> 16k
        return f"{k:g}k" if k * 10 == int(k * 10) else f"{int(k)}k"
    return f"{value:g}"


def _plain_log_axes(ax, x_values=None):
    """Log axes with plain numbers instead of 4×10⁻¹, ticks only at the measured n."""
    plain = FuncFormatter(lambda v, _: f"{v:g}")
    ax.yaxis.set_major_formatter(plain)
    # Label the minor ticks 2, 3 and 5 of each decade, so short ranges still get numbers.
    def minor(v, _):
        mantissa = round(v / 10 ** np.floor(np.log10(v))) if v > 0 else 0
        return f"{v:g}" if mantissa in (2, 3, 5) else ""

    ax.yaxis.set_minor_formatter(FuncFormatter(minor))
    if x_values is not None:
        ax.xaxis.set_minor_locator(NullLocator())
        ax.set_xticks(sorted(set(x_values)), [_format_n(v) for v in sorted(set(x_values))])


def _save(fig, out_dir: Path, name: str):
    out_dir.mkdir(parents=True, exist_ok=True)
    fig.savefig(out_dir / f"{name}.png", bbox_inches="tight")
    fig.savefig(out_dir / f"{name}.pdf", bbox_inches="tight")
    plt.close(fig)


def _modes_present(runs: pd.DataFrame) -> list[str]:
    return [m for m in MODES if m in set(runs["mode"])]


def _legend(fig, axes):
    handles, labels = [], []
    for ax in np.ravel(axes):
        for h, label in zip(*ax.get_legend_handles_labels()):
            if label not in labels:
                handles.append(h)
                labels.append(label)
    fig.legend(handles, labels, loc="lower center", ncol=3, bbox_to_anchor=(0.5, -0.02))


def scaling(runs: pd.DataFrame, metric: str, ylabel: str, out_dir: Path, name: str):
    """Small multiples per scenario: median over runs vs n, with 95 % bootstrap CI."""
    summary = summarize_configs(runs, metric)
    if summary.empty:
        return
    modes = [m for m in _modes_present(runs) if m in set(summary["mode"])]
    fig, axes = plt.subplots(
        1, len(modes), figsize=(3.0 * len(modes), 3.0), squeeze=False, layout="constrained"
    )
    for ax, mode in zip(axes[0], modes):
        data = summary[summary["mode"] == mode]
        for arm in ARMS:
            d = data[data["arm"] == arm].sort_values("n")
            if d.empty:
                continue
            err = np.vstack([d["median"] - d["ci95_low"], d["ci95_high"] - d["median"]])
            ax.errorbar(
                d["n"], d["median"], yerr=np.nan_to_num(err), capsize=2,
                label=ARM_LABELS[arm], **ARM_STYLE[arm],
            )
        ax.set_xscale("log")
        ax.set_yscale("log")
        _plain_log_axes(ax, data["n"])
        ax.set_title(MODE_LABELS.get(mode, mode))
        ax.set_xlabel("n (Objekte/Partikel)")
    axes[0][0].set_ylabel(ylabel)
    fig.get_layout_engine().set(rect=(0, 0.08, 1, 0.92))
    _legend(fig, axes)
    _save(fig, out_dir, name)


def startup_boxplot(runs: pd.DataFrame, out_dir: Path, name: str = "startup_ttff"):
    """Time to first frame per scenario, arm and cache state (cold/warm)."""
    data = runs.dropna(subset=["startup_timeToFirstFrame"])
    if data.empty:
        return
    modes = _modes_present(data)
    caches = [c for c in ["cold", "warm"] if c in set(data["cache"])] or sorted(set(data["cache"]))
    fig, axes = plt.subplots(
        1, len(modes), figsize=(3.0 * len(modes), 3.0), squeeze=False,
        sharey=True, layout="constrained",
    )
    for ax, mode in zip(axes[0], modes):
        positions, ticks, ticklabels = 0, [], []
        for cache in caches:
            for arm in ARMS:
                values = data[(data["mode"] == mode) & (data["cache"] == cache) & (data["arm"] == arm)][
                    "startup_timeToFirstFrame"
                ]
                if values.empty:
                    continue
                box = ax.boxplot(
                    values, positions=[positions], widths=0.6, patch_artist=True,
                    medianprops={"color": INK}, flierprops={"markersize": 3},
                )
                box["boxes"][0].set(facecolor=ARM_STYLE[arm]["color"], alpha=0.8, edgecolor=INK_SECONDARY)
                ticks.append(positions)
                ticklabels.append(f"{arm}\n{cache}")
                positions += 1
            positions += 0.5
        ax.set_xticks(ticks, ticklabels)
        ax.set_title(MODE_LABELS.get(mode, mode))
        ax.grid(axis="x", visible=False)
    axes[0][0].set_ylabel("Zeit bis zum ersten Frame [ms]")
    _save(fig, out_dir, name)


def warmup_trace(runs: pd.DataFrame, traces: dict[str, np.ndarray], warmup_frames: int,
                 out_dir: Path, name: str = "warmup_trace"):
    """Frame time relative to the run's own sample median, median over runs per frame.

    Normalizing makes runs with different n comparable; the curve should settle
    at 1.0 before the dashed warm-up boundary.
    """
    data = runs[~runs["gpu_timing"]]
    modes = _modes_present(data)
    if not modes:
        return
    fig, axes = plt.subplots(
        1, len(modes), figsize=(3.0 * len(modes), 2.8), squeeze=False,
        sharey=True, layout="constrained",
    )
    for ax, mode in zip(axes[0], modes):
        for arm in ARMS:
            ids = data[(data["mode"] == mode) & (data["arm"] == arm)]["run_id"]
            curves = []
            for run_id in ids:
                trace = traces[run_id]
                reference = np.nanmedian(trace[warmup_frames:])
                if reference > 0:
                    curves.append(trace / reference)
            if not curves:
                continue
            median_curve = np.nanmedian(np.vstack(curves), axis=0)
            ax.plot(
                np.arange(median_curve.size), median_curve, label=ARM_LABELS[arm],
                color=ARM_STYLE[arm]["color"], linestyle=ARM_STYLE[arm]["linestyle"], linewidth=1,
            )
        ax.axvline(warmup_frames, color=INK_SECONDARY, linestyle="--", linewidth=0.8)
        ax.set_yscale("log")
        _plain_log_axes(ax)
        ax.set_title(MODE_LABELS.get(mode, mode))
        ax.set_xlabel("Frame")
    axes[0][0].set_ylabel("Frame-Zeit / Median der Messframes")
    fig.get_layout_engine().set(rect=(0, 0.08, 1, 0.92))
    _legend(fig, axes)
    _save(fig, out_dir, name)
