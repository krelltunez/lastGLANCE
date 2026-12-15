#!/usr/bin/env python3
"""Frame the Japanese store screenshots (store-assets/ja/).

Input: the content renders from scripts/store-screenshots-ja.mjs, in
store-assets/ja/content/. Output: the same five galleries as the English set,
same order and canvases, under store-assets/ja/{apple,play}/.

Needs the GLANCE screenshot kit (v2.3) set up as its README says, at
/home/claude/{scripts,donors,fonts}, plus the two Japanese faces in
/home/claude/fonts, from google/fonts on GitHub:

    ofl/notoserifjp/NotoSerifJP[wght].ttf   -> NotoSerifJP.ttf
    ofl/notosansjp/NotoSansJP[wght].ttf     -> NotoSansJP-Bold.ttf, a static
                                               wght=700 instance (fontTools'
                                               varLib.instancer), because PIL
                                               opens a variable font at its
                                               default weight

Run:  python3 scripts/frame-store-screenshots-ja.py [all|iphone|pixel|ipad|atablet|mac]

Nothing in the kit is forked. Every framer reads its fonts, its brand colour
and its donor path as module globals at call time (kit README, addendum 1),
so this script sets them:

  - Headline lines: Noto Serif JP SemiBold. Japanese has no italic, and a
    slanted kana or kanji reads as a mistake, so the second line is set
    upright and told apart by the brand colour alone.
  - Eyebrow (the translator's "Header"): Noto Sans JP Bold.
  - A line-final 、 or 。 is measured half width. The mark sits in the left
    half of a full-width box, so a line measured whole centres visibly left
    of the axis; Japanese typesetting sets it half width at a line end.
  - The iPad donor's clock reads "10:15 AM". A Japanese iPad shows 24-hour
    time, so the "AM" is cut off the way the kit cuts the date (show_date=
    False): x 107-165 of the bar, past the "5" (ink ends at 104) and before
    the "A" (ink starts at 110), takes the bar's own blank pixels from just
    right of the "M". Real pixels only; nothing is drawn.
"""
import os, sys, types
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, "/home/claude/scripts")

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "store-assets", "ja"))
CONTENT = os.path.join(ROOT, "content")
GREEN = (61, 220, 132)  # lastGLANCE #3DDC84

JA_SERIF = "/home/claude/fonts/NotoSerifJP.ttf"
JA_SANS_BOLD = "/home/claude/fonts/NotoSansJP-Bold.ttf"
TRAILING = "、。，．"

# Chrome tones sampled from the renders (store-assets/README.md, "Chrome tones").
PAGE = (2, 6, 23)          # a normal screen
BACKDROP = (0, 2, 9)       # top of a screen with a modal open: the dimmed page
MODAL_FOOT = (41, 53, 72)  # bottom of the same: the modal's footer


class _JaDraw(ImageDraw.ImageDraw):
    def textlength(self, text, *a, **kw):
        w = super().textlength(text, *a, **kw)
        if len(text) > 1 and text[-1] in TRAILING:
            w -= super().textlength(text[-1], *a, **kw) / 2
        return w


_draw_shim = types.SimpleNamespace(Draw=lambda im, mode=None: _JaDraw(im, mode))


def framer(name):
    m = __import__(name)
    m.FONT_SERIF = JA_SERIF
    m.FONT_SERIF_IT = JA_SERIF
    m.FONT_SANS_BOLD = JA_SANS_BOLD
    m.ORANGE = GREEN
    m.ImageDraw = _draw_shim
    return m


def ipad_donor_without_am():
    src = "/home/claude/donors/donor_ipad.png"
    out = "/home/claude/donors/donor_ipad_24h.png"
    im = Image.open(src).convert("RGB")
    blank = im.crop((153, 0, 165, 54))  # past the "M", before the crop's edge
    for x in range(107, 165, blank.width):
        im.paste(blank.crop((0, 0, min(blank.width, 165 - x), 54)), (x, 0))
    im.save(out)
    return out


def out(*parts):
    p = os.path.join(ROOT, *parts)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    return p


def c(name):
    return os.path.join(CONTENT, name)


