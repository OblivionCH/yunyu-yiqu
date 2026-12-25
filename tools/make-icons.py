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


def full_icon(size, round_mask=False):
    S = size * 4
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if round_mask:
        d.ellipse((0, 0, S, S), fill=RED)
    else:
        d.rounded_rectangle((0, 0, S, S), radius=int(S * 0.22), fill=RED)
    pad = int(S * 0.14)
    d.rounded_rectangle((pad, pad, S - pad, S - pad), radius=int(S * 0.10),
                        outline=(255, 248, 239, 150), width=max(2, S // 90))
    f = font(int(S * 0.52))
    box = d.textbbox((0, 0), '弈', font=f)
    tw, th = box[2] - box[0], box[3] - box[1]
    d.text(((S - tw) / 2 - box[0], (S - th) / 2 - box[1] - S * 0.02), '弈', font=f, fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)


def foreground(size):
    S = size * 4
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pad = int(S * 0.20)
    d.rounded_rectangle((pad, pad, S - pad, S - pad), radius=int(S * 0.08),
                        outline=(255, 248, 239, 190), width=max(2, S // 90))
    f = font(int(S * 0.40))
    box = d.textbbox((0, 0), '弈', font=f)
    tw, th = box[2] - box[0], box[3] - box[1]
    d.text(((S - tw) / 2 - box[0], (S - th) / 2 - box[1] - S * 0.015), '弈', font=f, fill=WHITE)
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

bg = os.path.join(RES, 'drawable', 'ic_launcher_background.xml')
with open(bg, 'w', encoding='utf-8') as f:
    f.write('<?xml version="1.0" encoding="utf-8"?>\n<shape xmlns:android="http://schemas.android.com/apk/res/android">\n'
            '    <solid android:color="#b84434"/>\n</shape>\n')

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
