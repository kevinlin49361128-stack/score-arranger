"""One MIDI rendering path, with explicit notation/expression and repeat policies."""
from __future__ import annotations

import copy
import os
import tempfile
from pathlib import Path
from typing import Any

from music21 import bar, repeat, spanner, stream


def prepare_midi(score: stream.Score, *, expression: bool = False,
                 expand_repeats: bool = False,
                 smooth_part_indices: list[int] | None = None) -> stream.Score:
    """Never mutate cached source or notation; fail explicitly on invalid repeats."""
    if type(expression) is not bool or type(expand_repeats) is not bool:
        raise ValueError("表情與反覆展開選項必須是布林值")
    result = copy.deepcopy(score)
    if expand_repeats:
        try:
            result = result.expandRepeats()
        except Exception as error:
            raise ValueError(f"反覆結構無法安全展開，請校對或選擇按譜面一次：{error}") from error
    else:
        # music21's MIDI writer otherwise expands repeats implicitly.
        for measure in result.recurse().getElementsByClass(stream.Measure):
            if isinstance(measure.leftBarline, bar.Repeat):
                measure.leftBarline = None
            if isinstance(measure.rightBarline, bar.Repeat):
                measure.rightBarline = None
        for element in list(result.recurse()):
            if isinstance(element, (repeat.RepeatExpression, spanner.RepeatBracket)):
                result.remove(element, recurse=True)
    if expression:
        from .performance import apply_playback_expression
        apply_playback_expression(result, smooth_part_indices=smooth_part_indices)
    return result


def export_midi(score: stream.Score, path: str, *, expression: bool = False,
                expand_repeats: bool = False,
                smooth_part_indices: list[int] | None = None) -> dict[str, Any]:
    prepared = prepare_midi(score, expression=expression, expand_repeats=expand_repeats,
                            smooth_part_indices=smooth_part_indices)
    destination = Path(path)
    # A failed writer must not truncate a previously exported user file.
    descriptor, temporary = tempfile.mkstemp(prefix=f".{destination.name}.", suffix=".mid", dir=destination.parent)
    os.close(descriptor)
    try:
        prepared.write("midi", fp=temporary)
        os.replace(temporary, destination)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    return {"exported_to": path, "size_bytes": destination.stat().st_size,
            "expression": expression, "expand_repeats": expand_repeats}
