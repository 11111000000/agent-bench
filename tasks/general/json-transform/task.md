# Transform a JSON file

**Kind:** transform-data · **Track:** general

## Prompt

```text
The task workspace is %workspace%. Read the file `data.json` in it, which holds a list of sale records with the fields `product`, `quantity` and `price`. Write the file `out.json` in the same directory with exactly two keys: `total`, the sum of quantity times price over every record, and `best`, the name of the product with the highest single-record revenue. Write no other keys in the file.
```

## Done means

- `out.json` exists, parses as JSON, and equals `{"total": 145, "best": "lamp"}`.
