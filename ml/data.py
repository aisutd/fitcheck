from __future__ import annotations

import os

# huggingface_hub reads these values during import, so set them before importing datasets.
os.environ.setdefault("HF_HUB_ETAG_TIMEOUT", "30")
os.environ.setdefault("HF_HUB_DOWNLOAD_TIMEOUT", "60")

import signal
import re
import hashlib
import math
import random
import threading
import time
import unicodedata
from collections import Counter
from contextlib import contextmanager
from datetime import datetime
from io import BytesIO
from pathlib import Path
from typing import Iterable
from urllib.parse import quote, urljoin, urlparse

import requests
from datasets import DownloadConfig, load_dataset
from PIL import Image, ImageOps
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry
import torch
from torch.utils.data import Dataset

from fitcheck_model import ATTRIBUTES

DATASET_ID = "mikelmh025/ClothingADC"
DATASET_CONFIG = "default"
SOURCE_FIELDS = {"category": "class", "color": "color", "material": "material", "pattern": "pattern"}
UNKNOWN_LABEL = "__unknown__"
LABEL_ALIASES = {
    "category": {
        "t shirt": "T-Shirt",
        "t-shirt": "T-Shirt",
        "tshirt": "T-Shirt",
        "tee": "T-Shirt",
    },
    "color": {
        "gray": "Grey",
        "multi color": "Multicolor",
        "multi-color": "Multicolor",
        "multi coloured": "Multicolor",
    },
    "material": {
        "gore tex": "Gore-Tex",
        "gore-tex": "Gore-Tex",
    },
    "pattern": {
        "animal-print": "Animal Print",
        "polka dots": "Polka Dot",
        "stripes": "Striped",
        "tie dye": "Tie-Dye",
        "tie-dye": "Tie-Dye",
    },
}
RETRYABLE_STATUS_CODES = (429, 500, 502, 503, 504)
HF_BASE_URL = "https://huggingface.co/"
_SHARD_LAYOUT_CACHE: dict[str, list[str]] | None = None
_USES_HASH_PARTITIONS = False


class RowReadTimeout(TimeoutError):
    pass


def _log(message: str) -> None:
    timestamp = datetime.now().strftime("%H:%M:%S")
    print(f"[{timestamp}] {message}", flush=True)


def _python_value(value):
    """Convert Arrow-like scalar wrappers without changing normal Python values."""
    if hasattr(value, "as_py") and callable(value.as_py):
        return value.as_py()
    return value


def _describe_value(value) -> str:
    """Describe row values without printing image bytes or other large payloads."""
    value = _python_value(value)
    if isinstance(value, dict):
        parts = []
        for key, nested in value.items():
            nested = _python_value(nested)
            if isinstance(nested, (bytes, bytearray, memoryview)):
                parts.append(f"{key}=bytes[{len(nested)}]")
            else:
                parts.append(f"{key}={type(nested).__name__}")
        return f"dict({', '.join(parts)})"
    if isinstance(value, (bytes, bytearray, memoryview)):
        return f"{type(value).__name__}[{len(value)}]"
    return type(value).__name__


def _normalize_text(value) -> str:
    value = _python_value(value)
    if value is None:
        return ""
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace").strip()
    return str(value).strip()


def normalize_label(attribute: str, value) -> str:
    """Canonicalize noisy ClothingADC labels without merging distinct garment concepts."""
    text = _normalize_text(value)
    if not text:
        return ""
    text = unicodedata.normalize("NFKC", text)
    text = re.sub(r"[_/]", " ", text)
    text = re.sub(r"\s*[-–—]\s*", "-", text)
    text = re.sub(r"\s+", " ", text).strip(" .,:;|")
    if not text or text.casefold() in {"n/a", "na", "none", "null", "unknown", "__unknown__"}:
        return UNKNOWN_LABEL
    key = text.casefold()
    alias = LABEL_ALIASES.get(attribute, {}).get(key)
    if alias:
        return alias
    # Title casing removes duplicate classes caused only by inconsistent casing.
    return text.title()


