#!/usr/bin/env python3
"""Which reading of a name do the story's voice actors say? (for scripts/hasu_terms.json, #184)

The game gives no kana for most names. For each term, take the shortest voiced lines that contain it, romanize
each line (pykakasi) with the term replaced by every candidate reading, and score the clip against each with the
Japanese CTC aligner karaoke_align.py uses: the lowest CTC loss is what is said. Prints the model's own greedy
transcription too; a clip whose transcription is another line (a voice file shared by several lines) scores
~1000 for every candidate and should be ignored. The model hears g and k alike (夕霧 scores ゆうきり), so don't
settle a k/g question with it.

  uv run --group karaoke python -I scripts/check_term_readings.py '{"大道": ["おおみち", "だいどう"]}' [clips per term]

Reads public/data/scenarios/*.json and the voice clips in public/assets/story/voice/ (the local store).
"""

from __future__ import annotations

import collections
import glob
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pykakasi
import torch
from transformers import AutoModelForCTC, AutoTokenizer, Wav2Vec2FeatureExtractor

sys.path.insert(0, str(Path(__file__).resolve().parent))
from karaoke_align import DEFAULT_MODEL_ID, _clean_romaji_for_ctc  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def main() -> None:
    candidates: dict[str, list[str]] = json.loads(sys.argv[1])
    per_term = int(sys.argv[2]) if len(sys.argv) > 2 else 4
    tokenizer = AutoTokenizer.from_pretrained(DEFAULT_MODEL_ID)
    features = Wav2Vec2FeatureExtractor.from_pretrained(DEFAULT_MODEL_ID)
    model = AutoModelForCTC.from_pretrained(DEFAULT_MODEL_ID).eval()
    vocab = tokenizer.get_vocab()
    blank = tokenizer.pad_token_id or 0
    id_to_char = {v: k for k, v in vocab.items()}
    kks = pykakasi.kakasi()

    def target_ids(text: str) -> list[int]:
        romaji = "".join(x["hepburn"] for x in kks.convert(text))
        return [vocab[c] for c in _clean_romaji_for_ctc(romaji, vocab)]

    turns = [t for f in sorted(glob.glob(str(ROOT / "public/data/scenarios/*.json")))
             for t in json.loads(Path(f).read_text(encoding="utf-8"))["turns"]]
    for term, readings in candidates.items():
        hits = sorted((t for t in turns if term in t["textJp"] and t.get("voiceId")), key=lambda t: len(t["textJp"]))
        wins: collections.Counter[str] = collections.Counter()
        for t in hits:
            clip = ROOT / "public/assets/story/voice" / f"{t['voiceId']}.webm"
            if not clip.exists():
                continue
            pcm = subprocess.run(["ffmpeg", "-v", "quiet", "-i", str(clip), "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                                 capture_output=True, check=True).stdout
            wav = np.frombuffer(pcm, dtype=np.float32)
            if len(wav) < 1600:
                continue
            with torch.no_grad():
                inputs = features(wav, sampling_rate=16000, return_tensors="pt").input_values
                log_probs = torch.log_softmax(model(inputs).logits[0], -1)
            heard, prev = [], None
            for i in log_probs.argmax(-1).tolist():
                if i != prev and i != blank:
                    heard.append(id_to_char[i])
                prev = i
            text = t["textJp"].replace("\n", "")
            losses = {}
            for r in readings:
                ids = target_ids(text.replace(term, r))
                losses[r] = torch.nn.functional.ctc_loss(
                    log_probs[:, None, :], torch.tensor([ids]), torch.tensor([log_probs.shape[0]]),
                    torch.tensor([len(ids)]), blank=blank, reduction="sum", zero_infinity=True).item()
            wins[min(losses, key=losses.get)] += 1
            print(f"  {t['voiceId']}: {text[:40]} | heard: {''.join(heard)[:70]}")
            print("     " + "  ".join(f"{r}={v:.1f}" for r, v in sorted(losses.items(), key=lambda kv: kv[1])))
            if sum(wins.values()) >= per_term:
                break
        print(f"== {term}: {dict(wins)}\n", flush=True)


if __name__ == "__main__":
    main()
