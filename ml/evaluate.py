from __future__ import annotations

import argparse
import json
from pathlib import Path

import torch
from torch.utils.data import DataLoader
from transformers import AutoImageProcessor

from data import ClothingDataset, collect_split, make_collator
from fitcheck_model import ATTRIBUTES, load_artifacts
from metrics import compute_metrics


def main():
    parser = argparse.ArgumentParser(description="Evaluate saved FitCheck model artifacts on held-out ClothingADC test data.")
    parser.add_argument("--artifact-dir", type=Path, default=Path("artifacts/fitcheck-mobilenet-v2"))
    parser.add_argument("--test-samples", type=int, default=300)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args()
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model, metadata = load_artifacts(args.artifact_dir, device)
    processor = AutoImageProcessor.from_pretrained(args.artifact_dir, local_files_only=True)
    examples = collect_split("test", args.test_samples, seed=42, shuffle_buffer=1)
    loader = DataLoader(ClothingDataset(examples, metadata["labelMaps"]), batch_size=args.batch_size, shuffle=False, collate_fn=make_collator(processor), num_workers=0)
    truth = {attribute: [] for attribute in ATTRIBUTES}
    predictions = {attribute: [] for attribute in ATTRIBUTES}
    with torch.inference_mode():
        for batch in loader:
            logits = model(batch["pixel_values"].to(device))
            for attribute in ATTRIBUTES:
                truth[attribute].extend(batch["labels"][attribute].tolist())
                predictions[attribute].extend(logits[attribute].argmax(dim=-1).cpu().tolist())
    result = compute_metrics(truth, predictions, metadata["labelMaps"])
    output = args.output or args.artifact_dir / "evaluation.json"
    output.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