class AttributeSafeAugment:
    """Mild geometry-only augmentation that preserves category, color, material, and pattern."""

    def __call__(self, image: Image.Image) -> Image.Image:
        image = image.copy()
        if random.random() < 0.5:
            image = ImageOps.mirror(image)
        if random.random() < 0.6:
            width, height = image.size
            scale = random.uniform(0.90, 1.0)
            crop_width = max(1, round(width * scale))
            crop_height = max(1, round(height * scale))
            left = random.randint(0, max(0, width - crop_width))
            top = random.randint(0, max(0, height - crop_height))
            image = image.crop((left, top, left + crop_width, top + crop_height)).resize(
                (width, height), Image.Resampling.BILINEAR
            )
        if random.random() < 0.3:
            fill = image.resize((1, 1), Image.Resampling.BILINEAR).getpixel((0, 0))
            image = image.rotate(
                random.uniform(-5.0, 5.0),
                resample=Image.Resampling.BILINEAR,
                fillcolor=fill,
            )
        return image


def _decode_image(
    value,
    session: requests.Session,
    timeout: tuple[int, int],
) -> tuple[Image.Image | None, str | None]:
    """Decode PIL, raw bytes, or Parquet Image structs into an owned RGB image."""
    value = _python_value(value)
    if isinstance(value, Image.Image):
        try:
            image = value.convert("RGB")
            image.load()
            return image, None
        except Exception as error:
            return None, f"PIL decode failed: {type(error).__name__}"

    payload = None
    path = None
    if isinstance(value, dict):
        payload = _python_value(value.get("bytes"))
        path = _python_value(value.get("path"))
    elif isinstance(value, (bytes, bytearray, memoryview)):
        payload = value
    else:
        return None, f"unsupported image value: {_describe_value(value)}"

    if isinstance(payload, memoryview):
        payload = payload.tobytes()
    elif isinstance(payload, bytearray):
        payload = bytes(payload)
    if isinstance(payload, bytes) and payload:
        try:
            with Image.open(BytesIO(payload)) as source:
                image = source.convert("RGB")
                image.load()
            return image, None
        except Exception as error:
            return None, f"image bytes decode failed: {type(error).__name__}"

    if isinstance(path, str) and path.strip():
        path = path.strip()
        try:
            if urlparse(path).scheme in {"http", "https"}:
                response = session.get(path, timeout=timeout)
                response.raise_for_status()
                with Image.open(BytesIO(response.content)) as source:
                    image = source.convert("RGB")
                    image.load()
            else:
                with Image.open(Path(path)) as source:
                    image = source.convert("RGB")
                    image.load()
            return image, None
        except Exception as error:
            return None, f"image path decode failed: {type(error).__name__}"

    if isinstance(value, dict):
        return None, "image struct has neither non-empty bytes nor a usable path"
    return None, "image bytes are empty"


def _retry_session(retries: int) -> requests.Session:
    retry = Retry(
        total=retries,
        connect=retries,
        read=retries,
        status=retries,
        backoff_factor=1.5,
        status_forcelist=RETRYABLE_STATUS_CODES,
        allowed_methods=frozenset({"GET"}),
        raise_on_status=False,
    )
    session = requests.Session()
    session.mount("https://", HTTPAdapter(max_retries=retry))
    session.headers["User-Agent"] = "FitCheck-ClothingADC-evaluation/1.0"
    return session


def _absolute_hf_url(value: str) -> str:
    """Normalize Hub API entries while preserving already absolute HTTPS and hf:// paths."""
    cleaned = value.strip()
    if cleaned.startswith("hf://"):
        return cleaned
    if cleaned.startswith("//"):
        return f"https:{cleaned}"
    parsed = urlparse(cleaned)
    if parsed.scheme in {"http", "https"}:
        return cleaned
    return urljoin(HF_BASE_URL, cleaned.lstrip("/"))


def _stable_hf_paths(urls: list[str]) -> list[str]:
    """Convert converter API redirects to stable Hub filesystem paths when source shards are known."""
    total = len(urls)
    stable: list[str] = []
    pattern = re.compile(r"/api/datasets/[^/]+/[^/]+/parquet/[^/]+/([^/]+)/(\d+)\.parquet$")
    for value in urls:
        absolute = _absolute_hf_url(value)
        match = pattern.search(urlparse(absolute).path)
        if match:
            physical_split = match.group(1)
            index = int(match.group(2))
            stable.append(
                f"hf://datasets/{DATASET_ID}@main/data/"
                f"{physical_split}-{index:05d}-of-{total:05d}.parquet"
            )
        else:
            stable.append(absolute)
    return stable


