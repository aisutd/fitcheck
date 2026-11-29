from __future__ import annotations

from data import collect_split


def main() -> None:
    print("ClothingADC preflight: retrieving one decoded image from every effective split", flush=True)
    results = []
    for split in ("train", "validation", "test"):
        example = collect_split(
            split,
            maximum=1,
            seed=42,
            shuffle_buffer=1,
            max_shards=1,
            connect_timeout=10,
            read_timeout=60,
            row_timeout=90,
            network_retries=4,
            progress_every=1,
        )[0]
        image = example["image"]
        image.load()
        if image.width < 1 or image.height < 1:
            raise RuntimeError(f"{split}: decoded image has invalid dimensions {image.size}")
        results.append((split, example["id"], image.size, example["labels"]))
        print(
            f"PREFLIGHT OK {split}: id={example['id']}, size={image.width}x{image.height}, "
            f"labels={example['labels']}",
            flush=True,
        )

    if len(results) != 3:
        raise RuntimeError("Preflight did not retrieve all three effective splits.")
    print("PREFLIGHT PASSED: train, validation, and test each produced a real decoded image.", flush=True)


if __name__ == "__main__":
    main()
