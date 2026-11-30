from __future__ import annotations

import argparse
import copy
import json
import random
import time
from contextlib import nullcontext
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.optim import AdamW
from torch.utils.data import DataLoader, WeightedRandomSampler
from transformers import AutoImageProcessor, get_cosine_schedule_with_warmup

from data import (
    AttributeSafeAugment,
    ClothingDataset,
    assert_diverse_splits,
    assert_no_id_leakage,
    collect_split,
    coverage,
    create_label_maps,
    make_class_weights,
    make_collator,
    make_sample_weights,
    normalize_label,
    split_fingerprint,
)
from fitcheck_model import ATTRIBUTES, DEFAULT_BACKBONE, build_model, load_artifacts, save_artifacts
from metrics import compute_metrics, compute_metrics_from_labels


def parse_args():
    parser = argparse.ArgumentParser(description="Fine-tune FitCheck MobileNetV2 on streamed ClothingADC samples.")
    parser.add_argument("--output-dir", type=Path, default=Path("artifacts/fitcheck-mobilenet-v2"))
    parser.add_argument("--baseline-artifact-dir", type=Path, default=Path("artifacts/fitcheck-mobilenet-v2-baseline-35.41-2026-11-29"))
    parser.add_argument("--skip-baseline-comparison", action="store_true")
    parser.add_argument("--backbone", default=DEFAULT_BACKBONE)
    parser.add_argument("--train-samples", type=int, default=1200)
    parser.add_argument("--validation-samples", type=int, default=300)
    parser.add_argument("--test-samples", type=int, default=300)
    parser.add_argument("--shuffle-buffer", type=int, default=256, help="Bounded streaming shuffle window.")
    parser.add_argument("--max-train-shards", type=int, default=12)
    parser.add_argument("--max-eval-shards", type=int, default=12)
    parser.add_argument("--connect-timeout", type=int, default=10)
    parser.add_argument("--read-timeout", type=int, default=60)
    parser.add_argument("--row-timeout", type=int, default=90)
    parser.add_argument("--network-retries", type=int, default=4)
    parser.add_argument("--progress-every", type=int, default=25)
    parser.add_argument("--batch-log-every", type=int, default=10)
    parser.add_argument("--epochs", type=int, choices=range(1, 21), default=20)
    parser.add_argument("--early-stopping-patience", type=int, default=4)
    parser.add_argument("--early-stopping-min-delta", type=float, default=0.1)
    parser.add_argument("--freeze-backbone-epochs", type=int, default=2)
    parser.add_argument("--freeze-backbone", action="store_true", help="Disable backbone fine-tuning (not recommended).")
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--learning-rate", type=float, default=3e-4, help="Classification-head learning rate.")
    parser.add_argument("--backbone-learning-rate", type=float, default=3e-5)
    parser.add_argument("--weight-decay", type=float, default=1e-2)
    parser.add_argument("--warmup-ratio", type=float, default=0.1)
    parser.add_argument("--label-smoothing", type=float, default=0.05)
    parser.add_argument("--dropout", type=float, default=0.3)
    parser.add_argument("--seed", type=int, default=42)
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


def evaluate(model, loader, device, label_maps, phase="evaluation", canonical_truth=None):
    model.eval()
    truth = {attribute: [] for attribute in ATTRIBUTES}
    predictions = {attribute: [] for attribute in ATTRIBUTES}
    with torch.inference_mode():
        for batch_index, batch in enumerate(loader, start=1):
            logits = model(batch["pixel_values"].to(device))
            for attribute in ATTRIBUTES:
                predicted_ids = logits[attribute].argmax(dim=-1).cpu().tolist()
                if canonical_truth is None:
                    truth[attribute].extend(batch["labels"][attribute].tolist())
                    predictions[attribute].extend(predicted_ids)
                else:
                    truth[attribute].extend(canonical_truth[identifier][attribute] for identifier in batch["ids"])
                    predictions[attribute].extend(
                        normalize_label(attribute, label_maps[attribute][index]) for index in predicted_ids
                    )
            if batch_index == 1 or batch_index == len(loader):
                print(f"{phase}: processed batch {batch_index}/{len(loader)}", flush=True)
    if canonical_truth is not None:
        return compute_metrics_from_labels(truth, predictions)
    return compute_metrics(truth, predictions, label_maps)


