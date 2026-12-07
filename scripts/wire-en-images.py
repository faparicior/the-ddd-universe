#!/usr/bin/env python3
"""Wire English card renders (<name>.en.webp) into the site's MDX.

Adds `srcEn` / `frontEn` / `reverseEn` next to every card reference whose
English counterpart exists in public/ (produced by the-ddd-game-2026's
tools/sync-website-images.py --cards --lang en). References without an
`.en.<ext>` file (headers, site-only artwork, .jpg) are left untouched, so the
LocalizedImg/CardGallery ES fallback keeps working.

The extension is taken from each reference, so `.png` and `.webp` both work:
the site migrated its card art to WebP (600x660) and the components resolve the
English variant as `<name>.en.<same ext>`, so the script must not invent one.

Handles the three shapes used in the docs:
  - CardGallery items:   { src: '/img/cards/.../x.webp', href: ..., alt: ... }
  - LocalizedImg attrs:   src="/img/cards/.../x.webp"      (own line, indented)
  - CardSpread props:     front="/img/cards/.../x.webp"    (own line, indented)
                          reverse="/img/cards/.../x.webp"

Run from the site repo root:  python3 scripts/wire-en-images.py [--dry-run]
"""

import argparse
import re
import sys
from pathlib import Path

SITE = Path(__file__).resolve().parent.parent
PUBLIC = SITE / "public"

# { src: '/img/cards/.../x.<ext>', ... }
ITEM_RE = re.compile(r"(\{ src: ')(/img/cards/[A-Za-z0-9_./-]+?)\.(png|webp)(')")
# own-line attribute: src="..." / front="..." / reverse="..."
ATTR_RE = re.compile(
    r'^(\s*)(src|front|reverse)="(/img/cards/[A-Za-z0-9_./-]+?)\.(png|webp)"$'
)
# attribute that would already wire the English variant
EN_ATTR = {"src": "srcEn", "front": "frontEn", "reverse": "reverseEn"}


def en_exists(base: str, ext: str) -> bool:
    return (PUBLIC / (base.lstrip("/") + f".en.{ext}")).is_file()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    wired = skipped = 0
    for mdx in sorted((SITE / "src" / "content" / "docs").rglob("*.mdx")):
        text = mdx.read_text(encoding="utf-8")
        lines = text.splitlines(keepends=True)
        out, changed = [], False
        for idx, line in enumerate(lines):
            m = ITEM_RE.search(line)
            if m and "srcEn" not in line:
                base, ext = m.group(2), m.group(3)
                if not en_exists(base, ext):
                    skipped += 1
                    out.append(line)
                    continue
                en = f"{base}.en.{ext}"
                out.append(line.replace(
                    m.group(0),
                    f"{m.group(1)}{base}.{ext}', srcEn: '{en}{m.group(4)}",
                ))
                wired += 1
                changed = True
                continue
            m = ATTR_RE.match(line.rstrip("\n"))
            if m:
                indent, prop, base, ext = m.group(1), m.group(2), m.group(3), m.group(4)
                en_attr = EN_ATTR[prop]
                nxt = lines[idx + 1] if idx + 1 < len(lines) else ""
                if f'{en_attr}="' in nxt:
                    out.append(line)
                    continue
                if not en_exists(base, ext):
                    skipped += 1
                    out.append(line)
                    continue
                out.append(line)
                out.append(f'{indent}{en_attr}="{base}.en.{ext}"\n')
                wired += 1
                changed = True
                continue
            out.append(line)
        if changed and not args.dry_run:
            mdx.write_text("".join(out), encoding="utf-8")

    print(f"srcEn wired: {wired} references ({skipped} without an English file)")
    return 0


if __name__ == "__main__":
    sys.exit(main())