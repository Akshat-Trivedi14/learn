"""Interview prep site: FastAPI serves the JSON API and the static frontend."""
import json
import re
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles

BASE = Path(__file__).parent


def load_answers(folder: str = "answers") -> dict[int, dict]:
    """Parse data/answers/*.md blocks of the form  @id / D: definition / E: explanation."""
    answers: dict[int, dict] = {}
    for path in sorted((BASE / "data" / folder).glob("*.md")):
        text = path.read_text(encoding="utf-8")
        for block in re.split(r"(?m)^@(?=\d+\n)", text)[1:]:
            number, body = block.split("\n", 1)
            match = re.match(r"D: (.*?)\nE:\n(.*)", body, re.S)
            if not match:
                raise ValueError(f"bad answer block {number} in {path.name}")
            answers[int(number)] = {
                "definition": match.group(1).strip(),
                "explanation": match.group(2).strip(),
            }
    return answers


DATA = json.loads((BASE / "data" / "questions.json").read_text(encoding="utf-8"))
ANSWERS = load_answers()
for number, block in load_answers("detailed").items():
    ANSWERS[number] |= {"spoken": block["definition"], "deep": block["explanation"]}
BY_ID = {q["id"]: q for q in DATA["questions"]}
missing = sorted(i for i in BY_ID if "deep" not in ANSWERS.get(i, {}))
if missing:
    raise RuntimeError(f"questions without answers: {missing}")

app = FastAPI(title="Interview Prep API")
app.add_middleware(GZipMiddleware, minimum_size=1000)


@app.get("/healthz")
def health():
    return {"status": "ok", "questions": len(BY_ID)}


@app.get("/api/sections")
def sections():
    return [
        {**s, "count": sum(q["section"] == s["id"] for q in DATA["questions"])}
        for s in DATA["sections"]
    ]


@app.get("/api/questions")
def questions():
    """The list only. Answers are fetched one at a time when a question is opened."""
    return [
        {k: q[k] for k in ("id", "section", "group", "question", "type", "priority")}
        | {"reports": len(q["cites"])}
        for q in DATA["questions"]
    ]


@app.get("/api/questions/{question_id}")
def question(question_id: int):
    if question_id not in BY_ID:
        raise HTTPException(404, "Question not found")
    return BY_ID[question_id] | ANSWERS[question_id]


@app.get("/api/search")
def search(q: str):
    """Ids of questions whose text or answer contains every word of q."""
    words = q.lower().split()
    if not words:
        return []
    return [
        i for i, item in BY_ID.items()
        if all(w in f"{item['question']} {ANSWERS[i]['definition']} {ANSWERS[i]['explanation']} {ANSWERS[i]['spoken']} {ANSWERS[i]['deep']}".lower()
               for w in words)
    ]


# Keep last: the catch-all static mount must not shadow the API routes.
app.mount("/", StaticFiles(directory=BASE / "static", html=True), name="static")
