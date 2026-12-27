FROM python:3.11-slim

WORKDIR /app
COPY pyproject.toml .
COPY agent ./agent
RUN pip install --no-cache-dir -e .

CMD ["uvicorn", "agent.server:app", "--host", "0.0.0.0", "--port", "8002"]
