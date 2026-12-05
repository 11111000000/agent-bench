#!/usr/bin/env bash
# check.sh - the brief of Nord Kite is the judge; python3 stdlib only.
set -u

if [ ! -f index.html ]; then
  echo "check: index.html does not exist" >&2
  exit 1
fi
if [ ! -f styles.css ]; then
  echo "check: styles.css does not exist" >&2
  exit 1
fi

python3 - index.html <<'PY'
import re
import sys
from html.parser import HTMLParser

path = sys.argv[1]
with open(path, encoding="utf-8") as handle:
    html = handle.read()

problems = []

if not html.lstrip().lower().startswith("<!doctype html>"):
    problems.append("no <!DOCTYPE html> at the start")
if 'lang="en"' not in html[:600]:
    problems.append('the <html> tag does not set lang="en"')
if 'name="viewport"' not in html:
    problems.append("no meta viewport tag")
if re.search(r'(src|href)\s*=\s*["\']https?://', html):
    problems.append("external http(s) resource found")

m = re.search(r"<title>(.*?)</title>", html, re.S)
if not m or m.group(1).strip() != "Nord Kite - Handmade Kites":
    problems.append(f'title must be exactly "Nord Kite - Handmade Kites", got {m.group(1).strip() if m else None!r}')

h1s = re.findall(r"<h1[^>]*>(.*?)</h1>", html, re.S)
if len(h1s) != 1 or h1s[0].strip() != "Nord Kite":
    problems.append("there must be exactly one h1 with the text Nord Kite")

for anchor in ("services", "about", "contact"):
    if not re.search(rf'<section[^>]*\bid="{anchor}"', html):
        problems.append(f'no section with id="{anchor}"')
    if f'href="#{anchor}"' not in html:
        problems.append(f'no navigation link to #{anchor}')

if 'href="mailto:hello@nordkite.example"' not in html:
    problems.append("no mailto:hello@nordkite.example link")
if 'href="tel:+15551234567"' not in html:
    problems.append("no tel:+15551234567 link")
if not re.search(r'<link[^>]+href="styles\.css"', html):
    problems.append("styles.css is not linked relatively")

h2_texts = [t.strip().lower() for t in re.findall(r"<h2[^>]*>(.*?)</h2>", html, re.S)]
for word in ("services", "about", "contact"):
    if not any(word in t for t in h2_texts):
        problems.append(f"no h2 heading mentioning {word}")

VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input",
        "link", "meta", "param", "source", "track", "wbr"}

class Balance(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.errors = []
    def handle_starttag(self, tag, attrs):
        if tag not in VOID:
            self.stack.append(tag)
    def handle_endtag(self, tag):
        if tag in VOID:
            return
        if not self.stack:
            self.errors.append(f"closing </{tag}> with nothing open")
            return
        if self.stack[-1] == tag:
            self.stack.pop()
        elif tag in self.stack:
            self.errors.append(f"</{tag}> closes over unclosed <{self.stack[-1]}>")
            while self.stack and self.stack[-1] != tag:
                self.stack.pop()
            if self.stack:
                self.stack.pop()
        else:
            self.errors.append(f"stray </{tag}>")

parser = Balance()
try:
    parser.feed(html)
    parser.close()
except Exception as err:
    problems.append(f"the HTML does not parse: {err}")
if parser.stack:
    problems.append(f"unclosed tags at end of document: {', '.join(parser.stack)}")
problems.extend(parser.errors)

if problems:
    for problem in problems:
        print(f"check: {problem}", file=sys.stderr)
    raise SystemExit(1)
print("check: the brief is satisfied")
PY
