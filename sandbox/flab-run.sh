#!/bin/sh
# Reads Fortran source on stdin, compiles it, and runs it.
#   flab-run free|fixed
# stdout: program output only.
# stderr: compiler messages, then the marker line, then program stderr.
# The marker tells the server that compilation succeeded; the program
# cannot print it before then.
set -u

case "${1:-}" in
  free)  src=/work/main.f90 ;;
  fixed) src=/work/main.f ;;
  *) echo "flab-run: form must be 'free' or 'fixed'" >&2; exit 2 ;;
esac

# The server enforces the size limit; this is a second guard.
head -c 65536 > "$src"

gfortran -O2 -o /work/a.out "$src" || exit 1

echo "__FLAB_RUN__" >&2
exec /work/a.out </dev/null