def _request_shard_list(
    split: str,
    session: requests.Session,
    timeout: tuple[int, int],
) -> list[str]:
    hub_url = (
        f"https://huggingface.co/api/datasets/{DATASET_ID}/parquet/"
        f"{quote(DATASET_CONFIG, safe='')}/{quote(split, safe='')}"
    )
    response = session.get(hub_url, timeout=timeout)
    if response.ok:
        payload = response.json()
        if isinstance(payload, list):
            return [_absolute_hf_url(url) for url in payload if isinstance(url, str) and url.strip()]
    return []


def _fetch_shard_layout(connect_timeout: int, read_timeout: int, retries: int) -> dict[str, list[str]]:
    """Return physical split URLs, or disjoint shard-level splits when Hub metadata is inconsistent."""
    global _SHARD_LAYOUT_CACHE, _USES_HASH_PARTITIONS
    if _SHARD_LAYOUT_CACHE is not None:
        return _SHARD_LAYOUT_CACHE

    session = _retry_session(retries)
    timeout = (connect_timeout, read_timeout)
    _log(f"requesting Parquet shard layout (timeout={connect_timeout}s/{read_timeout}s, retries={retries})")
    physical = {
        split: _request_shard_list(split, session, timeout)
        for split in ("train", "validation", "test")
    }
    if all(physical.values()):
        _SHARD_LAYOUT_CACHE = {split: _stable_hf_paths(urls) for split, urls in physical.items()}
        _USES_HASH_PARTITIONS = False
        _log("using physical train, validation, and test Parquet splits")
        return _SHARD_LAYOUT_CACHE

    train_urls = physical["train"]
    if not train_urls:
        raise RuntimeError(f"Hugging Face returned no Parquet files for {DATASET_ID}/train.")

    stable = _stable_hf_paths(train_urls)
    _SHARD_LAYOUT_CACHE = {split: stable for split in ("train", "validation", "test")}
    _USES_HASH_PARTITIONS = True
    _log(
        "WARNING: repository metadata declares validation/test, but the Hub exposes only physical train files; "
        "using deterministic 80/10/10 image-ID partitions across the same diverse source shards"
    )
    return _SHARD_LAYOUT_CACHE


def _fetch_parquet_urls(split: str, connect_timeout: int, read_timeout: int, retries: int) -> list[str]:
    """Fetch bounded-compatible paths without resolving/materializing all dataset rows."""
    layout = _fetch_shard_layout(connect_timeout, read_timeout, retries)
    urls = layout.get(split, [])
    if not urls:
        raise RuntimeError(f"No effective Parquet shard partition is available for {split}.")
    _log(f"{split}: first source path is {urls[0]}")
    return urls


