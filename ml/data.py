from __future__ import annotations

import os

# huggingface_hub reads these values during import, so set them before importing datasets.
os.environ.setdefault("HF_HUB_ETAG_TIMEOUT", "30")
os.environ.setdefault("HF_HUB_DOWNLOAD_TIMEOUT", "60")

import signal
import threading
import time
from collections import Counter
from contextlib import contextmanager
from datetime import datetime
from typing import Iterable
from urllib.parse import quote

import requests
from datasets import DownloadConfig, load_dataset
from PIL import Image
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry
import torch
from torch.utils.data import Dataset

from fitcheck_model import ATTRIBUTES

DATASET_ID = "mikelmh025/ClothingADC"
DATASET_CONFIG = "default"
SOURCE_FIELDS = {"category": "class", "color": "color", "material": "material", "pattern": "pattern"}
UNKNOWN_LABEL = "__unknown__"
RETRYABLE_STATUS_CODES = (429, 500, 502, 503, 504)


class RowReadTimeout(TimeoutError):
    pass


def _log(message: str) -> None:
    timestamp = datetime.now().strftime("%H:%M:%S")
    print(f"[{timestamp}] {message}", flush=True)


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


def _fetch_parquet_urls(split: str, connect_timeout: int, read_timeout: int, retries: int) -> list[str]:
    """Fetch official remote shard URLs without resolving/materializing all dataset rows."""
    session = _retry_session(retries)
    timeout = (connect_timeout, read_timeout)
    hub_url = (
        f"https://huggingface.co/api/datasets/{DATASET_ID}/parquet/"
        f"{quote(DATASET_CONFIG, safe='')}/{quote(split, safe='')}"
    )
    _log(f"{split}: requesting Parquet shard list (timeout={connect_timeout}s/{read_timeout}s, retries={retries})")
    response = session.get(hub_url, timeout=timeout)
    if response.ok:
        payload = response.json()
        if isinstance(payload, list) and all(isinstance(url, str) for url in payload):
            return payload

    viewer_url = f"https://datasets-server.huggingface.co/parquet?dataset={quote(DATASET_ID, safe='')}"
    _log(f"{split}: Hub shard endpoint returned {response.status_code}; trying datasets-server fallback")
    response = session.get(viewer_url, timeout=timeout)
    response.raise_for_status()
    files = response.json().get("parquet_files", [])
    urls = [
        item["url"]
        for item in files
        if item.get("config") == DATASET_CONFIG and item.get("split") == split and isinstance(item.get("url"), str)
    ]
    if not urls:
        raise RuntimeError(f"Hugging Face returned no Parquet files for {DATASET_ID}/{split}.")
    return urls


def _select_evenly(urls: list[str], maximum: int) -> list[str]:
    """Select bounded, evenly spaced shards so small runs still see broad label coverage."""
    if maximum <= 0 or len(urls) <= maximum:
        return urls
    if maximum == 1:
        return [urls[len(urls) // 2]]
    indices = [round(index * (len(urls) - 1) / (maximum - 1)) for index in range(maximum)]
    return [urls[index] for index in dict.fromkeys(indices)]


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
    if split == "train" and shuffle_buffer > 1:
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
    effective_buffer = max(1, min(shuffle_buffer, maximum)) if split == "train" else 1
    _log(
        f"{split}: selected {len(selected_urls)}/{len(available_urls)} remote shards; "
        f"target={maximum}, shuffle_buffer={effective_buffer}"
    )
    if split == "train" and effective_buffer > 1:
        _log(f"{split}: first row appears after at most {effective_buffer} rows fill the shuffle buffer")

    examples: list[dict] = []
    seen_ids: set[str] = set()
    skipped = 0
    started = time.monotonic()
    last_error: Exception | None = None

    for attempt in range(1, network_retries + 2):
        _log(f"{split}: opening stream (attempt {attempt}/{network_retries + 1})")
        try:
            stream = _open_stream(split, selected_urls, seed + attempt - 1, effective_buffer, network_retries)
            iterator = iter(stream)
            first_row_logged = bool(examples)
            while len(examples) < maximum:
                with _row_deadline(row_timeout):
                    row = next(iterator)
                if not first_row_logged:
                    _log(f"{split}: received first decoded row after {time.monotonic() - started:.1f}s")
                    first_row_logged = True
                labels = {attribute: str(row.get(field, "")).strip() for attribute, field in SOURCE_FIELDS.items()}
                image = row.get("image")
                row_id = str(row.get("id", ""))
                if not row_id or row_id in seen_ids or not isinstance(image, Image.Image) or any(not value for value in labels.values()):
                    skipped += 1
                    continue
                examples.append({"id": row_id, "image": image.convert("RGB"), "labels": labels})
                seen_ids.add(row_id)
                if len(examples) == 1 or len(examples) % max(1, progress_every) == 0 or len(examples) == maximum:
                    category_count = len({item["labels"]["category"] for item in examples})
                    _log(
                        f"{split}: loaded {len(examples)}/{maximum} valid images "
                        f"({skipped} skipped, {category_count} categories, {time.monotonic() - started:.1f}s)"
                    )
            break
        except StopIteration:
            _log(f"{split}: selected shards ended after {len(examples)} valid images")
            break
        except Exception as error:
            last_error = error
            if attempt > network_retries:
                break
            delay = min(2 ** (attempt - 1), 15)
            _log(f"{split}: stream interrupted ({type(error).__name__}: {error}); retrying in {delay}s")
            time.sleep(delay)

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
