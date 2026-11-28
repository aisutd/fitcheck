from __future__ import annotations

import argparse
import copy
import json
import random
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.optim import AdamW
from torch.utils.data import DataLoader
from transformers import AutoImageProcessor

from data import ClothingDataset, assert_no_id_leakage, collect_split, coverage, create_label_maps, make_collator
from fitcheck_model import ATTRIBUTES, DEFAULT_BACKBONE, build_model, save_artifacts
from metrics import compute_metrics


def parse_args():
    parser = argparse.ArgumentParser(description="Fine-tune FitCheck MobileNetV2 on streamed ClothingADC samples.")
    parser.add_argument("--output-dir", type=Path, default=Path("artifacts/fitcheck-mobilenet-v2"))
    parser.add_argument("--backbone", default=DEFAULT_BACKBONE)
    parser.add_argument("--train-samples", type=int, default=1200)
    parser.add_argument("--validation-samples", type=int, default=300)
    parser.add_argument("--test-samples", type=int, default=300)
    parser.add_argument("--shuffle-buffer", type=int, default=10000)
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--learning-rate", type=float, default=3e-4)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--unfreeze-backbone", action="store_true")
    parser.add_argument("--smoke", action="store_true", help="Run a tiny one-epoch pipeline check; metrics are not production results.")
    return parser.parse_args()


def device_for_training():
    if torch.cuda.is_available():
        return torch.device("cuda")
    if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")


def seed_everything(seed):
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


def evaluate(model, loader, device, label_maps):
    model.eval()
    truth = {attribute: [] for attribute in ATTRIBUTES}
    predictions = {attribute: [] for attribute in ATTRIBUTES}
    with torch.inference_mode():
        for batch in loader:
            pixel_values = batch["pixel_values"].to(device)
            logits = model(pixel_values)
            for attribute in ATTRIBUTES:
                truth[attribute].extend(batch["labels"][attribute].tolist())
                predictions[attribute].extend(logits[attribute].argmax(dim=-1).cpu().tolist())
    return compute_metrics(truth, predictions, label_maps)


def main():
    args = parse_args()
    if args.smoke:
        args.train_samples, args.validation_samples, args.test_samples, args.epochs = 64, 32, 32, 1
    seed_everything(args.seed)
    device = device_for_training()
    print(f"Training device: {device}")
    print("Streaming bounded ClothingADC samples; the full dataset will not be downloaded.")

    train_examples = collect_split("train", args.train_samples, args.seed, args.shuffle_buffer)
    validation_examples = collect_split("validation", args.validation_samples, args.seed, args.shuffle_buffer)
    test_examples = collect_split("test", args.test_samples, args.seed, args.shuffle_buffer)
    assert_no_id_leakage(train_examples, validation_examples, test_examples)
    label_maps = create_label_maps(train_examples)
    category_count = len([label for label in label_maps["category"] if label != "__unknown__"])
    if category_count < 2 and not args.smoke:
        raise RuntimeError("The streamed training sample contains fewer than two clothing categories. Increase --train-samples/--shuffle-buffer before training; refusing to report a misleading model.")
    if category_count < 2:
        print("SMOKE WARNING: fewer than two clothing categories were sampled. This run verifies plumbing only; its metrics are not valid model results.")

    processor = AutoImageProcessor.from_pretrained(args.backbone)
    collator = make_collator(processor)
    train_loader = DataLoader(ClothingDataset(train_examples, label_maps), batch_size=args.batch_size, shuffle=True, collate_fn=collator, num_workers=0)
    validation_loader = DataLoader(ClothingDataset(validation_examples, label_maps), batch_size=args.batch_size, shuffle=False, collate_fn=collator, num_workers=0)
    test_loader = DataLoader(ClothingDataset(test_examples, label_maps), batch_size=args.batch_size, shuffle=False, collate_fn=collator, num_workers=0)

    model = build_model(label_maps, args.backbone, freeze_backbone=not args.unfreeze_backbone).to(device)
    optimizer = AdamW((parameter for parameter in model.parameters() if parameter.requires_grad), lr=args.learning_rate)
    criterion = nn.CrossEntropyLoss()
    best_state = None
    best_validation = -1.0
    history = []

    for epoch in range(args.epochs):
        model.train()
        running_loss = 0.0
        for batch in train_loader:
            optimizer.zero_grad(set_to_none=True)
            logits = model(batch["pixel_values"].to(device))
            loss = sum(criterion(logits[attribute], batch["labels"][attribute].to(device)) for attribute in ATTRIBUTES)
            loss.backward()
            optimizer.step()
            running_loss += loss.item()
        validation_metrics = evaluate(model, validation_loader, device, label_maps)
        epoch_result = {"epoch": epoch + 1, "trainLoss": round(running_loss / max(1, len(train_loader)), 5), "validation": validation_metrics}
        history.append(epoch_result)
        print(json.dumps(epoch_result, indent=2))
        if validation_metrics["overallAccuracy"] > best_validation:
            best_validation = validation_metrics["overallAccuracy"]
            best_state = copy.deepcopy(model.state_dict())

    if best_state is None:
        raise RuntimeError("Training produced no checkpoint.")
    model.load_state_dict(best_state)
    test_metrics = evaluate(model, test_loader, device, label_maps)
    metadata = {
        "modelName": "FitCheck MobileNetV2 ClothingADC",
        "baseModel": args.backbone,
        "trainedAt": datetime.now(timezone.utc).isoformat(),
        "device": str(device),
        "smokeRun": args.smoke,
        "dataset": "mikelmh025/ClothingADC",
        "splits": {"train": len(train_examples), "validation": len(validation_examples), "test": len(test_examples)},
        "coverage": {"train": coverage(train_examples), "validation": coverage(validation_examples), "test": coverage(test_examples)},
        "validationBestAccuracy": best_validation,
        "testMetrics": test_metrics,
        "trainingHistory": history,
        "limitations": [
            "ClothingADC training labels are web-collected and noisy.",
            "The dataset has no demographic labels; demographic fairness is not measured.",
            "Small streamed samples may not cover all dataset classes.",
        ],
    }
    save_artifacts(model, processor, args.output_dir, metadata)
    (args.output_dir / "evaluation.json").write_text(json.dumps(test_metrics, indent=2), encoding="utf-8")
    print(f"Saved trained artifacts to {args.output_dir.resolve()}")
    print(json.dumps(test_metrics, indent=2))


if __name__ == "__main__":
    main()
