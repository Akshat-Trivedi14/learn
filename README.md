# Interview Prep

355 interview questions (339 candidate-reported, 16 marked "Likely"), each with an
interview definition, a spoken answer, an example and a detailed explanation. FastAPI backend plus a plain
HTML/CSS/JS frontend, served by one process.

## Run locally

    pip install -r requirements.txt
    uvicorn main:app --reload

Open http://127.0.0.1:8000

## Deploy on Render

1. Create an empty GitHub repository, choose **uploading an existing file**, and drag in
   everything from this folder (`main.py` and `render.yaml` must be at the top level).
2. In the Render dashboard choose **New > Blueprint** and select the repository.
   Render reads `render.yaml` and creates the web service.
3. Without the blueprint: **New > Web Service**, runtime Python,
   build `pip install -r requirements.txt`,
   start `uvicorn main:app --host 0.0.0.0 --port $PORT`.

The free plan sleeps when idle, so the first request after a pause is slow.

## Edit content

- `data/questions.json`: questions, order, priority, sources.
- `data/answers/*.md`: one block per question id: `@id`, `D:` definition, `E:` explanation.
- `data/detailed/*.md`: same format: `D:` spoken answer, `E:` deeper explanation. A first line starting with `> ` is shown as the example.

The app refuses to start if a question has no answer.

`offline/Interview-Prep.html` is a standalone copy that opens without a server. It does not
change when you edit the files above.

## API

`/healthz`, `/api/sections`, `/api/questions`, `/api/questions/{id}`, `/api/search?q=`

"Mark as learned" is stored in your browser only.

Answers are AI-written study notes and were not individually fact-checked.
