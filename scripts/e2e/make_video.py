"""Synthetic 'rider on a trainer' camera feed (I420 y4m) with known silhouette areas."""
import numpy as np, json
W, H, FPS, SECONDS = 480, 270, 10, 60
rng = np.random.default_rng(1)
yy, xx = np.mgrid[0:H, 0:W]

def rider_mask(t, raise_px):
    m = np.zeros((H, W), bool)
    # bike: wheel bar + handlebar
    m[150:262, 232:248] = True
    m[140:146, 190:290] = True
    # torso + head (raised by raise_px when sitting up)
    m[95 - raise_px:200, 200:280] = True
    m |= (xx - 240) ** 2 + (yy - (80 - raise_px)) ** 2 <= 18 ** 2
    # arms
    m[110:150, 185:200] = True
    m[110:150, 280:295] = True
    # legs, pedaling: lengths alternate at 1.5 Hz
    s = int(round(8 * np.sin(2 * np.pi * 1.5 * t)))
    m[190:247 + s, 195:208] = True
    m[190:247 - s, 272:285] = True
    return m

CELL = 9
code = [181, 50]
bits = [((b >> k) & 1) == 1 for b in code for k in range(7, -1, -1)]
def draw_marker(Y, U, V, cx, cy):
    side = 6 * CELL
    x0, y0 = cx - side // 2, cy - side // 2
    Y[y0 - CELL:y0 + side + CELL, x0 - CELL:x0 + side + CELL] = 235  # white margin
    Y[y0:y0 + side, x0:x0 + side] = 16
    for r in range(4):
        for c in range(4):
            if bits[r * 4 + c]:
                Y[y0 + (r + 1) * CELL:y0 + (r + 2) * CELL, x0 + (c + 1) * CELL:x0 + (c + 2) * CELL] = 235
    for P in (U, V):
        P[(y0 - CELL) // 2:(y0 + side + CELL) // 2, (x0 - CELL) // 2:(x0 + side + CELL) // 2] = 128
    return (x0 - CELL, y0 - CELL, x0 + side + CELL, y0 + side + CELL)

# Pick head raises giving about +3.5% and +8% vs the base area (marker margin counted, legs at mid-stroke)
def area(raise_px, t=0.0):
    m = rider_mask(t, raise_px)
    m[192 - CELL:264, 213 - CELL:267 + CELL] = True  # marker block region approximation below
    return m.sum()
base = None
plan = {}
MX, MY = 240, 228
def full_mask(t, raise_px):
    m = rider_mask(t, raise_px)
    side = 6 * CELL
    x0, y0 = MX - side // 2 - CELL, MY - side // 2 - CELL
    m[y0:y0 + side + 2 * CELL, x0:x0 + side + 2 * CELL] = True
    return m
base = full_mask(0, 0).sum()
for target in (0.035, 0.08):
    best = min(range(0, 40), key=lambda k: abs(full_mask(0, k).sum() / base - 1 - target))
    plan[target] = best
k_yellow, k_red = plan[0.035], plan[0.08]

def phase(t):
    if t < 20: return None
    if t < 45: return 0
    if t < 52: return k_yellow
    return k_red

out = open('rider.y4m', 'wb')
out.write(f'YUV4MPEG2 W{W} H{H} F{FPS}:1 Ip A1:1 C420jpeg\n'.encode())
bg_y = (140 + 20 * xx / W).astype(np.float32)
for i in range(FPS * SECONDS):
    t = i / FPS
    Y = bg_y + rng.normal(0, 1.5, (H, W))
    U = np.full((H // 2, W // 2), 128.0)
    V = np.full((H // 2, W // 2), 128.0)
    k = phase(t)
    if k is not None:
        m = rider_mask(t, k)
        Y[m] = 50 + rng.normal(0, 1.5, m.sum())
        mc = m[::2, ::2]
        U[mc] = 165
        V[mc] = 105
        bike = np.zeros((H, W), bool); bike[150:262, 232:248] = True; bike[140:146, 190:290] = True
        Y[bike] = 22
        U[bike[::2, ::2]] = 128; V[bike[::2, ::2]] = 128
        draw_marker(Y, U, V, MX, MY)
    out.write(b'FRAME\n')
    out.write(np.clip(Y, 0, 255).astype(np.uint8).tobytes())
    out.write(np.clip(U, 0, 255).astype(np.uint8).tobytes())
    out.write(np.clip(V, 0, 255).astype(np.uint8).tobytes())
out.close()
truth = {
    'base_px_480': int(base),
    'yellow_raise': k_yellow, 'yellow_delta': full_mask(0, k_yellow).sum() / base - 1,
    'red_raise': k_red, 'red_delta': full_mask(0, k_red).sum() / base - 1,
    'marker_side_px_480': 6 * CELL,
    'expected_m2': float(base * (0.10 / (6 * CELL)) ** 2),
}
json.dump(truth, open('truth.json', 'w'), indent=1)
print(truth)
