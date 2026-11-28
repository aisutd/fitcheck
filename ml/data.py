from __future__ import annotations

from collections import Counter
from typing import Iterable

from datasets import load_dataset
from PIL import Image
import torch
from torch.utils.data import Dataset

from fitcheck_model import ATTRIBUTES


DATASET_ID = "mikelmh025/ClothingADC"
SOURCE_FIELDS = {"category": "class", "color": "color", "material": "material", "pattern": "pattern"}
UNKNOWN_LABEL = "__unknown__"


def collect_split(split: str, maximum: int, seed: int, shuffle_buffer: int) -> list[dict]:
    """Stream only the requested sample; never materialize the 99.6 GB dataset."""
    stream = load_dataset(DATASET_ID, split=split, streaming=True)
    if split == "train":
        stream = stream.shuffle(seed=seed, buffer_size=shuffle_buffer)
    examples: list[dict] = []
    for row in stream:
        labels = {attribute: str(row.get(field, "")).strip() for attribute, field in SOURCE_FIELDS.items()}
        image = row.get("image")
        if not isinstance(image, Image.Image) or any(not value for value in labels.values()):
            continue
        examples.append({"id": str(row.get("id", len(examples))), "image": image.convert("RGB"), "labels": labels})
        if len(examples) >= maximum:
            break
    if not examples:
        raise RuntimeError(f"No valid ClothingADC examples were streamed from {split}.")
    return examples


def create_label_maps(train_examples: Iterable[dict]) -> dict[str, list[str]]:
    maps = {}
    for attribute in ATTRIBUTES:
        labels = sorted({example["labels"][attribute] for example in train_examples})
        maps[attribute] = labels + ([UNKNOWN_LABEL] if UNKNOWN_LABEL not in labels else [])
    return maps


def coverage(examples: Iterable[dict]) -> dict[str, dict[str, int]]:
    return {
        attribute: dict(Counter(example["labels"][attribute] for example in examples))
        for attribute in ATTRIBUTES
    }


def assert_no_id_leakage(*splits: list[dict]) -> None:
    id_sets = [{example["id"] for example in split} for split in splits]
    for left in range(len(id_sets)):
        for right in range(left + 1, len(id_sets)):
            overlap = id_sets[left] & id_sets[right]
            if overlap:
                raise RuntimeError(f"Data leakage detected: {len(overlap)} IDs occur in multiple splits.")


class ClothingDataset(Dataset):
    def __init__(self, examples: list[dict], label_maps: dict[str, list[str]]):
        self.examples = examples
        self.label_to_id = {
            attribute: {label: index for index, label in enumerate(labels)}
            for attribute, labels in label_maps.items()
        }

    def __len__(self):
        return len(self.examples)

    def __getitem__(self, index):
        example = self.examples[index]
        labels = {
            attribute: self.label_to_id[attribute].get(example["labels"][attribute], self.label_to_id[attribute][UNKNOWN_LABEL])
            for attribute in ATTRIBUTES
        }
        return {"id": example["id"], "image": example["image"], "labels": labels}


def make_collator(processor):
    def collate(batch):
        encoded = processor(images=[item["image"] for item in batch], return_tensors="pt")
        encoded["ids"] = [item["id"] for item in batch]
        encoded["labels"] = {
            attribute: torch.tensor([item["labels"][attribute] for item in batch], dtype=torch.long)
            for attribute in ATTRIBUTES
        }
        return encoded
    return collate
