"""Cut the letter's handwriting fonts down to the characters it uses.
Sources (SIL Open Font License, github.com/google/fonts) go in brand/letter/src:
gochi.ttf (Gochi Hand), gulzar.ttf (Gulzar), atma.ttf (Atma).
Run again after editing src/popup/letters.json."""
import json, pathlib
from fontTools.ttLib import TTFont
from fontTools import subset
R = pathlib.Path(__file__).resolve().parent.parent
L = json.loads((R/'src/popup/letters.json').read_text('utf-8'))
def turkish(f):
    """Gochi Hand has no ğ ş Ş İ: put its own accents on its own letters."""
    from fontTools.ttLib.tables._g_l_y_f import Glyph, GlyphComponent
    g, c = f['glyf'], f.getBestCmap()
    for ch, base, mark, x, y in (('ğ', 'g', '˘', 115, -160), ('ş', 's', '¸', -30, -170), ('Ş', 'S', '¸', 70, -10), ('İ', 'I', '˙', -190, 130)):
        n = Glyph(); n.numberOfContours = -1; n.components = []
        for name, dx, dy in ((c[ord(base)], 0, 0), (c[ord(mark)], x, y)):
            k = GlyphComponent(); k.glyphName, k.x, k.y, k.flags = name, dx, dy, 0x4 | 0x2; n.components.append(k)
        made = 'made%04X' % ord(ch); f.setGlyphOrder(f.getGlyphOrder() + [made]); g.glyphs[made] = n
        g.glyphOrder = f.getGlyphOrder(); f['hmtx'][made] = f['hmtx'][c[ord(base)]]; n.recalcBounds(g)
        for t in f['cmap'].tables:
            if t.isUnicode(): t.cmap[ord(ch)] = made
def cut(src, out, langs, extra=''):
    text = extra + ''.join(''.join(L[l]['text']) + L[l]['title'] for l in langs)
    f = TTFont(R/'brand/letter/src'/src); cmap = f.getBestCmap()
    if src == 'gochi.ttf': turkish(f); cmap = f.getBestCmap()
    print(out, 'missing:', sorted({c for c in text if ord(c) not in cmap and not c.isspace()}))
    o = subset.Options(); o.layout_features = ['*']; o.flavor = 'woff2'; o.hinting = False
    s = subset.Subsetter(o); s.populate(text=text + ' '); s.subset(f)
    f.flavor = 'woff2'; f.save(R/'public/fonts'/out); print('  ', (R/'public/fonts'/out).stat().st_size)
cut('gochi.ttf', 'letter.woff2', ['en', 'id', 'tr', 'fr'], 'alivzxcAyah Sync')
cut('gulzar.ttf', 'letter-ur.woff2', ['ur'])
cut('atma.ttf', 'letter-bn.woff2', ['bn'])
