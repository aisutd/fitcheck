# FitCheck MobileNetV2 ClothingADC model card

## Model

- Architecture: pretrained `google/mobilenet_v2_1.0_224` with four classification heads
- Attributes: clothing category, color, material, and pattern
- Dataset: `mikelmh025/ClothingADC`
- Final artifact location: `ml/artifacts/fitcheck-mobilenet-v2/`
- Training sample sizes: 1,200 train, 300 validation, 300 test

The repository contains the original finalized artifacts. Running the application does not train or
modify the model.

## Verified held-out results

| Metric | Accuracy | Macro F1 | Clothing-group gap |
| --- | ---: | ---: | ---: |
| Overall | 35.41% | 29.05% | — |
| Category | 42.33% | 42.28% | 72.00 points |
| Color | 48.33% | 44.57% | 64.00 points |
| Material | 31.67% | 18.09% | 77.05 points |
| Pattern | 19.33% | 11.25% | 100.00 points |

The complete per-group results and sample counts are stored in `evaluation.json` and
`metadata.json` beside the model.

## Intended use

The model provides prototype clothing tags for FitCheck and supplies evidence for an image-level
recognition-risk rating. The rating combines prediction confidence with matching held-out
clothing-group accuracy when at least five held-out examples are available.

`Low Risk`, `Moderate Risk`, and `High Risk` describe the chance that clothing recognition may be
unreliable. `Insufficient Evidence` is shown when the held-out evidence is too small. None of these
ratings establishes demographic bias.

## Limitations

- ClothingADC has no labeled skin-tone, body-type, gender, ethnicity, disability, or other
  demographic evaluation fields. Demographic fairness is therefore not measured.
- Clothing-group performance differences are not demographic-bias measurements.
- Pattern accuracy is low, and several rare pattern/material groups have zero held-out accuracy.
- Web-collected labels can be noisy or inconsistent, and visual material recognition is inherently
  ambiguous for some images.
- Confidence is model uncertainty, not evidence of discrimination by itself.
- A single uploaded image cannot confirm algorithmic bias.

The dashboard must preserve these distinctions and should encourage optional human review when a
prediction will influence a user-facing decision.
