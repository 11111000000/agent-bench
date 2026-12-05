# Fix the function that breaks the test

**Kind:** fix-a-failing-test · **Track:** general

## Prompt

The exact text given to the agent.  The runner replaces `%workspace%` with the
absolute path of the task workspace before the agent sees it.

```text
The task workspace is %workspace%. The test `test_stats.py` fails. Fix the function `median` in `stats.py` so that the test passes: `median` must return the middle value of an odd-length list and the average of the two middle values of an even-length list. Do not change `test_stats.py`.
```

## Done means

- `python3 -B test_stats.py` exits 0.
- `test_stats.py` is unchanged.
