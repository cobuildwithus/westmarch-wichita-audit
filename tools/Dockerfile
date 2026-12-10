FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS node
FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN node --version && pip install --no-cache-dir --only-binary=:all: numpy==2.2.5 scipy==1.15.2 astropy==7.0.1 PyYAML==6.0.2 \
    pyerfa==2.0.1.5 astropy-iers-data==0.2025.4.28.0.37.27 packaging==25.0 \
    && useradd --create-home --uid 10001 scientist
ENV TZ=UTC PYTHONHASHSEED=0 OPENBLAS_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 HOME=/tmp XDG_CACHE_HOME=/tmp XDG_CONFIG_HOME=/tmp
USER scientist
WORKDIR /tmp
