FROM python:3.13-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg tzdata && rm -rf /var/lib/apt/lists/*
RUN python -c 'from zoneinfo import ZoneInfo; ZoneInfo("UTC"); ZoneInfo("Asia/Kolkata"); ZoneInfo("Europe/London")'
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ backend/
COPY shared/languages.json shared/languages.json
COPY shared/timezones.json shared/timezones.json
COPY dist/ dist/
COPY landing/ landing/
COPY radio/assets/ radio/assets/
COPY scripts/serve-render.py scripts/serve-render.py
RUN useradd --create-home freq && mkdir .data && chown freq .data
USER freq
ENV HOSTED=1 PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
CMD ["python","scripts/serve-render.py"]
