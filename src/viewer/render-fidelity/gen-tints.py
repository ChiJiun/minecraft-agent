#!/usr/bin/env python3
"""產生 1.21.4 原版生態域染色表 tints-1.21.4.json（草/樹葉/水）。

prismarine-viewer 1.33 用 minecraft-data 1.16.2 的 tints，1.18+ 新生態域
（櫻花林、紅樹林沼澤、蒼白花園、草甸、各種山峰）全部退回預設綠，水色也不對。
原版 1.21.4 算法：GrassColor/FoliageColor 用 colormap 依 (溫度, 降雨) 取色，
再套生態域覆寫（惡地、櫻花、蒼白花園、紅樹林）與修飾（沼澤、黑森林）。

用法: python3 gen-tints.py <prismarine-viewer textures/1.21.4/colormap 目錄> > tints-1.21.4.json
"""
import json, sys
from PIL import Image

cm = sys.argv[1] if len(sys.argv) > 1 else 'node_modules/prismarine-viewer/public/textures/1.21.4/colormap'
grass_px = Image.open(cm + '/grass.png').convert('RGB').load()
foliage_px = Image.open(cm + '/foliage.png').convert('RGB').load()

# 原版 1.21.4 data/minecraft/worldgen/biome/*.json 的 temperature / downfall 與 effects 覆寫
# (name, temperature, downfall, overrides)
B = [
    ('plains', 0.8, 0.4, {}), ('sunflower_plains', 0.8, 0.4, {}),
    ('snowy_plains', 0.0, 0.5, {}), ('ice_spikes', 0.0, 0.5, {}),
    ('desert', 2.0, 0.0, {}),
    ('swamp', 0.8, 0.9, {'grass_mod': 'swamp', 'foliage': 0x6A7039, 'water': 0x617B64}),
    ('mangrove_swamp', 0.8, 0.9, {'grass_mod': 'swamp', 'foliage': 0x8DB127, 'water': 0x3A7A6A}),
    ('forest', 0.7, 0.8, {}), ('flower_forest', 0.7, 0.8, {}),
    ('birch_forest', 0.6, 0.6, {}), ('old_growth_birch_forest', 0.6, 0.6, {}),
    ('dark_forest', 0.7, 0.8, {'grass_mod': 'dark_forest'}),
    ('pale_garden', 0.7, 0.8, {'grass': 0x778272, 'foliage': 0x878D76, 'water': 0x76889D}),
    ('old_growth_pine_taiga', 0.3, 0.8, {}), ('old_growth_spruce_taiga', 0.25, 0.8, {}),
    ('taiga', 0.25, 0.8, {}), ('snowy_taiga', -0.5, 0.4, {'water': 0x3D57D6}),
    ('savanna', 2.0, 0.0, {}), ('savanna_plateau', 2.0, 0.0, {}), ('windswept_savanna', 2.0, 0.0, {}),
    ('windswept_hills', 0.2, 0.3, {}), ('windswept_gravelly_hills', 0.2, 0.3, {}), ('windswept_forest', 0.2, 0.3, {}),
    ('jungle', 0.95, 0.9, {}), ('sparse_jungle', 0.95, 0.8, {}), ('bamboo_jungle', 0.95, 0.9, {}),
    ('badlands', 2.0, 0.0, {'grass': 0x90814D, 'foliage': 0x9E814D}),
    ('eroded_badlands', 2.0, 0.0, {'grass': 0x90814D, 'foliage': 0x9E814D}),
    ('wooded_badlands', 2.0, 0.0, {'grass': 0x90814D, 'foliage': 0x9E814D}),
    ('meadow', 0.5, 0.8, {'water': 0x0E4ECF}),
    ('cherry_grove', 0.5, 0.8, {'grass': 0xB6DB61, 'foliage': 0xB6DB61, 'water': 0x5DB7EF}),
    ('grove', -0.2, 0.8, {}), ('snowy_slopes', -0.3, 0.9, {}),
    ('frozen_peaks', -0.7, 0.9, {}), ('jagged_peaks', -0.7, 0.9, {}), ('stony_peaks', 1.0, 0.3, {}),
    ('river', 0.5, 0.5, {}), ('frozen_river', 0.0, 0.5, {'water': 0x3938C9}),
    ('beach', 0.8, 0.4, {}), ('snowy_beach', 0.05, 0.3, {'water': 0x3D57D6}), ('stony_shore', 0.2, 0.3, {}),
    ('warm_ocean', 0.5, 0.5, {'water': 0x43D5EE}),
    ('lukewarm_ocean', 0.5, 0.5, {'water': 0x45ADF2}), ('deep_lukewarm_ocean', 0.5, 0.5, {'water': 0x45ADF2}),
    ('ocean', 0.5, 0.5, {}), ('deep_ocean', 0.5, 0.5, {}),
    ('cold_ocean', 0.5, 0.5, {'water': 0x3D57D6}), ('deep_cold_ocean', 0.5, 0.5, {'water': 0x3D57D6}),
    ('frozen_ocean', 0.0, 0.5, {'water': 0x3938C9}), ('deep_frozen_ocean', 0.5, 0.5, {'water': 0x3938C9}),
    ('mushroom_fields', 0.9, 1.0, {}),
    ('dripstone_caves', 0.8, 0.4, {}), ('lush_caves', 0.5, 0.5, {}), ('deep_dark', 0.8, 0.4, {}),
    ('nether_wastes', 2.0, 0.0, {}), ('soul_sand_valley', 2.0, 0.0, {}), ('crimson_forest', 2.0, 0.0, {}),
    ('warped_forest', 2.0, 0.0, {}), ('basalt_deltas', 2.0, 0.0, {}),
    ('the_end', 0.5, 0.5, {}), ('end_highlands', 0.5, 0.5, {}), ('end_midlands', 0.5, 0.5, {}),
    ('small_end_islands', 0.5, 0.5, {}), ('end_barrens', 0.5, 0.5, {}), ('the_void', 0.5, 0.5, {}),
]

def clamp(v): return max(0.0, min(1.0, v))

def colormap(px, t, d):
    # 原版 GrassColor.get / FoliageColor.get
    t = clamp(t); d = clamp(d) * t
    i = int((1.0 - t) * 255.0); j = int((1.0 - d) * 255.0)
    r, g, b = px[i, j]
    return (r << 16) | (g << 8) | b

out = {'grass': {}, 'foliage': {}, 'water': {}}
for name, t, d, o in B:
    g = o.get('grass', colormap(grass_px, t, d))
    if o.get('grass_mod') == 'swamp':
        g = 0x6A7039  # 原版用噪聲在 0x4C763C / 0x6A7039 間切換，取主色
    elif o.get('grass_mod') == 'dark_forest':
        g = ((g & 0xFEFEFE) + 0x28340A) >> 1
    out['grass'][name] = g
    out['foliage'][name] = o.get('foliage', colormap(foliage_px, t, d))
    out['water'][name] = o.get('water', 0x3F76E4)
out['default'] = {'grass': colormap(grass_px, 0.5, 1.0), 'foliage': 0x48B518, 'water': 0x3F76E4}
# 原版 BlockColors 固定色
out['constant'] = {'spruce_leaves': 0x619961, 'birch_leaves': 0x80A755, 'mangrove_leaves': 0x92C648,
                   'lily_pad': 0x208030, 'attached_melon_stem': 0xE0C71C, 'attached_pumpkin_stem': 0xE0C71C}
json.dump(out, sys.stdout, indent=1, sort_keys=True)
print()
