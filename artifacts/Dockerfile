FROM python:3.15.3-slim@sha256:3d798c82cc312c95993cb79b1b22b02c838fc5fa6f43beb5cffe75d067cadc4e

COPY server.py /app/server.py
COPY static/ /app/static/
ENV ARTIFACTS_DIR=/data STATE_DIR=/state PYTHONDONTWRITEBYTECODE=1
# compose runs it as the host user, so comments.json stays readable to Claude
USER 65534
EXPOSE 8090
CMD ["python3", "/app/server.py"]
