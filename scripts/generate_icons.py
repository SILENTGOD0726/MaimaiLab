#!/usr/bin/env python3
"""Generate original MaimaiLab placeholder icons without external assets."""
import math
import struct
import zlib
from pathlib import Path

SIZE = 512
OUT = Path(__file__).resolve().parents[1] / "src-tauri" / "icons"
OUT.mkdir(parents=True, exist_ok=True)


def png_chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def write_png(path: Path, size: int) -> None:
    pixels = bytearray()
    radius_bg = size * 0.22
    cx = cy = size / 2
    ring_r = size * 0.31
    half_w = size * 0.035
    for y in range(size):
        pixels.append(0)  # filter type 0
        for x in range(size):
            dx, dy = x + 0.5 - cx, y + 0.5 - cy
            # Rounded square background.
            qx = abs(dx) - (size / 2 - radius_bg)
            qy = abs(dy) - (size / 2 - radius_bg)
            outside = math.hypot(max(qx, 0), max(qy, 0)) + min(max(qx, qy), 0) - radius_bg
            bg_alpha = 0 if outside > 1 else 255
            r, g, b, a = 12, 17, 27, bg_alpha

            dist = math.hypot(dx, dy)
            angle = (math.degrees(math.atan2(dy, dx)) + 360) % 360
            # Eight short ring arcs with gaps, evoking an eight-button circle.
            sector = angle % 45
            in_arc = 7 <= sector <= 38
            if abs(dist - ring_r) <= half_w and in_arc and bg_alpha:
                r, g, b, a = 91, 220, 230, 255
            # Center mark.
            if abs(dx) < size * 0.055 and abs(dy) < size * 0.16 and bg_alpha:
                r, g, b, a = 240, 245, 250, 235
            if abs(dy) < size * 0.055 and abs(dx) < size * 0.16 and bg_alpha:
                r, g, b, a = 240, 245, 250, 235
            pixels.extend((r, g, b, a))

    raw = bytes(pixels)
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", ihdr) + png_chunk(b"IDAT", zlib.compress(raw, 9)) + png_chunk(b"IEND", b"")
    path.write_bytes(png)


png_path = OUT / "icon.png"
write_png(png_path, SIZE)
# Windows ICO can embed a PNG for 256x256 (supported by modern Windows/Tauri).
resized = OUT / "icon-256.png"
write_png(resized, 256)
png_data = resized.read_bytes()
ico = struct.pack("<HHH", 0, 1, 1)
ico += struct.pack("<BBBBHHII", 0, 0, 0, 0, 1, 32, len(png_data), 22)
ico += png_data
(OUT / "icon.ico").write_bytes(ico)
resized.unlink()
print(f"generated {png_path} and icon.ico")
