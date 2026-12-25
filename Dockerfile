FROM python:3.13-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg tzdata && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ backend/
COPY shared/languages.json shared/languages.json
COPY dist/ dist/
COPY radio/assets/ radio/assets/
COPY scripts/serve-render.py scripts/serve-render.py
RUN useradd --create-home freq && mkdir .data && chown freq .data
USER freq
ENV HOSTED=1 PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
CMD ["uvicorn","backend.api:app","--host","0.0.0.0","--port","8000","--no-access-log","--no-proxy-headers","--limit-concurrency","25"]
