"""Read-only release audit. Prints counts/paths, never credential values."""
import ast
import hashlib
import re
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parents[1]

def git(*args):
    return subprocess.check_output(["git", *args], cwd=root)

candidates = set(git("ls-files", "-z", "--cached", "--others", "--exclude-standard").decode().split("\0")) - {""}
# A deliberate audited release tree, not blanket staging. Refuse private env,
# database/media cache, local build output, keys, archives and symlinks.
blocked = []
for name in candidates:
    p = Path(name)
    if ((p.name.startswith(".env") and p.name != ".env.example") or p.name == "freq-runtime.env"
            or any(part in {".data", ".venv", "node_modules", ".tools", ".exact", "__pycache__", ".git", ".ruff_cache", ".pytest_cache", ".fallow", "test-results", "playwright-report"} for part in p.parts)
            or p.parts[:2] in (("ios", "build"), ("android", "build"))
            or p.suffix in {".db", ".sqlite", ".sqlite3", ".pem", ".key", ".keystore", ".apk", ".ipa", ".zip", ".p12"}
            or (root / p).is_symlink()):
        blocked.append(name)
if blocked:
    raise SystemExit("Unsafe candidate paths: " + str(sorted(blocked)))
# Look for common live secret formats without reporting matched bytes. Known
# tests use short dummy values and docs only describe variable names.
patterns = [re.compile(rb"sb_secret_[A-Za-z0-9_-]{20,}"), re.compile(rb"sk_[A-Za-z0-9_-]{32,}"),
            re.compile(rb"postgres(?:ql)?(?:\+\w+)?://[^\s:/]+:[^\s@]+@[^\s/]*\.supabase\.(?:com|co)"),
            re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----")]
issues = []
for name in sorted(candidates):
    p = root / name
    if p.is_file() and p.stat().st_size <= 10_000_000 and any(pattern.search(p.read_bytes()) for pattern in patterns):
        issues.append(name)
if issues:
    raise SystemExit("Possible sensitive material in candidate paths (values suppressed): " + str(issues))
index = (root / "dist/index.html").read_bytes()
refs = re.findall(rb'/assets/(radio\.[0-9a-f]{12}\.js)', index)
assert len(refs) == 1, "Expected exactly one current static JS asset"
bundle = root / "dist/assets" / refs[0].decode()
assert hashlib.sha256(bundle.read_bytes()).hexdigest()[:12] == bundle.name.split(".")[1], "Static bundle fingerprint mismatch"
assert {p.name for p in bundle.parent.glob("*.js")} == {bundle.name}, "Unexpected stale static assets"
style_refs = re.findall(rb'/assets/(session\.[0-9a-f]{12}\.css)', index)
assert len(style_refs) == 1, "Expected exactly one critical session stylesheet"
style = root / "dist/assets" / style_refs[0].decode()
assert hashlib.sha256(style.read_bytes()).hexdigest()[:12] == style.name.split(".")[1], "Critical CSS fingerprint mismatch"
assert {p.name for p in style.parent.glob("*.css")} == {style.name}, "Unexpected stale static styles"
assert {"dist/index.html", "dist/404.html", str(bundle.relative_to(root)), str(style.relative_to(root)), "radio/assets/freq-app-icon.svg", "radio/assets/voice-coach-worklet.js", "radio/assets/sarvam-voice-license.txt", "frontend/vendor/sarvam-voice/LICENSE.txt"} <= candidates
sample = root / "radio/assets/reviewer-sample.25e27cfc8ee4.mp3"
assert str(sample.relative_to(root)) in candidates and 0 < sample.stat().st_size <= 250_000, "Missing or oversized fictional sample"
assert hashlib.sha256(sample.read_bytes()).hexdigest() == "25e27cfc8ee4363b6b7ab31c74150869adbe654cba51698df190687cd1591b26", "Fictional sample digest mismatch"
assert "!" + str(sample.relative_to(root)) in (root / ".dockerignore").read_text().splitlines(), "Sample missing from explicit Docker allowlist"
assert str(sample.name).encode() in bundle.read_bytes(), "Sample asset not referenced by current bundle"
assert not any(name.startswith("radio/assets/concept/") for name in candidates), "Old reference raster crops must not be published"
for p in (root/"frontend/radio.css",root/"frontend/web.ts",root/"frontend/hardware3d.ts",bundle):
    assert b"/fonts/concept/" not in p.read_bytes(), "Old raster hardware referenced by current release: " + p.name
# The split runtime has an explicit, narrow Docker context. No development
# source, credentials, local data or tests enter the container.
required_runtime = {"backend/__init__.py", "backend/api.py", "backend/worker.py",
                    "backend/server_security.py", "backend/language_support.py", "backend/memory.py", "backend/dictate.py", "backend/document_ai.py", "backend/dubbing.py", "backend/voice_coach.py", "backend/editorial.py",
                    "shared/languages.json", "shared/timezones.json", "scripts/serve-render.py"}
assert required_runtime <= candidates, "Incomplete backend/shared runtime"
docker_allowlist = set((root / ".dockerignore").read_text().splitlines())
assert {"!" + name for name in required_runtime} <= docker_allowlist, "Missing explicit Docker runtime path"
# Only the source/static data selected in Dockerfile + explicit .dockerignore.
assert "COPY . ." not in (root / "Dockerfile").read_text()
assert not re.search(r"(?im)^\s*(ARG|ENV)\s+(SUPABASE|SARVAM|DATABASE)", (root / "Dockerfile").read_text())
assert (root / ".dockerignore").read_text().splitlines().count("*") == 1

# Keep the marketing mount, Docker context and tracked public files in lockstep.
# Parse the static literal without importing the API (which could open a DB).
api_ast = ast.parse((root / "backend/api.py").read_text())
manifest = next(node for node in api_ast.body if isinstance(node, ast.Assign)
                and any(isinstance(t, ast.Name) and t.id == "LANDING_PUBLIC_FILES" for t in node.targets))
landing_files = {"landing/" + name for name in ast.literal_eval(manifest.value)}
assert {"landing/index.html", "landing/style.css", "landing/main.js"} <= landing_files
assert landing_files <= candidates and all((root / name).is_file() for name in landing_files)
assert {line for line in docker_allowlist if line.startswith("!landing/")} == (
    {"!landing/", "!landing/assets/"} | {"!" + name for name in landing_files}
), "Unexpected landing files in public Docker context"
assert {"landing/*", "landing/assets/*"} <= docker_allowlist, "Landing must default-deny other files"
assert "COPY landing/ landing/" in (root / "Dockerfile").read_text()
assert all(name in {"landing/index.html", "landing/style.css", "landing/main.js"}
           or (name.startswith("landing/assets/") and Path(name).suffix in {".png", ".svg", ".woff2", ".txt"})
           for name in landing_files), "Landing manifest contains a nonpublic file"
print(f"Landing audit: {len(landing_files)} public static files, explicit Docker allowlist; documentation excluded")

print(f"Release audit: {len(candidates)} Git candidate files, no forbidden paths or recognized secret signatures; no reference-hardware files/URLs, verified {bundle.name} and {style.name}; {bundle.stat().st_size} JS bytes and {style.stat().st_size} critical CSS bytes")
