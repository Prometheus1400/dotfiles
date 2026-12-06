#!/usr/bin/env python3
"""Preview subagents and the work dock with simulated activity. No Pi session required."""

import argparse
from collections.abc import Callable
from dataclasses import dataclass, replace
from functools import partial
import json
import os
from pathlib import Path
import select
import shutil
import sys
import termios
from textwrap import wrap
import tty
from typing import Literal
from unicodedata import combining, east_asian_width


Tone = Literal["heading", "accent", "dim", "muted", "subagent", "rail", "running", "waiting", "done", "error", "composer"]
Paint = Callable[[Tone, str], str]
OutputLayout = Literal["inline", "stacked"]
DEFAULT_OUTPUT_LAYOUT: OutputLayout = "stacked"
DEFAULT_STACKED_LINES = 3
STACKED_LINE_LIMITS = range(1, 6)
THEME_PATH = Path(__file__).resolve().parents[2] / "themes" / "catppuccin-mocha.json"
THEME_ROLE: dict[Tone, str] = {
    "heading": "text",
    "accent": "accent",
    "dim": "dim",
    "muted": "muted",
    "subagent": "muted",
    "rail": "borderMuted",
    "running": "text",
    "waiting": "warning",
    "done": "success",
    "error": "error",
    "composer": "userMessageBg",
}


@dataclass(frozen=True)
class Run:
    label: str
    definition: str
    symbol: str
    status: str
    tone: Tone
    detail: tuple[str, ...] = ()
    model: str = ""
    effort: str | None = None


WAITING = Run("Audit migrations", "reviewer", "?", "waiting on supervisor", "waiting", model="Haiku")
RUNNING = Run(
    "Fix flaky test", "delegate", "◐", "running", "running", ("bash", "41s", "12k tok"), model="Sonnet", effort="high"
)
DONE = Run("Scan configs", "delegate", "✓", "done", "done")
RUNS = (WAITING, RUNNING, DONE)
SEP = " · "
QUESTION = "The migration check needs a baseline. Which one should I use?"
SPINNER = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"
SAMPLE_SETUP = (
    "Starting focused test run",
    "Loaded test configuration",
    "Collected 13 tests",
    "Running 13 tests…",
)
SAMPLE_OUTPUT = (
    "12 passed, 1 retrying…",
    "Retry 1: test_refresh_token failed",
    "Retry 2: test_refresh_token passed",
)


def palette(enabled: bool) -> Paint:
    if not enabled:
        return lambda _tone, text: text
    theme = json.loads(THEME_PATH.read_text(encoding="utf-8"))
    styles: dict[Tone, str] = {}
    for tone, role in THEME_ROLE.items():
        key = theme["colors"][role]
        rgb = ";".join(str(channel) for channel in bytes.fromhex(theme["vars"].get(key, key)[1:]))
        styles[tone] = ("48;2;" if tone == "composer" else "38;2;") + rgb
        if tone in {"heading", "subagent", "error"}:
            styles[tone] = "1;" + styles[tone]

    def paint(tone: Tone, text: str) -> str:
        return f"\x1b[{styles[tone]}m{text}\x1b[0m" if text else text

    return paint


def cells(text: str) -> int:
    # Enough for the sample labels; the Pi component will use visibleWidth.
    return sum(2 if east_asian_width(c) in {"F", "W"} else 1 for c in text if not combining(c))


def truncate(text: str, width: int) -> str:
    if cells(text) <= width:
        return text
    prefix = ""
    for char in text:
        if cells(prefix + char + "…") > width:
            break
        prefix += char
    return prefix.rstrip() + "…"


def row(
    run: Run, width: int, detail: tuple[str, ...], paint: Paint, marker: str = "", *,
    show_definition: bool = False, preview: str = "",
) -> str:
    symbol = run.symbol + " "
    definition = run.definition + SEP if show_definition else ""
    suffix = SEP + run.status
    label = truncate(run.label, width - cells(marker + symbol + definition + suffix))
    used = cells(marker + symbol + definition + label + suffix)
    line = paint("accent", marker) + paint(run.tone, symbol)
    if show_definition:
        line += paint("subagent", run.definition) + paint("dim", SEP)
    line += label
    line += paint("dim", SEP) + paint(run.tone, run.status)
    for field in detail:
        extra = cells(SEP + field)
        if used + extra > width:
            break
        used += extra
        line += paint("dim", SEP) + paint("muted", field)
    room = width - used - cells(SEP)
    if preview and room >= min(8, cells(preview)):
        line += paint("dim", SEP) + paint("muted", truncate(preview, room))
    return line


def activity_row(run: Run, width: int, paint: Paint, compact_status: str, *, preview: str = "") -> str:
    prefix = f"{run.symbol} {run.definition}{SEP}{run.label}{SEP}"
    if cells(prefix + run.status + SEP + run.model) > width:
        run = replace(run, status=compact_status)
    model = run.model
    if run.effort:
        with_effort = f"{model}/{run.effort}"
        if cells(prefix + run.status + SEP + with_effort) <= width:
            model = with_effort
    return row(run, width, (model,) if model else (), paint, show_definition=True, preview=preview)


