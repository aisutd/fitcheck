from __future__ import annotations

import json
from pathlib import Path
from typing import Dict

import torch
from torch import nn
from transformers import MobileNetV2Config, MobileNetV2Model


ATTRIBUTES = ("category", "color", "material", "pattern")
DEFAULT_BACKBONE = "google/mobilenet_v2_1.0_224"


class FitCheckMultiHeadModel(nn.Module):
    """One lightweight Hugging Face MobileNetV2 backbone with four classification heads."""

    def __init__(self, backbone: MobileNetV2Model, label_maps: Dict[str, list[str]], dropout: float = 0.2):
        super().__init__()
        self.backbone = backbone
        self.label_maps = label_maps
        hidden_size = int(getattr(backbone.config, "last_block_out_channels", 1280))
        self.dropout = nn.Dropout(dropout)
        self.heads = nn.ModuleDict({
            attribute: nn.Linear(hidden_size, len(label_maps[attribute]))
            for attribute in ATTRIBUTES
        })

    def forward(self, pixel_values: torch.Tensor) -> Dict[str, torch.Tensor]:
        output = self.backbone(pixel_values=pixel_values)
        pooled = output.last_hidden_state.mean(dim=(-2, -1))
        pooled = self.dropout(pooled)
        return {attribute: head(pooled) for attribute, head in self.heads.items()}

    def freeze_backbone(self) -> None:
        for parameter in self.backbone.parameters():
            parameter.requires_grad = False

    def unfreeze_backbone(self) -> None:
        for parameter in self.backbone.parameters():
            parameter.requires_grad = True


def build_model(
    label_maps: Dict[str, list[str]],
    backbone_name: str = DEFAULT_BACKBONE,
    freeze_backbone: bool = True,
    dropout: float = 0.3,
):
    backbone = MobileNetV2Model.from_pretrained(backbone_name)
    model = FitCheckMultiHeadModel(backbone, label_maps, dropout=dropout)
    if freeze_backbone:
        model.freeze_backbone()
    return model


def save_artifacts(model: FitCheckMultiHeadModel, processor, output_dir: Path, metadata: dict) -> None:
    output_dir.mkdir(parents=True, exist_ok=True)
    torch.save(model.state_dict(), output_dir / "model.pt")
    processor.save_pretrained(output_dir)
    payload = {
        **metadata,
        "architecture": "MobileNetV2 multi-head classifier",
        "attributes": list(ATTRIBUTES),
        "labelMaps": model.label_maps,
        "backboneConfig": model.backbone.config.to_dict(),
    }
    (output_dir / "metadata.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")


def load_artifacts(artifact_dir: Path, device: torch.device):
    metadata = json.loads((artifact_dir / "metadata.json").read_text(encoding="utf-8"))
    config = MobileNetV2Config(**metadata["backboneConfig"])
    model = FitCheckMultiHeadModel(MobileNetV2Model(config), metadata["labelMaps"])
    state = torch.load(artifact_dir / "model.pt", map_location=device, weights_only=True)
    model.load_state_dict(state)
    model.to(device).eval()
    return model, metadata
