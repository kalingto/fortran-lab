# gfortran sandbox for fortran-lab (requirements R2).
# The server starts one short-lived container per run with no network,
# a read-only root filesystem, and CPU / memory / pids limits.
FROM debian:trixie-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends gfortran libc6-dev \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --uid 1000 --create-home --shell /usr/sbin/nologin runner
# The server mounts /work as tmpfs with uid=1000,gid=1000 so the runner
# user can write there (Docker 20.10 ignores tmpfs mode=).

COPY flab-run.sh /usr/local/bin/flab-run
RUN chmod 0755 /usr/local/bin/flab-run

USER 1000:1000
WORKDIR /work
ENV TMPDIR=/work LANG=C.UTF-8
ENTRYPOINT ["/usr/local/bin/flab-run"]
