from __future__ import annotations

from collections import defaultdict

from sklearn.metrics import accuracy_score, precision_recall_fscore_support

from fitcheck_model import ATTRIBUTES


def compute_metrics_from_labels(truth: dict[str, list[str]], predictions: dict[str, list[str]]) -> dict:
    attributes = {}
    for attribute in ATTRIBUTES:
        y_true = truth[attribute]
        y_pred = predictions[attribute]
        precision, recall, f1, _ = precision_recall_fscore_support(y_true, y_pred, average="macro", zero_division=0)
        group_totals = defaultdict(int)
        group_correct = defaultdict(int)
        for expected, predicted in zip(y_true, y_pred):
            group_totals[expected] += 1
            group_correct[expected] += int(expected == predicted)
        groups = [
            {
                "label": label,
                "accuracy": round(100 * group_correct[label] / total, 2),
                "sampleCount": total,
            }
            for label, total in group_totals.items()
        ]
        groups.sort(key=lambda item: (-item["sampleCount"], item["label"]))
        accuracies = [group["accuracy"] for group in groups]
        attributes[attribute] = {
            "accuracy": round(100 * accuracy_score(y_true, y_pred), 2),
            "precision": round(100 * precision, 2),
            "recall": round(100 * recall, 2),
            "f1": round(100 * f1, 2),
            "sampleCount": len(y_true),
            "groupGap": round(max(accuracies) - min(accuracies), 2) if len(accuracies) > 1 else None,
            "groups": groups,
        }
    return {
        "overallAccuracy": round(sum(item["accuracy"] for item in attributes.values()) / len(ATTRIBUTES), 2),
        "overallPrecision": round(sum(item["precision"] for item in attributes.values()) / len(ATTRIBUTES), 2),
        "overallRecall": round(sum(item["recall"] for item in attributes.values()) / len(ATTRIBUTES), 2),
        "overallF1": round(sum(item["f1"] for item in attributes.values()) / len(ATTRIBUTES), 2),
        "attributes": attributes,
        "fairnessScope": "Clothing-group performance only. ClothingADC has no demographic labels, so demographic fairness is not measured.",
    }


def compute_metrics(truth: dict[str, list[int]], predictions: dict[str, list[int]], label_maps: dict[str, list[str]]) -> dict:
    truth_labels = {
        attribute: [label_maps[attribute][index] for index in truth[attribute]]
        for attribute in ATTRIBUTES
    }
    prediction_labels = {
        attribute: [label_maps[attribute][index] for index in predictions[attribute]]
        for attribute in ATTRIBUTES
    }
    return compute_metrics_from_labels(truth_labels, prediction_labels)
