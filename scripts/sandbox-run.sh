#!/bin/sh
# Run a Fortran file in the gfortran sandbox with the same limits the server uses.
#   scripts/sandbox-run.sh presets/oscillator.f90
# Use a .f file for fixed-form (F77) source.
set -eu
file="${1:?usage: scripts/sandbox-run.sh <file.f90|file.f>}"
case "$file" in
  *.f|*.for) form=fixed ;;
  *) form=free ;;
esac
exec docker run --rm -i --pull never \
  --network none --read-only \
  --tmpfs /work:rw,exec,size=16m,uid=1000,gid=1000 \
  --memory 128m --memory-swap 128m --cpus 1 --pids-limit 64 \
  --cap-drop ALL --security-opt no-new-privileges \
  fortran-lab-sandbox:latest "$form" < "$file"
