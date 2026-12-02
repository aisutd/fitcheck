# PC setup

Scripts that run FitCheck's AI on a Windows PC with an NVIDIA GPU, and put the app online. They were written for this folder layout, so place them like this (or adjust the paths at the top of each script):

```
workspace/
  fitcheck-local/   this repository
  Steven/local-pc/  recognition/ and cutout/ from here; Steven/models/ holds the trained recognition models
  Ashish/local-pc/  fairness/ from here; Ashish/models/ holds the fairness model; Ashish/AI-bias-Rating/ is that branch
  Anna/local-pc/    tryon/ from here; Anna/model-weights/ holds the IDM-VTON weights
  hosting/          hosting/ from here
  .claude/launch.json   launch.json from here
```

| Folder | What it runs | Port |
|---|---|---|
| `recognition/` | Recognition server: the repo's `services/recognition/server.py` with the combined recognition models | 5050 |
| `cutout/` | Background removal for clothing photos (ISNet `isnet-general-use.onnx`, Apache 2.0, from the rembg releases) | 5070 |
| `fairness/` | Fairness model service and the scripts that trained and tested it | 8010, with the AI-bias-Rating backend on 8787 |
| `tryon/` | IDM-VTON on a 12 GB GPU, behind the repo's `services/tryon` backend | 8002, 8001 |
| `hosting/` | Gateway, Cloudflare tunnel starter and the Cloudflare Pages worker | 8095 |

Not included: trained weights, datasets and private files (`hosting/access.json`, every `.env.local`). Examples are in `hosting/access.example.json` and `hosting/worker/pages/wrangler.example.jsonc`. IDM-VTON is licensed CC BY-NC-SA 4.0: non-commercial use only.
