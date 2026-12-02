# FitCheck

## Description

FitCheck is an AI wardrobe app. Photograph a piece of clothing and FitCheck removes the background, recognizes it and fills in its details. It then builds outfits from what you own for each occasion, shaped by a style quiz, shows clothes or a whole outfit on a photo of you, and checks how reliable its own clothing tags are.

## Technologies

- **App:** Expo 57, React Native, Expo Router (web, iOS and Android from one codebase)
- **Backend:** Python (Flask, FastAPI) and Node.js (Express)
- **Models:** FashionCLIP (clothing recognition), ISNet (background removal), IDM-VTON (virtual try-on), scikit-learn (activity monitoring)
- **APIs:** Groq (AI outfit ideas), Gemini (photo analysis), SerpApi (shopping), Supabase (cloud privacy)
- **Tests:** Node logic suites, Playwright, pytest
- **Deployment:** Docker and Docker Compose (one image per service)

## Quick start

Run these from the repository folder:

```bash
npm ci                             # first time only
cp .env.example .env.local         # first time only
npm run web
```

Then open http://localhost:8081.

## Docker

Every service has its own Dockerfile, and Docker Compose runs them together:

```bash
cp docker/.env.example .env        # first time only; fill in the keys you have (all optional)
docker compose up --build
```

Then open http://localhost:8080. Only the web container is published: it serves the app with nginx and forwards `/svc/<port>/...` to the other containers, the same paths the public site uses.

| Image | Dockerfile | Port inside Docker | Needs |
|---|---|---|---|
| web | `Dockerfile` (repository root) | 8080 | Nothing. `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` turn on accounts |
| search | `services/search/Dockerfile` | 5001 | `GROQ_API_KEY` |
| shopping | `server/Dockerfile` (built from the repository root) | 8789 | `SERPAPI_KEY` |
| analysis | `services/analysis/Dockerfile` | 8787 | `GEMINI_API_KEY` |
| privacy | `services/privacy/Dockerfile` | 8000 | The Supabase settings above; saved data in a volume |
| recognition | `services/recognition/Dockerfile` | 5050 | Nothing; downloads FashionCLIP (about 600 MB) on first start |
| tryon | `services/tryon/Dockerfile` | 8001 | A model server: `MODEL_API_URL` and `MODEL_API_KEY` |
| cutout | `pc-setup/cutout/Dockerfile` | 5070 | Nothing; the ISNet model is downloaded and checked during the build |
| model | `pc-setup/tryon/Dockerfile` | 8002 | An NVIDIA GPU (12 GB+) and the IDM-VTON weights; see below |

A feature whose key is missing says it's unavailable; the rest of the app keeps working. Any image builds on its own, for example `docker build -t fitcheck-search services/search`.

For try-on on a machine with an NVIDIA GPU, set `MODEL_API_KEY`, `MODEL_CKPT_DIR` (the IDM-VTON `ckpt` folder) and `MODEL_FP16_DIR` (made once with `pc-setup/tryon/convert_weights.py`) in `.env`, then:

```bash
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up --build
```

CI builds and starts every image on each pull request, except the GPU model image, whose compose file it only checks.

The quiz, closet, outfits, saved looks and travel planner work without any keys or backend. To look around, tap **Try the sample closet**: 49 real garments. The AI features need the backends below.

## Features

| Feature | What it does | Needs |
|---|---|---|
| Outfits | Builds looks for an occasion from your closet, matched to your quiz answers and colors that go together | Nothing |
| Style quiz | 10 questions that shape your recommendations | Nothing |
| Accounts | Log in to keep your closet, quiz answers and saved photo on any device | Privacy, Supabase |
| Add an Item | Removes the photo's background and fills in the details, including occasions | Recognition, background removal |
| Virtual try-on | Puts tops, jackets, pants, skirts, shorts and dresses on a photo of you, one piece or a whole outfit, and can add an uploaded piece to your closet | Try-on |
| Fairness check | Reviews how confident the AI is about a clothing photo | Photo analysis |
| AI outfit ideas | Suggests an outfit for anything you type, using your closet and your style quiz answers | AI search |
| Shopping | Finds pieces that finish a look | Shopping |
| Privacy & data | Saves privacy settings and flags unusual account activity | Privacy |

## Running FitCheck from scratch

### 1. Install the tools (once per computer)

- Node.js 22 or newer. Check with `node --version`.
- Python 3.13 for the lightweight services. Check with `python3 --version`.
- Git

### 2. Get the code

```bash
git clone https://github.com/aisutd/fitcheck.git
cd fitcheck
```

### 3. Install the packages (once)

```bash
npm ci
npm ci --prefix services/search
npm ci --prefix services/analysis

python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
```

Recognition uses PyTorch, so give it its own environment:

```bash
python3 -m venv services/recognition/.venv
source services/recognition/.venv/bin/activate    # Windows: services\recognition\.venv\Scripts\activate
pip install -r services/recognition/requirements.txt "transformers<5"
```

### 4. Add your keys

Copy each `.env.example` you need to `.env.local` in the same folder, then fill it in.