def _select_evenly(urls: list[str], maximum: int) -> list[str]:
    """Select bounded, evenly spaced shards so small runs still see broad label coverage."""
    if maximum <= 0 or len(urls) <= maximum:
        return urls
    if maximum == 1:
        return [urls[len(urls) // 2]]
    indices = [round(index * (len(urls) - 1) / (maximum - 1)) for index in range(maximum)]
    return [urls[index] for index in dict.fromkeys(indices)]


def _row_belongs_to_split(row_id: str, split: str) -> bool:
    """Create stable, non-overlapping 80/10/10 partitions when only one physical split exists."""
    if not _USES_HASH_PARTITIONS:
        return True
    bucket = int.from_bytes(hashlib.sha256(f"{DATASET_ID}:{row_id}".encode("utf-8")).digest()[:8], "big") % 100
    if split == "train":
        return bucket < 80
    if split == "validation":
        return 80 <= bucket < 90
    if split == "test":
        return bucket >= 90
    raise ValueError(f"Unsupported split: {split}")


@contextmanager
def _row_deadline(seconds: int):
    """Interrupt a stalled remote row read on Linux/Colab; no-op on unsupported platforms."""
    supported = seconds > 0 and hasattr(signal, "SIGALRM") and threading.current_thread() is threading.main_thread()
    if not supported:
        yield
        return

    def handle_timeout(_signum, _frame):
        raise RowReadTimeout(f"Remote row read exceeded {seconds} seconds")

    previous_handler = signal.getsignal(signal.SIGALRM)
    signal.signal(signal.SIGALRM, handle_timeout)
    signal.setitimer(signal.ITIMER_REAL, seconds)
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous_handler)


def _open_stream(split: str, urls: list[str], seed: int, shuffle_buffer: int, retries: int):
    stream = load_dataset(
        "parquet",
        data_files={split: urls},
        split=split,
        streaming=True,
        columns=["id", "image", "class", "color", "material", "pattern"],
        download_config=DownloadConfig(max_retries=retries),
    )
    if shuffle_buffer > 1:
        stream = stream.shuffle(seed=seed, buffer_size=shuffle_buffer)
    return stream


def collect_split(
    split: str,
    maximum: int,
    seed: int,
    shuffle_buffer: int,
    max_shards: int = 12,
    connect_timeout: int = 10,
    read_timeout: int = 60,
    row_timeout: int = 90,
    network_retries: int = 4,
    progress_every: int = 25,
) -> list[dict]:
    """Stream a bounded sample from selected shards; never download the 99.6 GB dataset."""
    if maximum <= 0:
        raise ValueError("maximum must be positive")

    available_urls = _fetch_parquet_urls(split, connect_timeout, read_timeout, network_retries)
    selected_urls = _select_evenly(available_urls, max_shards)
    effective_buffer = max(1, min(shuffle_buffer, maximum))
    _log(
        f"{split}: selected {len(selected_urls)}/{len(available_urls)} remote shards; "
        f"target={maximum}, shuffle_buffer={effective_buffer}"
    )
    _log(f"{split}: selected shard files={[url.rsplit('/', 1)[-1] for url in selected_urls]}")
    if effective_buffer > 1:
        _log(f"{split}: first row appears after at most {effective_buffer} rows fill the shuffle buffer")

    examples: list[dict] = []
    seen_ids: set[str] = set()
    rejection_counts: Counter[str] = Counter()
    rejection_logs = 0
    rejected_rows = 0
    partition_filtered = 0
    image_session = _retry_session(network_retries)
    image_timeout = (connect_timeout, read_timeout)
    started = time.monotonic()
    last_error: Exception | None = None
    first_row_logged = False
    base_quota, extra = divmod(maximum, len(selected_urls))
    shard_quotas = [base_quota + (1 if index < extra else 0) for index in range(len(selected_urls))]
    _log(f"{split}: per-shard sample quotas={shard_quotas}")

    for shard_index, (url, quota) in enumerate(zip(selected_urls, shard_quotas), start=1):
        if quota == 0 or len(examples) >= maximum:
            continue
        shard_start_count = len(examples)
        shard_exhausted = False
        for attempt in range(1, network_retries + 2):
            _log(
                f"{split}: opening shard {shard_index}/{len(selected_urls)} "
                f"({url.rsplit('/', 1)[-1]}, quota={quota}, attempt {attempt}/{network_retries + 1})"
            )
            try:
                stream = _open_stream(
                    split,
                    [url],
                    seed + shard_index * 1_009 + attempt - 1,
                    effective_buffer,
                    network_retries,
                )
                iterator = iter(stream)
                while len(examples) - shard_start_count < quota and len(examples) < maximum:
                    with _row_deadline(row_timeout):
                        row = next(iterator)
                    if not first_row_logged:
                        _log(f"{split}: received first decoded row after {time.monotonic() - started:.1f}s")
                        field_types = {str(key): _describe_value(value) for key, value in row.items()}
                        _log(f"{split}: first row fields/types={field_types}")
                        _log(f"{split}: expected label fields={list(SOURCE_FIELDS.values())}")
                        first_row_logged = True

                    labels = {attribute: normalize_label(attribute, row.get(field)) for attribute, field in SOURCE_FIELDS.items()}
                    row_id = _normalize_text(row.get("id"))
                    if row_id and not _row_belongs_to_split(row_id, split):
                        partition_filtered += 1
                        continue

                    rejection_reasons = []
                    if not row_id:
                        rejection_reasons.append("missing id")
                    elif row_id in seen_ids:
                        rejection_reasons.append("duplicate id")
                    for attribute, label in labels.items():
                        if not label:
                            rejection_reasons.append(f"missing label:{attribute}")

                    image, image_error = _decode_image(row.get("image"), image_session, image_timeout)
                    if image_error:
                        rejection_reasons.append(image_error)

                    if rejection_reasons:
                        rejected_rows += 1
                        rejection_counts.update(rejection_reasons)
                        if rejection_logs < 10:
                            _log(
                                f"{split}: rejected row id={row_id or '<missing>'}; "
                                f"reasons={rejection_reasons}; image_type={_describe_value(row.get('image'))}"
                            )
                            rejection_logs += 1
                        continue

                    examples.append({"id": row_id, "image": image, "labels": labels})
                    seen_ids.add(row_id)
                    if len(examples) == 1 or len(examples) % max(1, progress_every) == 0 or len(examples) == maximum:
                        category_count = len({item["labels"]["category"] for item in examples})
                        _log(
                            f"{split}: loaded {len(examples)}/{maximum} valid images "
                            f"({rejected_rows} rejected, {partition_filtered} assigned to other splits, "
                            f"{category_count} categories, {time.monotonic() - started:.1f}s)"
                        )
                break
            except StopIteration:
                shard_exhausted = True
                break
            except Exception as error:
                last_error = error
                if attempt > network_retries:
                    break
                delay = min(2 ** (attempt - 1), 15)
                _log(
                    f"{split}: shard {shard_index} interrupted "
                    f"({type(error).__name__}: {error}); retrying in {delay}s"
                )
                time.sleep(delay)

        shard_loaded = len(examples) - shard_start_count
        _log(
            f"{split}: shard {shard_index}/{len(selected_urls)} contributed {shard_loaded}/{quota} images; "
            f"total={len(examples)}/{maximum}"
        )
        if shard_exhausted and shard_loaded < quota:
            _log(f"{split}: WARNING shard {shard_index} ended before its quota was met")

    if rejection_counts:
        _log(f"{split}: rejection summary={dict(rejection_counts)}")
    if not examples:
        detail = f" Last error: {last_error}" if last_error else ""
        raise RuntimeError(f"No valid ClothingADC examples were streamed from {split}.{detail}")
    if len(examples) < maximum:
        _log(f"{split}: WARNING collected {len(examples)}/{maximum}; continuing with available samples")
    _log(f"{split}: complete in {time.monotonic() - started:.1f}s; label coverage={coverage(examples)}")
    return examples


def create_label_maps(train_examples: Iterable[dict]) -> dict[str, list[str]]:
    maps = {}
    for attribute in ATTRIBUTES:
        labels = sorted({example["labels"][attribute] for example in train_examples})
        maps[attribute] = labels + ([UNKNOWN_LABEL] if UNKNOWN_LABEL not in labels else [])
    return maps


def coverage(examples: Iterable[dict]) -> dict[str, dict[str, int]]:
    return {attribute: dict(Counter(example["labels"][attribute] for example in examples)) for attribute in ATTRIBUTES}


def split_fingerprint(examples: Iterable[dict]) -> str:
    ordered_ids = "\n".join(example["id"] for example in examples)
    return hashlib.sha256(ordered_ids.encode("utf-8")).hexdigest()


def make_sample_weights(examples: list[dict]) -> torch.Tensor:
    """Balance all four heads while keeping exactly the same unique training sample."""
    counts = {attribute: Counter(example["labels"][attribute] for example in examples) for attribute in ATTRIBUTES}
    raw = []
    for example in examples:
        rarity = [1.0 / math.sqrt(counts[attribute][example["labels"][attribute]]) for attribute in ATTRIBUTES]
        raw.append(sum(rarity) / len(rarity))
    mean = sum(raw) / max(1, len(raw))
    normalized = [min(5.0, max(0.2, value / mean)) for value in raw]
    return torch.tensor(normalized, dtype=torch.double)


def make_class_weights(examples: list[dict], label_maps: dict[str, list[str]]) -> dict[str, torch.Tensor]:
    weights = {}
    for attribute in ATTRIBUTES:
        counts = Counter(example["labels"][attribute] for example in examples)
        raw = [1.0 / math.sqrt(counts[label]) if counts[label] else 1.0 for label in label_maps[attribute]]
        mean = sum(raw) / max(1, len(raw))
        weights[attribute] = torch.tensor(
            [min(4.0, max(0.25, value / mean)) for value in raw],
            dtype=torch.float32,
        )
    return weights


def assert_diverse_splits(train: list[dict], validation: list[dict], test: list[dict], smoke: bool = False) -> dict:
    """Require meaningful per-split and shared label coverage before any model training begins."""
    named_splits = {"train": train, "validation": validation, "test": test}
    label_sets = {
        split: {
            attribute: {example["labels"][attribute] for example in examples}
            for attribute in ATTRIBUTES
        }
        for split, examples in named_splits.items()
    }
    shared = {
        attribute: set.intersection(*(label_sets[split][attribute] for split in named_splits))
        for attribute in ATTRIBUTES
    }
    minimum_per_split = 3 if smoke else 8
    minimum_shared = 2 if smoke else 6
    minimum_train_overlap = 0.5 if smoke else 0.8
    failures = []
    train_overlap = {"validation": {}, "test": {}}
    for split, attributes in label_sets.items():
        for attribute, labels in attributes.items():
            if len(labels) < minimum_per_split:
                failures.append(
                    f"{split}.{attribute} has {len(labels)} unique labels; requires {minimum_per_split}"
                )
    for attribute, labels in shared.items():
        if len(labels) < minimum_shared:
            failures.append(
                f"shared {attribute} coverage is {len(labels)} labels; requires {minimum_shared}"
            )
    for split in ("validation", "test"):
        for attribute in ATTRIBUTES:
            evaluation_labels = label_sets[split][attribute]
            ratio = (
                len(evaluation_labels & label_sets["train"][attribute]) / len(evaluation_labels)
                if evaluation_labels else 0.0
            )
            train_overlap[split][attribute] = round(ratio, 4)
            if ratio < minimum_train_overlap:
                failures.append(
                    f"{split}.{attribute} train-label overlap is {ratio:.1%}; "
                    f"requires {minimum_train_overlap:.0%}"
                )

    report = {
        "perSplitUniqueLabels": {
            split: {attribute: len(labels) for attribute, labels in attributes.items()}
            for split, attributes in label_sets.items()
        },
        "sharedLabels": {attribute: sorted(labels) for attribute, labels in shared.items()},
        "minimumPerSplit": minimum_per_split,
        "minimumShared": minimum_shared,
        "trainLabelOverlap": train_overlap,
        "minimumTrainOverlap": minimum_train_overlap,
    }
    _log(f"DIVERSITY PREFLIGHT report={report}")
    if failures:
        raise RuntimeError("DIVERSITY PREFLIGHT FAILED: " + "; ".join(failures))
    _log("DIVERSITY PREFLIGHT PASSED: all splits have sufficient unique and shared label coverage")
    return report


def assert_no_id_leakage(*splits: list[dict]) -> None:
    id_sets = [{example["id"] for example in split} for split in splits]
    for left in range(len(id_sets)):
        for right in range(left + 1, len(id_sets)):
            overlap = id_sets[left] & id_sets[right]
            if overlap:
                raise RuntimeError(f"Data leakage detected: {len(overlap)} IDs occur in multiple splits.")


class ClothingDataset(Dataset):
    def __init__(self, examples: list[dict], label_maps: dict[str, list[str]], transform=None):
        self.examples = examples
        self.transform = transform
        self.label_to_id = {
            attribute: {label: index for index, label in enumerate(labels)}
            for attribute, labels in label_maps.items()
        }

    def __len__(self):
        return len(self.examples)

    def __getitem__(self, index):
        example = self.examples[index]
        image = self.transform(example["image"]) if self.transform else example["image"]
        labels = {
            attribute: self.label_to_id[attribute].get(example["labels"][attribute], self.label_to_id[attribute][UNKNOWN_LABEL])
            for attribute in ATTRIBUTES
        }
        return {"id": example["id"], "image": image, "labels": labels}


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