def evaluate_baseline(artifact_dir, examples, batch_size, device):
    if not artifact_dir or not (artifact_dir / "model.pt").exists():
        print(f"Baseline comparison skipped: no model at {artifact_dir}", flush=True)
        return None
    print(f"Evaluating backed-up baseline on the exact same held-out test images: {artifact_dir}", flush=True)
    model, metadata = load_artifacts(artifact_dir, device)
    processor = AutoImageProcessor.from_pretrained(artifact_dir, local_files_only=True)
    loader = DataLoader(
        ClothingDataset(examples, metadata["labelMaps"]),
        batch_size=batch_size,
        shuffle=False,
        collate_fn=make_collator(processor),
        num_workers=0,
    )
    canonical_truth = {example["id"]: example["labels"] for example in examples}
    comparable = evaluate(
        model, loader, device, metadata["labelMaps"], phase="Baseline test", canonical_truth=canonical_truth
    )
    return {
        "artifactDirectory": str(artifact_dir),
        "reportedArtifactMetrics": metadata.get("testMetrics"),
        "comparableMetrics": comparable,
    }


def metric_comparison(baseline, improved):
    if not baseline:
        return None
    before = baseline["comparableMetrics"]
    return {
        "evaluationRule": "Exact label match on the same ordered held-out image IDs after canonical label normalization.",
        "before": before,
        "after": improved,
        "overallAccuracyDelta": round(improved["overallAccuracy"] - before["overallAccuracy"], 2),
        "attributeAccuracyDelta": {
            attribute: round(improved["attributes"][attribute]["accuracy"] - before["attributes"][attribute]["accuracy"], 2)
            for attribute in ATTRIBUTES
        },
        "groupGapDelta": {
            attribute: (
                None
                if improved["attributes"][attribute]["groupGap"] is None or before["attributes"][attribute]["groupGap"] is None
                else round(improved["attributes"][attribute]["groupGap"] - before["attributes"][attribute]["groupGap"], 2)
            )
            for attribute in ATTRIBUTES
        },
    }


