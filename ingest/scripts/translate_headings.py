import gzip
import json
import os
import time
import urllib.error
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
CHUNKS_PATH = REPO / "app/public/data/chunks.json.gz"
OUT_PATH = REPO / "app/src/locales/headings.fr.json"
ENV_PATH = REPO / "api/.env"
BATCH_SIZE = 200
MODEL = "gemini-3.5-flash-lite"


def load_api_key() -> str:
    if os.environ.get("GEMINI_API_KEY"):
        return os.environ["GEMINI_API_KEY"]
    if ENV_PATH.exists():
        for line in ENV_PATH.read_text().splitlines():
            if line.startswith("GEMINI_API_KEY="):
                return line.split("=", 1)[1].strip().strip("\"'")
    raise RuntimeError("GEMINI_API_KEY not found in environment or api/.env")


def translate_batch(batch: list[str], api_key: str) -> dict[str, str]:
    url = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
    prompt = (
        "Translate these English Bible pericope section headings into natural, idiomatic French "
        "(Louis Segond / classic French biblical style, concise, no quotes).\n"
        "Return a JSON object mapping each exact English input string to its French translation.\n\n"
        + json.dumps(batch, ensure_ascii=False)
    )
    payload = json.dumps({
        "model": MODEL,
        "messages": [{"role": "user", "content": prompt}],
        "response_format": {"type": "json_object"},
        "temperature": 0.1,
    }).encode()
    req = urllib.request.Request(
        url,
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
    )
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = json.loads(resp.read().decode())
                content = data["choices"][0]["message"]["content"]
                parsed = json.loads(content)
                return {k: str(parsed[k]).strip() for k in batch if k in parsed and str(parsed[k]).strip()}
        except urllib.error.HTTPError as exc:
            wait = 15 * (attempt + 1) if exc.code in (429, 503) else 2 ** attempt
            if attempt == 4:
                raise RuntimeError(f"Batch failed after retries: {exc}") from exc
            time.sleep(wait)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, KeyError) as exc:
            if attempt == 4:
                raise RuntimeError(f"Batch failed after retries: {exc}") from exc
            time.sleep(2 ** attempt)
    return {}


def main() -> None:
    api_key = load_api_key()
    chunks = json.loads(gzip.open(CHUNKS_PATH).read())
    headings = sorted({h[2] for c in chunks for h in c.get("headings", []) if h[2]})

    existing: dict[str, str] = json.loads(OUT_PATH.read_text()) if OUT_PATH.exists() else {}
    remaining = [h for h in headings if h not in existing]
    print(f"Total unique headings: {len(headings)}, remaining: {len(remaining)}")

    batches = [remaining[i : i + BATCH_SIZE] for i in range(0, len(remaining), BATCH_SIZE)]
    for idx, batch in enumerate(batches):
        result = translate_batch(batch, api_key)
        existing.update(result)
        ordered = {h: existing[h] for h in headings if h in existing}
        OUT_PATH.write_text(json.dumps(ordered, ensure_ascii=False, indent=2) + "\n")
        print(f"Batch {idx + 1}/{len(batches)} -> {len(result)}/{len(batch)} translated (saved {len(ordered)})")
        if idx + 1 < len(batches):
            time.sleep(4)

    missing = [h for h in headings if h not in existing]
    print(f"Done. Total saved: {len(existing)}, missing: {len(missing)}")


if __name__ == "__main__":
    main()
