FROM python:3.12-slim
RUN pip install --no-cache-dir "google-cloud-storage>=2.18" "boto3>=1.35"
COPY sync.py /app/sync.py
ENTRYPOINT ["python", "-I", "/app/sync.py"]
