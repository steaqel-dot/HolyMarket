# Lot cover backgrounds

Cinematic backgrounds for lot cards (`.lot-cover`) that have no seller image.
One folder per category slug, 4 variants each (`1.webp` … `4.webp`, 704×484).
A lot always gets the same variant (picked from its id), so covers never shuffle.

All images are original, rendered by `generate.py` (Python + numpy + OpenCV):
gradients, soft glows, light rays, particles, fog, grain. No third-party art.
Re-generate: `python3 generate.py <out-dir>`. To add a category, add it to `P`
in `generate.py` and to `LOT_BG` in `src/ui/LotCard.tsx`.
