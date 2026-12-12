# Builds assests/icons/src/pack.json (+ src PNGs, 128px emoji PNGs) from the free packs listed in assests/icons/CREDITS.md.
# The icon -> pack picture mapping lives in dev/icon-map.py ("KEEP" = no pack picture, the code-drawn sprite is used; "OFF" = switched off, no icon is shown).
# usage: python3 dev/build-pack-icons.py <folder with the unzipped packs: 7soul/ and caz/>
import sys, os, json, base64
sys.path.insert(0, os.path.dirname(__file__))
from importlib import import_module
MAP = import_module('icon-map').MAP
from PIL import Image
PACKS = sys.argv[1] if len(sys.argv) > 1 else '/tmp/packs'
REPO = os.path.join(os.path.dirname(__file__), '..')
def load(spec):
    if spec.startswith('caz:'):
        return Image.open(os.path.join(PACKS, 'caz', spec[4:] + '.png')).convert('RGBA')
    f, _, rc = spec.partition(':')
    im = Image.open(os.path.join(PACKS, '7soul', f + '.png')).convert('RGBA')
    if rc:
        import colorsys
        px = im.load()
        for y in range(im.height):
            for x in range(im.width):
                r, g, b, a = px[x, y]
                if not a: continue
                h, l, s_ = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
                if rc == 'orange': h = (h + 0.08) % 1
                if rc == 'dark': h, l, s_ = 0.78, l * 0.55, s_ * 0.5
                r, g, b = colorsys.hls_to_rgb(h, l, s_); px[x, y] = (int(r * 255), int(g * 255), int(b * 255), a)
    return im
SRC = os.path.join(REPO, 'assests', 'icons', 'src'); os.makedirs(SRC, exist_ok=True)
EMO = os.path.join(REPO, 'assests', 'icons')
raw = {}; sources = {}
for name, spec, label in MAP:
    if spec in ('KEEP', 'OFF'): continue
    im = load(spec)
    w, h = im.size; assert w == h, (name, im.size)
    im.save(os.path.join(SRC, name + '.png'))
    raw[name] = base64.b64encode(im.tobytes()).decode()
    sources[name] = spec
    big = im.resize((w * 4, h * 4), Image.NEAREST)
    if big.size != (128, 128): big = big.resize((128, 128), Image.LANCZOS)
    big.save(os.path.join(EMO, f'bl_{name}.png'))
json.dump(raw, open(os.path.join(SRC, 'pack.json'), 'w'))
json.dump(sources, open(os.path.join(SRC, 'sources.json'), 'w'), indent=1)
print(len(raw), 'pack icons')