def activity(
    width: int, paint: Paint, frame: int, output_layout: OutputLayout, stacked_lines: int
) -> list[str]:
    working = replace(RUNNING, symbol=SPINNER[frame % len(SPINNER)], status="running tests")
    step = (frame // 20) % len(SAMPLE_OUTPUT)
    inline = SAMPLE_OUTPUT[step] if output_layout == "inline" else ""
    stacked = []
    if output_layout == "stacked" and stacked_lines:
        tail = (SAMPLE_SETUP + SAMPLE_OUTPUT[:step + 1])[-stacked_lines:]
        stacked = [
            paint("rail", "│ ╰ " if i == len(tail) - 1 else "│ │ ") + paint("muted", truncate(line, width - 4))
            for i, line in enumerate(tail)
        ]
    return [
        paint("accent", "Subagents"),
        paint("rail", "│ ") + activity_row(working, width - 2, paint, "tests", preview=inline),
        *stacked,
        paint("rail", "╰ ") + activity_row(WAITING, width - 2, paint, "needs reply"),
    ]


def workspace(
    width: int, paint: Paint, *, dock_focused: bool = False, frame: int = 0,
    output_layout: OutputLayout, stacked_lines: int,
) -> list[str]:
    queue_hint = [] if dock_focused else [paint("dim", "  <enter> to steer · ↑ to manage")]
    return [
        paint("dim", "PR" + SEP) + paint("accent", "dotfiles#18 ↗") + paint("dim", SEP) + paint("done", "merged"),
        paint("accent", "↳ 1 queued"),
        paint("muted", "    queue Run the focused tests"),
        *queue_hint,
        *activity(width, paint, frame, output_layout, stacked_lines),
        "",
        *(paint("composer", line.ljust(width)) for line in ("", "›", "")),
        "",
    ]


def footer(width: int, paint: Paint) -> str:
    right = "dotfiles · main"
    left = "INSERT · Sonnet 1M · 8.1%"
    if cells(left + right) + 2 > width:
        left = "INSERT · Sonnet"
    return paint("muted", "INSERT") + paint("dim", left[6:] + " " * (width - cells(left + right)) + right)


def dock(
    width: int, paint: Paint, frame: int = 0, *, output_layout: OutputLayout, stacked_lines: int
) -> list[str]:
    return [
        *workspace(width, paint, frame=frame, output_layout=output_layout, stacked_lines=stacked_lines),
        "2 subagents" + paint("dim", SEP) + "1 process" + paint("dim", SEP + "↓/← expand"),
        footer(width, paint),
    ]


def dock_expanded(
    width: int, paint: Paint, *, output_layout: OutputLayout, stacked_lines: int
) -> list[str]:
    return [
        *workspace(width, paint, dock_focused=True, output_layout=output_layout, stacked_lines=stacked_lines),
        "  " + paint("heading", "main"),
        row(RUNNING, width, RUNNING.detail, paint, "  "),
        row(replace(WAITING, status="waiting"), width, ("supervisor",), paint, "›   "),
        "  ◐ dev server" + paint("dim", SEP) + "running" + paint("dim", SEP) + paint("muted", "process"),
        paint("dim", "↑↓ select · Enter inspect · Esc back"),
        footer(width, paint),
    ]


def question(width: int, paint: Paint) -> list[str]:
    return [
        paint("heading", WAITING.label) + SEP + paint("waiting", "question"),
        *wrap(QUESTION, width),
        "",
        paint("heading", "Choose the migration baseline"),
        paint("accent", "› 1. Current release") + paint("muted", " (Recommended)"),
        "  2. Previous release",
        "  3. Type something.",
        "",
        paint("muted", "↑↓ move · Enter select · Esc cancel"),
    ]


def tab_line(paint: Paint, runs_active: bool) -> str:
    runs = paint("accent", "[Runs]") if runs_active else paint("muted", "Runs")
    definitions = paint("muted", "Subagents") if runs_active else paint("accent", "[Subagents]")
    return paint("heading", "/subagents") + paint("muted", SEP) + runs + "  " + definitions


def runs(width: int, paint: Paint) -> list[str]:
    return [
        tab_line(paint, runs_active=True),
        "",
        *(row(run, width, (run.definition,), paint, "› " if run == WAITING else "  ") for run in RUNS),
        "",
        paint("heading", WAITING.definition) + paint("muted", f" · child of {RUNNING.label}"),
        paint("muted", "←→ view · ↑↓ move"),
        paint("muted", "Enter transcript · Esc close"),
    ]


def catalog(width: int, paint: Paint) -> list[str]:
    return [
        tab_line(paint, runs_active=False),
        "",
        "  delegate" + paint("muted", " · built-in"),
        paint("accent", "› reviewer") + paint("muted", " · project"),
        "",
        *wrap("Reviews changes for correctness and missing tests.", width),
        paint("muted", ".pi/subagents/reviewer.md"),
        "",
        paint("muted", "←→ view · ↑↓ move · Esc close"),
    ]


def transcript(width: int, paint: Paint) -> list[str]:
    return [
        paint("heading", WAITING.label + SEP + WAITING.definition),
        paint("muted", f"Child of {RUNNING.label}"),
        paint("waiting", WAITING.status),
        "",
        paint("heading", "Task"),
        *wrap("Check whether the migration breaks compatibility.", width),
        "",
        paint("heading", "Tool · read"),
        "migrations/023_add_index.sql",
        "",
        paint("waiting", "Supervisor · awaiting reply"),
        *wrap(QUESTION, width),
        "",
        paint("muted", "↑↓ scroll · Esc back"),
    ]


def foreground(width: int, paint: Paint) -> list[str]:
    first, *rest = wrap(
        "Blocked: the root is waiting for this run and cannot answer supervisor questions. "
        "Start a background run to ask for a decision.",
        width,
    )
    return [
        paint("heading", "Check cache keys · foreground"),
        "",
        first.replace("Blocked:", paint("error", "Blocked:"), 1),
        *rest,
    ]


SCENES: dict[str, Callable[[int, Paint], list[str]]] = {
    "dock": dock,
    "dock-expanded": dock_expanded,
    "question": question,
    "runs": runs,
    "catalog": catalog,
    "transcript": transcript,
    "foreground": foreground,
}


def animate_dock(width: int, paint: Paint, output_layout: OutputLayout, stacked_lines: int) -> None:
    fd = sys.stdin.fileno()
    settings = termios.tcgetattr(fd)
    base_height = len(dock(width, paint, output_layout="stacked", stacked_lines=0)) + 2  # Include the hint and its blank line.
    try:
        tty.setcbreak(fd)
        sys.stdout.write("\x1b[?1049h\x1b[?25l")
        frame = 0
        while True:
            layout_hint = f"stacked · +/- {stacked_lines}" if output_layout == "stacked" else "inline"
            hint = f"{layout_hint} · v switch · q quit"
            available = max(0, shutil.get_terminal_size().lines - base_height)
            rows = dock(width, paint, frame, output_layout=output_layout, stacked_lines=min(stacked_lines, available))
            lines = [*rows, "", paint("dim", hint)]
            sys.stdout.write("\x1b[H" + "\n".join(line + "\x1b[K" for line in lines) + "\x1b[J")
            sys.stdout.flush()
            ready, _, _ = select.select([fd], [], [], 0.1)
            if ready:
                key = os.read(fd, 1)
                if key in {b"q", b"\x1b", b""}:
                    break
                if key == b"v":
                    output_layout = "stacked" if output_layout == "inline" else "inline"
                elif output_layout == "stacked" and key in {b"+", b"-"}:
                    count = stacked_lines + (1 if key == b"+" else -1)
                    if count in STACKED_LINE_LIMITS:
                        stacked_lines = count
            frame += 1
    except KeyboardInterrupt:
        pass
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, settings)
        sys.stdout.write("\x1b[?25h\x1b[?1049l")
        sys.stdout.flush()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scene", nargs="?", choices=tuple(SCENES))
    parser.add_argument("--animate", action="store_true", help="animate the dock (v switches layout, +/- adjusts lines, q quits)")
    parser.add_argument("--output-layout", choices=("inline", "stacked"), default=DEFAULT_OUTPUT_LAYOUT)
    parser.add_argument("--stacked-lines", type=int, choices=STACKED_LINE_LIMITS, default=DEFAULT_STACKED_LINES)
    parser.add_argument("--width", type=int, default=max(36, shutil.get_terminal_size((72, 24)).columns))
    parser.add_argument("--color", choices=("auto", "always", "never"), default="auto")
    args = parser.parse_args()
    if args.width < 36:
        parser.error("--width must be at least 36")
    paint = palette(args.color == "always" or (
        args.color == "auto" and sys.stdout.isatty() and "NO_COLOR" not in os.environ
    ))
    if args.animate:
        if args.scene not in (None, "dock") or not (sys.stdin.isatty() and sys.stdout.isatty()):
            parser.error("--animate requires the dock scene and an interactive terminal")
        terminal_width = shutil.get_terminal_size().columns
        if terminal_width < 36:
            parser.error("animated preview requires at least 36 terminal columns")
        animate_dock(min(args.width, terminal_width), paint, args.output_layout, args.stacked_lines)
        return
    scenes = {
        **SCENES,
        "dock": partial(dock, output_layout=args.output_layout, stacked_lines=args.stacked_lines),
        "dock-expanded": partial(dock_expanded, output_layout=args.output_layout, stacked_lines=args.stacked_lines),
    }
    if args.scene:
        print("\n".join(scenes[args.scene](args.width, paint)))
        return
    print("\n\n".join(
        "\n".join([paint("muted", f"[{name}]"), *render(args.width, paint)])
        for name, render in scenes.items()
    ))


if __name__ == "__main__":
    main()