# ── Captions (the translator's text; header, line 1, line 2) ────────────────
PHONE = [
    ("01-dash", "01-dash", "最後にしたのはいつ？", "忘れがちなことを、", "ひとつのダッシュボードに。", False),
    ("02-history", "02-history", "すべての記録", "やった日も、", "残したメモも、全部。", True),
    ("03-people", "03-people", "人のことも", "電話しようと思っていた人に、", "1年たってしまう前に。", False),
    ("04-cadence", "04-cadence", "自分のペースで", "「ときどき」の間隔は、", "人それぞれ。", True),
    ("05-overdue", "05-overdue", "せかさず、そっと", "遅れていることを知らせたら、", "あとは静かに。", False),
]
TABLET = [
    ("tablet-01-dash", "01-dash", "全体をひと目で", "どの部屋も、どの間隔も、", "ひとつの画面に。"),
    ("tablet-02-people", "02-people", "人のことも", "電話しようと思っていた人に、", "1年たってしまう前に。"),
]
MAC = [
    ("mac-01-dashboard", "01-dashboard", "全体をひと目で", "毎週も毎月も、", "ひとつの画面に。"),
    ("mac-02-people", "02-people", "人のことも", "電話したい人に、", "1年たってしまう前に。"),
    ("mac-01-dashboard", "03-menu-bar", "メニューバーから", "ウィンドウを", "開かずに、完了。"),
    ("mac-04-history", "04-history", "すべての記録", "やった日も、", "残したメモも。"),
    ("mac-05-ai-assistant", "05-ai-assistant", "AIアシスタントにも", "遅れていることを、", "許可した範囲で聞ける。"),
]


def iphone():
    F = framer("build_frame_iphone")
    for src, dst, eb, l1, l2, modal in PHONE:
        path = c(f"iphone-{src}.png")
        h = Image.open(path).height
        kw = dict(bar_bg=BACKDROP, safe_bg=MODAL_FOOT, chrome_bg=PAGE) if modal else dict(chrome_bg=PAGE)
        F.render(path, h, eb, l1, l2, out("apple", "iphone-dynamic-island-medium", f"{dst}.png"),
                 canvas="di_medium_large", **kw)


def pixel():
    F = framer("build_frame_pixel")
    for src, dst, eb, l1, l2, modal in PHONE:
        path = c(f"pixel-{src}.png")
        h = Image.open(path).height
        kw = dict(bar_bg=BACKDROP, gest_bg=MODAL_FOOT, chrome_bg=PAGE) if modal else dict(chrome_bg=PAGE)
        F.render(path, h, eb, l1, l2, out("play", "phone", f"{dst}.png"), **kw)


def ipad():
    F = framer("build_frame_ipad_v2")
    F.DONOR = ipad_donor_without_am()
    for src, dst, eb, l1, l2 in TABLET:
        F.render(c(f"{src}.png"), eb, l1, l2, PAGE, out("apple", "ipad-13", f"{dst}.png"),
                 body_w=1832, device_top=880, show_date=False)


def atablet():
    F = framer("build_frame_atablet_v2")
    for src, dst, eb, l1, l2 in TABLET:
        F.render(c(f"{src}.png"), eb, l1, l2, PAGE, PAGE, out("play", "tablet", f"{dst}.png"),
                 body_w=1832, device_top=880, show_date=False)


# The English frame's popup box, measured by diffing its frame 3 against
# frame 1: x 2050-2719, y 470-1458, a 2px border, a shadow falling down-left.
POPUP_BOX = (2050, 470, 670)  # left, top, width
POPUP_BORDER = (58, 62, 70)


def composite_popup(frame_path, popup_path):
    frame = Image.open(frame_path).convert("RGBA")
    pop = Image.open(popup_path).convert("RGB")
    x, y, w = POPUP_BOX
    h = round(pop.height * w / pop.width)
    pop = pop.resize((w, h), Image.LANCZOS)
    r = 22
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, w - 1, h - 1], radius=r, fill=255)
    ImageDraw.Draw(pop).rounded_rectangle([0, 0, w - 1, h - 1], radius=r, outline=POPUP_BORDER, width=2)
    shadow = Image.new("RGBA", frame.size, (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle([x - 10, y + 30, x + w + 10, y + h + 50], radius=r + 10, fill=(0, 0, 0, 170))
    frame = Image.alpha_composite(frame, shadow.filter(ImageFilter.GaussianBlur(34)))
    frame.paste(pop, (x, y), mask)
    frame.convert("RGB").save(frame_path)
    print("composited", frame_path)


def mac():
    F = framer("build_frame_mac")
    for src, dst, eb, white, green in MAC:
        dest = out("apple", "mac", f"{dst}.png")
        F.render(c(f"{src}.png"), eb, white, green, dest)
        if dst == "03-menu-bar":
            composite_popup(dest, c("mac-03-tray-popup.png"))


if __name__ == "__main__":
    which = sys.argv[1] if len(sys.argv) > 1 else "all"
    for name, fn in [("iphone", iphone), ("pixel", pixel), ("ipad", ipad), ("atablet", atablet), ("mac", mac)]:
        if which in ("all", name):
            fn()
