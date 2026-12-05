#!/usr/bin/env bash
# check.sh - the summary of app.log is errors: 4, warnings: 3.
set -u

if [ ! -f summary.txt ]; then
  echo "check: summary.txt does not exist" >&2
  exit 1
fi

expected="$(printf 'errors: 4\nwarnings: 3\n')"
actual="$(cat summary.txt; printf x)"
actual="${actual%x}"
if [ "$actual" != "$expected" ]; then
  echo "check: summary.txt does not hold the expected two lines" >&2
  exit 1
fi

exit 0
