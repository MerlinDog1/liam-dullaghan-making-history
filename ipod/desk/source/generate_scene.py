"""One paced, manually reviewed Vertex image call. No credentials are saved.

Run with --project and --account for Cody's authorized Google login.
Every attempted generation is appended to generations.jsonl, even an HTTP error.
Do not exceed eight calls / USD 2 for this task. Generation is NOT a site build step.
"""
import argparse
import base64
import io
import json
import os
import subprocess
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from PIL import Image

p = argparse.ArgumentParser()
p.add_argument('--project', required=True)
p.add_argument('--account', required=True)
p.add_argument('--id', required=True)
p.add_argument('--prompt', type=Path, required=True)
p.add_argument('--reference', type=Path)
p.add_argument('--output', type=Path, required=True)
args = p.parse_args()
here = Path(__file__).resolve().parent
log = here / 'generations.jsonl'
calls = [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []
if len(calls) >= 8:
    raise SystemExit('Eight-call limit reached')
if calls:
    wait = max(0, calls[-1]['finished_epoch'] + 30 - time.time())
    if wait:
        time.sleep(wait)
token = subprocess.run([
    os.environ.get('GCLOUD', 'gcloud'),
    'auth', 'print-access-token', '--account=' + args.account,
], capture_output=True, text=True, timeout=60).stdout.strip()
if not token:
    raise SystemExit('Authorized Google login unavailable; no API call made')
prompt = args.prompt.read_text().strip()
parts = []
if args.reference:
    im = Image.open(args.reference).convert('RGB')
    im.thumbnail((2048, 2048))
    buf = io.BytesIO()
    im.save(buf, 'JPEG', quality=94)
    parts.append({'inlineData': {'mimeType': 'image/jpeg', 'data': base64.b64encode(buf.getvalue()).decode()}})
parts.append({'text': prompt})
body = {
    'contents': [{'role': 'user', 'parts': parts}],
    'generationConfig': {
        'responseModalities': ['IMAGE', 'TEXT'],
        'imageConfig': {'aspectRatio': '16:9', 'imageSize': '2K'},
    },
}
record = {
    'id': args.id, 'started_utc': datetime.now(timezone.utc).isoformat(),
    'provider': 'Google Cloud Vertex, authorized Cody login', 'model': 'gemini-3-pro-image',
    'aspect': '16:9', 'resolution': '2K', 'prompt': prompt,
    'reference': args.reference.name if args.reference else None,
    'estimated_usd': 0, 'cost_note': 'Estimate; not a billing receipt. 2K image output $0.1344; token input/output added when reported.',
}
t0 = time.time()
url = ('https://aiplatform.googleapis.com/v1/projects/' + args.project +
       '/locations/global/publishers/google/models/gemini-3-pro-image:generateContent')
req = urllib.request.Request(url, data=json.dumps(body).encode(),
                             headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'})
try:
    with urllib.request.urlopen(req, timeout=400) as resp:
        data = json.load(resp)
    record['usage'] = data.get('usageMetadata', {})
    returned = (data.get('candidates') or [{}])[0].get('content', {}).get('parts', [])
    images = [part['inlineData'] for part in returned if part.get('inlineData') and not part.get('thought')]
    if not images:
        record['status'] = 'no image'
        raise RuntimeError('No image returned')
    image = Image.open(io.BytesIO(base64.b64decode(images[-1]['data'])))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    image.save(args.output)
    record.update(status='ok', output=args.output.name, size=list(image.size))
    usage = record['usage']
    text_tokens = sum(d.get('tokenCount', 0) for d in usage.get('candidatesTokensDetails', []) if d.get('modality') == 'TEXT')
    record['estimated_usd'] = round(.1344 + usage.get('promptTokenCount', 0) * .000002 +
                                     (text_tokens + usage.get('thoughtsTokenCount', 0)) * .000012, 6)
except urllib.error.HTTPError as e:
    record.update(status='HTTP ' + str(e.code), error=e.read()[:250].decode(errors='replace'))
    raise
finally:
    record['elapsed_seconds'] = round(time.time() - t0, 2)
    record['finished_epoch'] = time.time()
    with log.open('a') as f:
        f.write(json.dumps(record) + '\n')
    print(json.dumps({k: record.get(k) for k in ['id', 'status', 'size', 'elapsed_seconds', 'estimated_usd']}), flush=True)
