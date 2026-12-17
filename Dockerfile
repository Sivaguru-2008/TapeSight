FROM python:3.12-slim

WORKDIR /app

# Install backend Python dependencies
COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

# Copy backend source and pre-built frontend bundle
COPY backend ./backend
COPY frontend/dist ./frontend/dist
COPY .env.example ./.env.example

ENV PYTHONUNBUFFERED=1
ENV TAPESIGHT_SOURCE=auto
ENV DELTA_REGION=india
ENV TAPESIGHT_MODE=paper
ENV TAPESIGHT_FEES=india_gst

WORKDIR /app/backend
EXPOSE 8000

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
