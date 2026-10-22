"""隔離環境的單頁 worker；保存模型原始輸出，不自動補譜。"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from typing import Any


def save_metadata(output: Path, metadata: dict[str, Any]) -> None:
    (output / "prediction.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2))


def smt(config: dict[str, Any], image: Path, output: Path) -> None:
    import numpy as np
    import torch
    from PIL import Image
    from smt_model import SMTModelForCausalLM

    torch.set_num_threads(int(config.get("threads", 4)))
    device = config.get("device", "cpu")
    print(f"Loading SMT on {device}", flush=True)
    model, loading = SMTModelForCausalLM.from_pretrained(config["model_dir"], local_files_only=True,
                                                        output_loading_info=True)
    if loading["missing_keys"] or loading["unexpected_keys"] or loading["mismatched_keys"]:
        raise ValueError(f"模型權重與程式不相容：{loading}")
    model = model.to(device).eval()
    with Image.open(image) as source:
        original_size = source.size
        source = source.convert("L")
        scale = min(1.0, model.config.maxw / source.width, model.config.maxh / source.height)
        size = (max(16, int(source.width * scale)), max(16, int(source.height * scale)))
        source = source.resize(size, Image.Resampling.LANCZOS)
        tensor = torch.from_numpy(np.asarray(source).copy()).float().div(255).unsqueeze(0).unsqueeze(0).to(device)
    tokens: list[str] = []
    token_ids: list[int] = []
    eos = False
    limit = min(int(config.get("max_tokens", model.maxlen - 1)), model.maxlen - 1)
    started = time.monotonic()
    with torch.inference_mode():
        encoded = model.forward_encoder(tensor)
        predictions = torch.tensor([[model.w2i["<bos>"]]], device=device)
        for index in range(limit):
            result = model.forward_decoder(encoded, predictions)
            token = int(result.logits[0, -1].argmax().item())
            token_ids.append(token)
            if token == model.w2i["<eos>"]:
                eos = True
                break
            tokens.append(model.i2w[str(token)] if str(token) in model.i2w else model.i2w[token])
            predictions = torch.cat((predictions, torch.tensor([[token]], device=device)), dim=1)
            if index % 100 == 0:
                print(f"tokens={index + 1}, elapsed={time.monotonic() - started:.1f}s", flush=True)
    raw = "".join(tokens).replace("<b>", "\n").replace("<s>", " ").replace("<t>", "\t")
    (output / "tokens.json").write_text(json.dumps({"tokens": tokens, "ids": token_ids}, ensure_ascii=False))
    (output / "prediction.bekrn").write_text(raw)
    # 上游 SynthGenerator.py 用此規則還原 beKern 的分隔標記與省略的 header。
    body = raw.replace("@", "").replace("·", "")
    first_line = next((line for line in body.splitlines() if line.strip() and not line.startswith("!")), "")
    spines = first_line.count("\t") + 1
    normalized = body if first_line.startswith("**kern") else "\t".join(["**kern"] * spines) + "\n" + body
    (output / "prediction.krn").write_text(normalized)
    save_metadata(output, {"native_files": ["tokens.json", "prediction.bekrn", "prediction.krn"],
                           "truncated": not eos, "eos": eos, "token_count": len(token_ids),
                           "device": device, "original_size": original_size, "input_size": size,
                           "conversion_steps": ["restore_token_separators", "remove_bekern_markers", "restore_kern_header"],
                           "elapsed_sec": round(time.monotonic() - started, 2)})
    print(f"SMT completed, EOS={eos}, tokens={len(token_ids)}", flush=True)


def legato(config: dict[str, Any], image: Path, output: Path) -> None:
    import torch
    from PIL import Image
    from legato.models import LegatoModel, LegatoConfig
    from transformers import AutoProcessor, GenerationConfig

    encoder = Path(config.get("encoder_dir", ""))
    if not (encoder / "config.json").is_file():
        raise ValueError("請先取得並設定本機 Llama Vision encoder；worker 不代替使用者申請存取權。")
    model_config = LegatoConfig.from_pretrained(config["model_dir"], local_files_only=True)
    model_config.encoder_pretrained_model_name_or_path = str(encoder)
    model = LegatoModel.from_pretrained(config["model_dir"], config=model_config, local_files_only=True)
    processor = AutoProcessor.from_pretrained(config["model_dir"], local_files_only=True)
    device = config.get("device", "cpu")
    model = model.to(device).eval()
    with Image.open(image) as source:
        inputs = processor(images=[source.convert("RGB")], truncation=False, return_tensors="pt")
    inputs = {key: value.to(device) for key, value in inputs.items()}
    generation = GenerationConfig(max_length=int(config.get("max_tokens", 2048)),
                                  num_beams=int(config.get("beam_size", 10)), repetition_penalty=1.1)
    with torch.inference_mode():
        predictions = model.generate(**inputs, generation_config=generation, use_model_defaults=False)
    ids = predictions[0].tolist()
    abc = processor.batch_decode([ids], skip_special_tokens=True)[0]
    path = output / "prediction.abc"
    path.write_text(abc)
    (output / "tokens.json").write_text(json.dumps(ids))
    eos_id = processor.tokenizer.eos_token_id
    eos = eos_id is not None and eos_id in ids[1:]
    save_metadata(output, {"native_files": ["prediction.abc", "tokens.json"], "eos": eos,
                           "truncated": not eos, "token_count": len(ids), "device": device,
                           "conversion_steps": ["abc2xml_raw_no_cleanup"]})
    tunes = max(1, len(re.findall(r"^X:", abc, re.MULTILINE)))
    subprocess.run([sys.executable, str(Path(config["repository"]) / "utils/abc2xml.py"),
                    "-m", "0", str(tunes), "-o", str(output), str(path)], check=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", choices=["smt", "legato"], required=True)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--image", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    config = json.loads(args.config.read_text())
    sys.path.insert(0, config["repository"])
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    args.output.mkdir(parents=True, exist_ok=True)
    {"smt": smt, "legato": legato}[args.engine](config, args.image, args.output)


if __name__ == "__main__":
    main()
