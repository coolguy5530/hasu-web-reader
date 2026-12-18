#!/usr/bin/env python3
"""Which reading of a name do the story's voice actors say? (for scripts/hasu_terms.json, #184)

The game gives no kana for most names. For each term, take the shortest voiced lines that contain it, romanize
each line (pykakasi) with the term replaced by every candidate reading, and score the clip against each with the
Japanese CTC aligner karaoke_align.py uses: the lowest CTC loss is what is said. Prints the model's own greedy
transcription too. A voice file several lines share is cut to the line's part. Skipped, and not
counted: lines where the term is part of a longer dictionary word (泉 in 温泉, 大道 in 大道具), and clips whose
audio is another line, which score ~1000 for every candidate. The model hears g and k alike (夕霧 scores ゆうきり), so don't settle a k/g question
with it.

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
# CTC loss per target character above which the clip is taken to hold another line: the clips that say their line
# scored 1.5-6 on #184's 37 terms, the shared-voice clips 20-40
OTHER_LINE_LOSS_PER_CHAR = 12.0


def inside_longer_word(turn: dict, term: str) -> bool:
    """The term sits inside a longer JMdict word of the line (the build's tokens; hasu_terms ids start with x)."""
    return any(term in tok["t"] and len(tok["t"].strip()) > len(term) and tok.get("m")
               and not any(m["e"].startswith("x") for m in tok["m"]) for tok in turn["tokensJp"])


def main() -> None:
    candidates: dict[str, list[str]] = json.loads(sys.argv[1])
    per_term = int(sys.argv[2]) if len(sys.argv) > 2 else 4
    tokenizer = AutoTokenizer.from_pretrained(DEFAULT_MODEL_ID)
    features = Wav2Vec2FeatureExtractor.from_pretrained(DEFAULT_MODEL_ID)
    device = "mps" if torch.backends.mps.is_available() else ("cuda" if torch.cuda.is_available() else "cpu")
    model = AutoModelForCTC.from_pretrained(DEFAULT_MODEL_ID).to(device).eval()
    vocab = tokenizer.get_vocab()
    blank = tokenizer.pad_token_id if tokenizer.pad_token_id is not None else 0
    id_to_char = {v: k for k, v in vocab.items()}
    kks = pykakasi.kakasi()

    def target_ids(text: str) -> list[int]:
        romaji = "".join(x["hepburn"] for x in kks.convert(text))
        return [vocab[c] for c in _clean_romaji_for_ctc(romaji, vocab)]

    turns = [t for f in sorted(glob.glob(str(ROOT / "public/data/scenarios/*.json")))
             for t in json.loads(Path(f).read_text(encoding="utf-8"))["turns"]]
    for term, readings in candidates.items():
        hits = sorted((t for t in turns if term in t["textJp"] and t.get("voiceId") and not inside_longer_word(t, term)),
                      key=lambda t: len(t["textJp"]))
        wins: collections.Counter[str] = collections.Counter()
        for t in hits:
            clip = ROOT / "public/assets/story/voice" / f"{t['voiceId']}.webm"
            if not clip.exists():
                continue
            # a voice file several lines share: only this line's part (the build's split times are rounded, so a
            # little either side)
            span = ["-ss", str(max(0.0, t["voiceStartSec"] - 0.3))]
            if t.get("voiceEndSec") is not None:
                span += ["-to", str(t["voiceEndSec"] + 0.3)]
            decoded = subprocess.run(["ffmpeg", "-v", "quiet", *span, "-i", str(clip), "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                                     capture_output=True)
            if decoded.returncode != 0:
                print(f"  {t['voiceId']}: ffmpeg couldn't decode it, skipped")
                continue
            wav = np.frombuffer(decoded.stdout, dtype=np.float32)
            if len(wav) < 1600:
                continue
            with torch.no_grad():
                inputs = features(wav, sampling_rate=16000, return_tensors="pt").input_values.to(device)
                log_probs = torch.log_softmax(model(inputs).logits[0], -1).cpu()
            heard, prev = [], None
            for i in log_probs.argmax(-1).tolist():
                if i != prev and i != blank:
                    heard.append(id_to_char[i])
                prev = i
            text = t["textJp"].replace("\n", "")
            losses, per_char = {}, {}
            for r in readings:
                ids = target_ids(text.replace(term, r))
                # inf when the clip is too short for the reading: it loses rather than scoring 0
                losses[r] = torch.nn.functional.ctc_loss(
                    log_probs[:, None, :], torch.tensor([ids]), torch.tensor([log_probs.shape[0]]),
                    torch.tensor([len(ids)]), blank=blank, reduction="sum").item()
                per_char[r] = losses[r] / max(1, len(ids))
            print(f"  {t['voiceId']}: {text[:40]} | heard: {''.join(heard)[:70]}")
            print("     " + "  ".join(f"{r}={v:.1f}" for r, v in sorted(losses.items(), key=lambda kv: kv[1])))
            if min(per_char.values()) > OTHER_LINE_LOSS_PER_CHAR:
                print("     (another line's audio, not counted)")
                continue
            wins[min(losses, key=losses.get)] += 1
            if sum(wins.values()) >= per_term:
                break
        print(f"== {term}: {dict(wins)}\n", flush=True)


if __name__ == "__main__":
    main()
