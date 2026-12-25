#!/usr/bin/env python3
"""生成云屿弈趣 Android 图标与启动图（印章「弈」风格），可重复运行"""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
RES = os.path.join(ROOT, 'android', 'app', 'src', 'main', 'res')
RED = (184, 68, 52, 255)
PAPER = (243, 237, 225, 255)
WHITE = (255, 248, 239, 255)
# 注意：simsunb.ttf 是 SimSun-ExtB（仅扩展 B 区），不含「弈」等常用字，曾导致图标/启动图渲染成方框；
# 这里按顺序选用确实含常用汉字的字体（微软雅黑粗体 → 黑体 → 等线粗体）
FONT_CANDIDATES = [
    'C:/Windows/Fonts/msyhbd.ttc',
    'C:/Windows/Fonts/simhei.ttf',
    'C:/Windows/Fonts/Dengb.ttf',
    'C:/Windows/Fonts/msyh.ttc',
]
FONT = next((f for f in FONT_CANDIDATES if os.path.exists(f)), FONT_CANDIDATES[0])

DENSITIES = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}


def font(size):
    return ImageFont.truetype(FONT, size)


def gradient_rounded(size, radius_ratio, top, bottom, l=None, t=None, r=None, b=None):
    """在整幅画布上生成垂直渐变，并用圆角矩形裁剪；用于印章底色"""
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    grad = Image.new('RGBA', (size, size))
    gd = ImageDraw.Draw(grad)
    for y in range(size):
        k = y / max(1, size - 1)
        c = tuple(int(top[i] + (bottom[i] - top[i]) * k) for i in range(3)) + (255,)
        gd.line([(0, y), (size, y)], fill=c)
    mask = Image.new('L', (size, size), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle((l or 0, t or 0, r or size, b or size), radius=int(size * radius_ratio), fill=255)
    img.paste(grad, (0, 0), mask)
    return img


def full_icon(size, round_mask=False):
    S = size * 4
    img = gradient_rounded(S, 0.22, (204, 83, 64), (140, 44, 32))
    d = ImageDraw.Draw(img)
    if round_mask:
        mask = Image.new('L', (S, S), 0)
        ImageDraw.Draw(mask).ellipse((0, 0, S, S), fill=255)
        base = img
        img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
        img.paste(base, (0, 0), mask)
        d = ImageDraw.Draw(img)
        d.ellipse((0, 0, S, S), outline=(255, 248, 239, 130), width=max(2, S // 110))
    else:
        d.rounded_rectangle((0, 0, S, S), radius=int(S * 0.22), fill=None,
                            outline=(255, 248, 239, 150), width=max(2, S // 90))
    pad = int(S * 0.14)
    d.rounded_rectangle((pad, pad, S - pad, S - pad), radius=int(S * 0.10),
                        outline=(255, 248, 239, 150), width=max(2, S // 90))
    f = font(int(S * 0.52))
    box = d.textbbox((0, 0), '弈', font=f)
    tw, th = box[2] - box[0], box[3] - box[1]
    d.text(((S - tw) / 2 - box[0], (S - th) / 2 - box[1] - S * 0.02), '弈', font=f, fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)


def foreground(size):
    """自适应图标前景：烘焙实底（纸色渐变 + 细环），中央为红色印章「弈」。
    安全区约为画布的 61% 直径圆，印章对角线必须落在其内，故边长取 0.52。"""
    from PIL import ImageFilter
    S = size * 4
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # 纸色渐变铺满整个画布（自适应图标的可见区域全部有底色，不再透明）
    for y in range(S):
        k = y / max(1, S - 1)
        c = (int(246 + (227 - 246) * k), int(239 + (213 - 239) * k), int(222 + (188 - 222) * k), 255)
        d.line([(0, y), (S, y)], fill=c)
    # 青绿氛围环，呼应站点配色
    d.ellipse((S * 0.06, S * 0.06, S * 0.94, S * 0.94),
              outline=(46, 107, 86, 60), width=max(2, S // 100))
    # 印章投影
    side = int(S * 0.52)
    shadow = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle((int(side * 0.05), int(side * 0.09), side - int(side * 0.03), side - int(side * 0.01)),
                         radius=int(side * 0.22), fill=(96, 62, 34, 100))
    shadow = shadow.filter(ImageFilter.GaussianBlur(side * 0.045))
    pos = ((S - side) // 2, (S - side) // 2)
    img.alpha_composite(shadow, pos)
    seal = full_icon(side)
    img.alpha_composite(seal, pos)
    return img.resize((size, size), Image.LANCZOS)


def splash(w, h):
    img = Image.new('RGBA', (w, h), PAPER)
    d = ImageDraw.Draw(img)
    side = int(min(w, h) * 0.22)
    icon = full_icon(side)
    x, y = (w - side) // 2, (h - side) // 2 - int(h * 0.04)
    img.alpha_composite(icon, (x, y))
    f = font(max(18, int(min(w, h) * 0.055)))
    text = '云屿弈趣'
    box = d.textbbox((0, 0), text, font=f)
    d.text(((w - (box[2] - box[0])) // 2, y + side + int(h * 0.03)), text, font=f, fill=(38, 54, 48, 255))
    return img.convert('RGB')


for name, size in DENSITIES.items():
    folder = os.path.join(RES, 'mipmap-' + name)
    for fn in ('ic_launcher.png', 'ic_launcher_round.png'):
        full_icon(size, fn == 'ic_launcher_round.png').save(os.path.join(folder, fn))
    foreground(size).save(os.path.join(folder, 'ic_launcher_foreground.png'))

bg = os.path.join(RES, 'values', 'ic_launcher_background.xml')
os.makedirs(os.path.dirname(bg), exist_ok=True)
with open(bg, 'w', encoding='utf-8') as f:
    f.write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
            '    <color name="ic_launcher_background">#F3EDE1</color>\n</resources>\n')

for entry in os.listdir(RES):
    if not entry.startswith('drawable'):
        continue
    folder = os.path.join(RES, entry)
    sp = os.path.join(folder, 'splash.png')
    if os.path.isfile(sp):
        with Image.open(sp) as im:
            w, h = im.size
        splash(w, h).save(sp)

print('图标与启动图已生成')
