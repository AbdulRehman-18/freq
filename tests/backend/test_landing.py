"""Offline marketing route checks; app authorization and storage stay separate."""
from pathlib import Path
from uuid import uuid4

from fastapi.testclient import TestClient

# Existing synthetic harness sets a disposable DATA_DIR and clears hosted/provider
# credentials before importing the API; static tests do not write any recordings.
from test_radio import api


def test_landing_redirect_and_exact_public_assets():
    client = TestClient(api.app)
    redirect = client.get("/landing", follow_redirects=False)
    assert redirect.status_code == 307
    assert redirect.headers["location"] == "/landing/"
    assert client.head("/landing", follow_redirects=False).status_code == 307
    public = api.PROJECT_ROOT / "landing"
    response = client.get("/landing")
    assert response.status_code == 200
    assert response.url.path == "/landing/"
    assert response.content == (public / "index.html").read_bytes()
    assert b"Your family," in response.content
    assert b'on the same frequency.' in response.content
    assert b'href="https://freq-gjhq.onrender.com/"' in response.content
    assert b'href="style.css"' in response.content
    assert b'src="main.js"' in response.content
    assert b'src="assets/radio-phone.png"' in response.content
    assert "script-src 'self'" in response.headers["content-security-policy"]
    for name in api.LANDING_PUBLIC_FILES:
        result = client.get("/landing/" + name)
        assert result.status_code == 200, name
        assert result.content == (public / name).read_bytes(), name
        head = client.head("/landing/" + name)
        assert head.status_code == 200 and head.content == b"", name
    assert client.head("/landing/").status_code == 200


def test_landing_cannot_expose_docs_private_paths_or_mutate():
    client = TestClient(api.app)
    for path in (
        "/landing/README.md", "/landing/design-qa.md",
        "/landing/assets/", "/landing/assets/private.txt",
        "/landing/.env.supabase.local",
        "/landing/%2e%2e/.env.supabase.local",
        "/landing/assets/%2e%2e/README.md",
        "/landing/assets/%2e%2e/%2e%2e/backend/api.py",
    ):
        assert client.get(path).status_code == 404, path
    assert client.post("/landing/").status_code == 403
    assert client.post("/landing/", headers={"x-freq": "1"}).status_code == 405
    assert client.get("/landing/", headers={"origin": "https://foreign.example"}).status_code == 403
    # Existing signed-out protections and root app are unchanged.
    assert client.get("/state").status_code == 401
    assert client.get("/private-voices").status_code == 401
    assert client.get("/audio/" + uuid4().hex).status_code == 401
    root = client.get("/")
    assert root.status_code == 200
    assert root.content == (api.PROJECT_ROOT / "dist" / "index.html").read_bytes()
    assert client.get("/config").json()["mode"] == "demo"
    assert client.get("/healthz").status_code == 200
