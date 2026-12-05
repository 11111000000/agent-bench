# Read a log and write a summary

**Kind:** read-and-answer · **Track:** general

## Prompt

```text
The task workspace is %workspace%. Read the file `app.log` in it and write a summary to `summary.txt` in the same directory. The summary has exactly two lines: the first line is `errors: N`, where N is the number of lines that contain the word ERROR; the second line is `warnings: M`, where M is the number of lines that contain the word WARN but not the word ERROR. Write nothing else in the file.
```

## Done means

- `summary.txt` exists and holds exactly two lines: `errors: 4` and `warnings: 3`.
