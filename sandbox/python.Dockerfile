# Python + NumPy image for testing converted programs (close to Pyodide 314: Python 3.14, NumPy 2).
# Runs with the same restrictions as the gfortran sandbox: no network, read-only, non-root.
FROM python:3.14-slim

RUN pip install --no-cache-dir "numpy>=2.2,<3" \
 && useradd --uid 1000 --create-home --shell /usr/sbin/nologin runner

USER 1000:1000
WORKDIR /work
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 TMPDIR=/work
ENTRYPOINT ["python", "-I", "-"]