| File | Values | For |
|---|---|---|
| `services/search/.env.local` | `GROQ_API_KEY` | AI outfit ideas |
| `services/analysis/.env.local` | `GEMINI_API_KEY`, `GEMINI_MODEL`, `ALLOWED_ORIGINS` | Fairness check |
| `server/.env.local` | `SERPAPI_KEY`, `SHOPPING_WEB_ORIGIN` | Shopping |
| `services/tryon/.env.local` | `MODEL_API_URL`, `MODEL_API_KEY` | Virtual try-on |
| `services/privacy/.env.local` and `.env.local` | `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Privacy & data |
| `services/recognition/.env.local` | `FASHIONCLIP_MODEL_PATH` (optional) | A different recognition model |

`.env.local` files are ignored by Git. Never put a secret key in code or in the root `.env.local`, because the app can read that file.

For privacy, also turn on anonymous sign-in in Supabase and run `services/privacy/supabase/SETUP_ALL.sql`.

### 5. Start the backends you need

Each one runs in its own terminal, from the repository folder. Activate the matching environment first for the Python ones.

| Service | Port | Command |
|---|---|---|
| Recognition | 5050 | `python services/recognition/server.py` (in `services/recognition/.venv`) |
| Background removal | 5070 | `python pc-setup/cutout/cutout_server.py` (needs `opencv-python`, `onnxruntime`, `fastapi`, `uvicorn` and the model below) |
| Try-on | 8001 | `python -m uvicorn app.main:app --app-dir services/tryon --port 8001` |
| Photo analysis | 8787 | `npm run analysis:server` |
| AI search | 5001 | `npm run search:server` |
| Shopping | 8789 | `npm run shopping:server` |
| Privacy | 8000 | `npm run privacy:server` |

Try-on also needs a running IDM-VTON model server at `MODEL_API_URL`. The first recognition downloads FashionCLIP. Background removal needs `isnet-general-use.onnx` from the [rembg releases](https://github.com/danielgatis/rembg/releases) (Apache 2.0) saved as `pc-setup/models/cutout/isnet-general-use.onnx`. Without it, photos are kept with their background.

`pc-setup/` has the scripts for running all the AI on one PC and putting the app online; see its README.

### 6. Start the app

```bash
npm run web
```

Use `npm run ios` or `npm run android` for a simulator or device. On a real phone, `localhost` means the phone itself, so set your computer's address in `.env.local`.

To stop, press `Ctrl+C` in each terminal.

## Troubleshooting

| Problem | Fix |
|---|---|
| Recognition doesn't fill anything in | Start the recognition server on port 5050. The first photo is slow while the model downloads. |
| Recognition crashes with trained classifiers | Use `transformers` below version 5. |
| "AI search is not configured" | Add `GROQ_API_KEY` to `services/search/.env.local` and restart it. |
| "Model API is not configured" | Set `MODEL_API_URL` and `MODEL_API_KEY` in `services/tryon/.env.local`. |
| "Origin is not allowed" | Add your browser's address to `ALLOWED_ORIGINS` in `services/analysis/.env.local`. |
| "Cloud privacy is unconfigured" | Add the Supabase values to `.env.local`, then restart `npm run web`. |
| "The background couldn't be removed" | Start background removal on port 5070. If it says the piece couldn't be separated, use a plainer background with the whole piece in view. |
| A changed `EXPO_PUBLIC_` value doesn't show up | Restart with `npx expo start --clear`, or add `--clear` to an export. |
| Address already in use | That server is already running in another terminal. |
| Expo Router says routes have no default export | Run `npx expo start --clear`. |
| A new item never appears in outfits | Give it at least one occasion in Wardrobe. |

## Data

| Data | Used for |
|---|---|
| Team-labeled clothing photos | Teaching recognition the app's clothing labels |
| [clothingdatasetsecondhand](https://huggingface.co/datasets/wargoninnovation/clothingdatasetsecondhand) (Wargön Innovation, CC BY 4.0) | Design and material labels, and fairness testing |
| FitCheck team sample photos and clothingdatasetsecondhand | The sample closet's 49 garments (`assets/garments/`), backgrounds removed |
| IDM-VTON released weights (CC BY-NC-SA 4.0) | Virtual try-on |

`services/recognition/` has the labeling and evaluation tools. The trained weights and datasets are not in this repo, so a fresh clone uses the standard FashionCLIP model.

## Results

Scores for the team's trained recognition, on second-hand garments it never saw.

| Tag | Accuracy |
|---|---|
| Type of clothing | 94.1% |
| Color | 88.6% |
| Pattern | 85.1% |
| Material | 76.7% |
| **Average** | **86.1%** |

By wearer, the average was 83.8% on women's clothes, 89.8% on men's and 91.4% on children's.

These come from garment photos without people. Skin tone and body type were not measured, and results on everyday phone photos may differ. A fresh clone won't reproduce them, because the trained weights aren't included.

## Checks

```bash
npm test
npm run typecheck
npm run lint
npm run test:web
```

`npm run test:web` needs a Chromium browser and an exported build: run `npx playwright install chromium` and `npm run build:web -- --output-dir dist-web` first.

## Project layout

```
src/app/                 One file per screen (Expo Router)
src/screens/             Login, wardrobe, quiz, outfits, search and shopping screens
src/features/            Accounts, wardrobe, recognition, try-on, analysis, privacy, quiz and more
src/features/wardrobe/demoCloset.js   The sample closet's garments and their details
src/components/          Shared interface pieces
services/recognition/    Clothing recognition server, labels and evaluation tools
services/tryon/          Try-on backend that calls the IDM-VTON model server
services/analysis/       Photo analysis for the fairness check
services/search/         AI outfit ideas
services/privacy/        Privacy settings, photo storage and activity monitoring
server/                  Shopping search
scripts/                 Logic tests and the web start script
tests/                   Playwright browser tests
assets/                  Images, icons and the sample closet garments
public/                  Home-screen icon and page template for the web app
pc-setup/                Running the AI on one PC and putting the app online
.env.example             Public service addresses to copy into .env.local
Dockerfile, docker/      The web image and its nginx settings
docker-compose*.yml      Every service together; the .gpu file adds the try-on model
```
