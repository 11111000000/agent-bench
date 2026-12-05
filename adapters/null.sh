#!/usr/bin/env bash
# null.sh — the adapter that does nothing, on purpose.
#
# The self-check runs it on every task: an adapter that never touches the
# workspace must come out "failed", never "passed".  A runner that invents
# a pass for a harness that did not run is not a measurement.
exit 0
