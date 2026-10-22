"""合成 OMR 評估 — 公有領域 MusicXML → Verovio PDF → Audiveris → 事件級比對。

答案是渲染來源本身, 因此這是「乾淨印刷」的樂觀上限, 不能取代人工核對的
舊掃描 / 管弦樂總譜評估集 (manifest 標 synthetic=true)。

    engine/.venv/bin/python engine/scripts/omr_synth_eval.py [--score NAME ...]
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engine"))

from core.omr import benchmark  # noqa: E402
from core.omr.audiveris import pdf_to_musicxml  # noqa: E402

SAMPLES = ROOT / "engine" / "core" / "sample_scores"
OUT = ROOT / "evaluation" / "omr-synth"
# (來源, 類別, 是否劣化成「老掃描」)
CASES = [
    ("bach_bwv269", "clean-print", False),
    ("bach_bwv277", "clean-print", False),
    ("bach_chorale_024", "clean-print", False),
    ("bach_bwv66-6", "clean-print", False),
    ("bach_bwv846_wtc1_1_prelude", "piano", False),
    ("bach_bwv1047_2_andante", "orchestral", False),
    ("bach_bwv66-6", "old-scan", True),
    ("bach_bwv846_wtc1_1_prelude", "old-scan", True),
]


def degrade(src_pdf: Path, dst_pdf: Path) -> None:
    """模擬老掃描: 150dpi 點陣化 + 歪斜 + 模糊 + 雜訊 + 低對比 (固定種子, 可重現)。"""
    import numpy as np
    import pypdfium2 as pdfium
    from PIL import Image, ImageFilter

    Image.init()  # PDF 寫出器內部用 JPEG, 需先註冊全部 plugin
    rng = np.random.default_rng(7)
    pages = []
    for page in pdfium.PdfDocument(str(src_pdf)):
        img = page.render(scale=150 / 72).to_pil().convert("L")
        img = img.rotate(0.8, resample=Image.BICUBIC, fillcolor=255)
        img = img.filter(ImageFilter.GaussianBlur(0.9))
        arr = np.asarray(img, dtype=np.float32)
        arr = 55 + arr * 0.78 + rng.normal(0, 14, arr.shape)
        pages.append(Image.fromarray(np.clip(arr, 0, 255).astype("uint8")))
    pages[0].save(dst_pdf, save_all=True, append_images=pages[1:], resolution=150)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", action="append", help="只跑指定 id")
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    pages = []
    for source, category, scan in CASES:
        name = f"{source}.scan" if scan else source
        if args.only and name not in args.only:
            continue
        truth = OUT / f"{source}.truth.musicxml"
        shutil.copy(SAMPLES / f"{source}.musicxml", truth)
        pdf = OUT / f"{name}.pdf"
        clean = OUT / f"{source}.pdf"
        if not clean.exists() or not scan:
            subprocess.run(
                ["node", str(ROOT / "scripts/omr-synth/render.mjs"), str(truth), str(clean)],
                check=True, cwd=ROOT,
            )
        if scan:
            degrade(clean, pdf)
        start = time.monotonic()
        try:
            produced = Path(pdf_to_musicxml(str(pdf), output_dir=str(OUT / f"{name}.audiveris")))
        except Exception as error:  # 辨識失敗本身是評估結果, 不中斷整批
            pages.append({"id": name, "category": f"{category}-synthetic", "reviewed": True,
                          "input_pdf": pdf.name, "ground_truth": truth.name,
                          "candidates": [], "engine_error": str(error)[:300]})
            continue
        elapsed = round(time.monotonic() - start, 1)
        pages.append({
            "id": name, "category": f"{category}-synthetic", "reviewed": True, "match_parts_by_index": True,
            "input_pdf": pdf.name, "ground_truth": truth.name,
            "candidates": [{
                "engine": "audiveris",
                "musicxml": str(produced.relative_to(OUT)),
                "elapsed_seconds": elapsed,
            }],
        })
    manifest = OUT / "manifest.json"
    manifest.write_text(json.dumps({"synthetic": True, "pages": pages}, ensure_ascii=False, indent=2))
    result = benchmark.run(manifest)
    (OUT / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2))
    for row in result["results"]:
        print(row["id"], row["state"], f"exact={row.get('exact_event_f1', 0):.3f}", f"offset_free={row.get('offset_free_f1', 0):.3f}",
              f"missing={row.get('missing_or_changed')}", f"extra={row.get('extra_or_changed')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