def main():
    args = parse_args()
    if args.smoke:
        args.train_samples, args.validation_samples, args.test_samples, args.epochs = 64, 32, 32, 1
        args.shuffle_buffer = min(args.shuffle_buffer, 64)
        args.max_train_shards = min(args.max_train_shards, 4)
        args.max_eval_shards = min(args.max_eval_shards, 4)
        args.freeze_backbone_epochs = 0
        args.skip_baseline_comparison = True
    if (args.train_samples, args.validation_samples, args.test_samples) != (1200, 300, 300) and not args.smoke:
        raise ValueError("Production training must keep the approved 1200/300/300 sample sizes.")

    seed_everything(args.seed)
    device = device_for_training()
    print(f"Training device: {device}", flush=True)
    print("Streaming bounded ClothingADC samples; the full dataset will not be downloaded.", flush=True)

    loader_options = {
        "connect_timeout": args.connect_timeout,
        "read_timeout": args.read_timeout,
        "row_timeout": args.row_timeout,
        "network_retries": args.network_retries,
        "progress_every": args.progress_every,
    }
    # Keep the existing deterministic collection order and seed. Balancing happens only
    # inside the training sampler, so validation/test IDs remain untouched.
    train_examples = collect_split("train", args.train_samples, args.seed, args.shuffle_buffer, max_shards=args.max_train_shards, **loader_options)
    validation_examples = collect_split("validation", args.validation_samples, args.seed, args.shuffle_buffer, max_shards=args.max_eval_shards, **loader_options)
    test_examples = collect_split("test", args.test_samples, args.seed, args.shuffle_buffer, max_shards=args.max_eval_shards, **loader_options)
    assert_no_id_leakage(train_examples, validation_examples, test_examples)
    diversity_report = assert_diverse_splits(train_examples, validation_examples, test_examples, smoke=args.smoke)
    label_maps = create_label_maps(train_examples)
    category_count = len([label for label in label_maps["category"] if label != "__unknown__"])
    if category_count < 2 and not args.smoke:
        raise RuntimeError("The streamed training sample contains fewer than two clothing categories.")
    if category_count < 2:
        print("SMOKE WARNING: fewer than two clothing categories were sampled; metrics are not production results.", flush=True)

    split_manifest = {
        "dataset": "mikelmh025/ClothingADC",
        "seed": args.seed,
        "sampleCounts": {"train": len(train_examples), "validation": len(validation_examples), "test": len(test_examples)},
        "fingerprints": {
            "train": split_fingerprint(train_examples),
            "validation": split_fingerprint(validation_examples),
            "test": split_fingerprint(test_examples),
        },
        "ids": {
            "train": [example["id"] for example in train_examples],
            "validation": [example["id"] for example in validation_examples],
            "test": [example["id"] for example in test_examples],
        },
    }
    args.output_dir.mkdir(parents=True, exist_ok=True)
    (args.output_dir / "split_manifest.json").write_text(json.dumps(split_manifest, indent=2), encoding="utf-8")
    print(f"Locked held-out test fingerprint: {split_manifest['fingerprints']['test']}", flush=True)

    baseline = None if args.skip_baseline_comparison else evaluate_baseline(args.baseline_artifact_dir, test_examples, args.batch_size, device)

    processor = AutoImageProcessor.from_pretrained(args.backbone)
    collator = make_collator(processor)
    train_dataset = ClothingDataset(train_examples, label_maps, transform=AttributeSafeAugment())
    sampler_generator = torch.Generator().manual_seed(args.seed)
    train_sampler = WeightedRandomSampler(make_sample_weights(train_examples), num_samples=len(train_dataset), replacement=True, generator=sampler_generator)
    train_loader = DataLoader(train_dataset, batch_size=args.batch_size, sampler=train_sampler, collate_fn=collator, num_workers=0, pin_memory=device.type == "cuda")
    validation_loader = DataLoader(ClothingDataset(validation_examples, label_maps), batch_size=args.batch_size, shuffle=False, collate_fn=collator, num_workers=0, pin_memory=device.type == "cuda")
    test_loader = DataLoader(ClothingDataset(test_examples, label_maps), batch_size=args.batch_size, shuffle=False, collate_fn=collator, num_workers=0, pin_memory=device.type == "cuda")

    initially_frozen = not args.freeze_backbone and args.freeze_backbone_epochs > 0
    model = build_model(label_maps, args.backbone, freeze_backbone=initially_frozen or args.freeze_backbone, dropout=args.dropout).to(device)
    optimizer = AdamW(
        [
            {"params": model.heads.parameters(), "lr": args.learning_rate, "name": "heads"},
            {"params": model.backbone.parameters(), "lr": args.backbone_learning_rate, "name": "backbone"},
        ],
        weight_decay=args.weight_decay,
    )
    total_steps = max(1, args.epochs * len(train_loader))
    scheduler = get_cosine_schedule_with_warmup(optimizer, num_warmup_steps=round(total_steps * args.warmup_ratio), num_training_steps=total_steps)
    class_weights = make_class_weights(train_examples, label_maps)
    criteria = {
        attribute: nn.CrossEntropyLoss(weight=class_weights[attribute].to(device), label_smoothing=args.label_smoothing)
        for attribute in ATTRIBUTES
    }
    use_amp = device.type == "cuda"
    scaler = torch.amp.GradScaler("cuda", enabled=use_amp)
    best_state = None
    best_validation = -1.0
    best_epoch = 0
    epochs_without_improvement = 0
    history = []

    for epoch in range(args.epochs):
        if not args.freeze_backbone and epoch == args.freeze_backbone_epochs:
            model.unfreeze_backbone()
            print(f"Epoch {epoch + 1}: unfroze pretrained MobileNetV2 backbone at lr={args.backbone_learning_rate:g}", flush=True)
        epoch_started = time.monotonic()
        print(f"Epoch {epoch + 1}/{args.epochs}: training {len(train_loader)} balanced batches", flush=True)
        model.train()
        running_loss = 0.0
        for batch_index, batch in enumerate(train_loader, start=1):
            optimizer.zero_grad(set_to_none=True)
            amp_context = torch.autocast(device_type="cuda", dtype=torch.float16) if use_amp else nullcontext()
            with amp_context:
                logits = model(batch["pixel_values"].to(device, non_blocking=True))
                loss = sum(criteria[attribute](logits[attribute], batch["labels"][attribute].to(device, non_blocking=True)) for attribute in ATTRIBUTES)
            scaler.scale(loss).backward()
            scaler.unscale_(optimizer)
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
            scaler.step(optimizer)
            scaler.update()
            scheduler.step()
            running_loss += loss.item()
            if batch_index == 1 or batch_index % max(1, args.batch_log_every) == 0 or batch_index == len(train_loader):
                print(
                    f"Epoch {epoch + 1}: batch {batch_index}/{len(train_loader)}, mean loss={running_loss / batch_index:.5f}, "
                    f"head_lr={optimizer.param_groups[0]['lr']:.2e}, backbone_lr={optimizer.param_groups[1]['lr']:.2e}, "
                    f"elapsed={time.monotonic() - epoch_started:.1f}s",
                    flush=True,
                )
        validation_metrics = evaluate(model, validation_loader, device, label_maps, phase=f"Epoch {epoch + 1} validation")
        epoch_result = {"epoch": epoch + 1, "trainLoss": round(running_loss / max(1, len(train_loader)), 5), "validation": validation_metrics}
        history.append(epoch_result)
        print(json.dumps(epoch_result, indent=2), flush=True)
        validation_accuracy = validation_metrics["overallAccuracy"]
        if validation_accuracy > best_validation + args.early_stopping_min_delta:
            best_validation = validation_accuracy
            best_epoch = epoch + 1
            best_state = copy.deepcopy(model.state_dict())
            torch.save({"epoch": best_epoch, "validationAccuracy": best_validation, "modelState": best_state}, args.output_dir / "best-validation-checkpoint.pt")
            epochs_without_improvement = 0
            print(f"Saved new best validation checkpoint: epoch={best_epoch}, accuracy={best_validation:.2f}%", flush=True)
        else:
            epochs_without_improvement += 1
            print(f"No validation improvement for {epochs_without_improvement}/{args.early_stopping_patience} epochs", flush=True)
            if epochs_without_improvement >= args.early_stopping_patience:
                print(f"Early stopping after epoch {epoch + 1}; best epoch was {best_epoch}", flush=True)
                break

    if best_state is None:
        raise RuntimeError("Training produced no checkpoint.")
    model.load_state_dict(best_state)
    print("Running held-out test evaluation on the locked test IDs", flush=True)
    canonical_test_truth = {example["id"]: example["labels"] for example in test_examples}
    test_metrics = evaluate(
        model, test_loader, device, label_maps, phase="Improved test", canonical_truth=canonical_test_truth
    )
    comparison = metric_comparison(baseline, test_metrics)
    metadata = {
        "modelName": "FitCheck MobileNetV2 ClothingADC",
        "baseModel": args.backbone,
        "trainedAt": datetime.now(timezone.utc).isoformat(),
        "device": str(device),
        "smokeRun": args.smoke,
        "dataset": "mikelmh025/ClothingADC",
        "splits": {"train": len(train_examples), "validation": len(validation_examples), "test": len(test_examples)},
        "splitFingerprints": split_manifest["fingerprints"],
        "coverage": {"train": coverage(train_examples), "validation": coverage(validation_examples), "test": coverage(test_examples)},
        "diversityPreflight": diversity_report,
        "validationBestAccuracy": best_validation,
        "bestEpoch": best_epoch,
        "testMetrics": test_metrics,
        "baselineComparison": baseline,
        "metricComparison": comparison,
        "trainingConfig": {
            "maximumEpochs": args.epochs,
            "earlyStoppingPatience": args.early_stopping_patience,
            "headLearningRate": args.learning_rate,
            "backboneLearningRate": args.backbone_learning_rate,
            "freezeBackboneEpochs": args.freeze_backbone_epochs,
            "scheduler": "cosine with linear warmup",
            "weightedSampler": True,
            "classWeightedLoss": True,
            "labelSmoothing": args.label_smoothing,
            "attributeSafeAugmentation": True,
        },
        "trainingHistory": history,
        "limitations": [
            "ClothingADC training labels are web-collected and noisy.",
            "The dataset has no demographic labels; demographic fairness is not measured.",
            "Clothing-group accuracy gaps are recognition diagnostics, not proof of demographic bias.",
        ],
    }
    save_artifacts(model, processor, args.output_dir, metadata)
    (args.output_dir / "evaluation.json").write_text(json.dumps(test_metrics, indent=2), encoding="utf-8")
    if comparison:
        (args.output_dir / "comparison.json").write_text(json.dumps(comparison, indent=2), encoding="utf-8")
    print(f"Saved trained artifacts to {args.output_dir.resolve()}", flush=True)
    print(json.dumps({"testMetrics": test_metrics, "comparison": comparison}, indent=2), flush=True)


if __name__ == "__main__":
    main()
