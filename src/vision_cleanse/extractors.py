"""Feature extractors for VisionCleanse MVP (rings 1 and 2).

Ring 1: cryptographic file hashes (exact byte duplicates).
Ring 2: perceptual hashes (pHash / dHash) for resize / re-encode /
format-change duplicates.

Only Pillow + numpy are required. pHash/dHash are implemented here
instead of depending on the ``imagehash`` package, so the MVP has
zero heavy dependencies.
"""

from __future__ import annotations

import hashlib
import warnings
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".webp", ".tiff", ".tif", ".gif"}
MAX_IMAGE_PIXELS = 64_000_000  # 64 MP cap prevents decompression-bomb OOM

_CHUNK_SIZE = 1024 * 1024


def file_hash(path: str | Path, algo: str = "md5") -> str:
    """Stream-hash a file. ``algo`` is ``md5`` (default) or ``sha256``."""
    h = hashlib.new(algo)
    with open(path, "rb") as f:
        while True:
            chunk = f.read(_CHUNK_SIZE)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _open_image_safe(path: str | Path) -> Image.Image:
    """Open an image while blocking decompression bombs."""
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        im = Image.open(path)
        w, h = im.size
        if w * h > MAX_IMAGE_PIXELS:
            im.close()
            raise ValueError(f"image exceeds pixel limit ({w}x{h} > {MAX_IMAGE_PIXELS} px)")
        return im


def image_size(path: str | Path) -> tuple[int, int]:
    """Return EXIF-oriented ``(width, height)`` without fully decoding."""
    with _open_image_safe(path) as im:
        exif = im.getexif()
        orientation = exif.get(274, 1) if exif else 1
        w, h = im.size
        return (h, w) if orientation in (5, 6, 7, 8) else (w, h)


def _to_rgb_no_black_alpha(im: Image.Image) -> Image.Image:
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        rgba = im.convert("RGBA")
        bg = Image.new("RGB", rgba.size, (255, 255, 255))
        bg.paste(rgba, mask=rgba.split()[-1])
        return bg
    return im.convert("RGB")


def _grayscale_pixels(path: str | Path, size: tuple[int, int]) -> np.ndarray:
    with _open_image_safe(path) as im:
        im = ImageOps.exif_transpose(im)
        rgb = _to_rgb_no_black_alpha(im)
        im_l = rgb.convert("L").resize(size, Image.Resampling.LANCZOS)
        return np.asarray(im_l, dtype=np.float64)


def _bits_to_int(bits: np.ndarray) -> int:
    value = 0
    for bit in bits.flatten():
        value = (value << 1) | int(bool(bit))
    return value


def dhash(path: str | Path, hash_size: int = 8) -> int:
    """Difference hash: 64-bit int for the default ``hash_size=8``.

    Compares each pixel with its right neighbour on a small grayscale
    image. Robust to resize, re-encode and format change; weak to
    crop and rotation (those belong to a later ring).
    """
    pixels = _grayscale_pixels(path, (hash_size + 1, hash_size))
    bits = pixels[:, 1:] > pixels[:, :-1]
    return _bits_to_int(bits)


def _dct_matrix(n: int) -> np.ndarray:
    """Orthogonal DCT-II matrix of size ``n`` (direct cos formula).

    Cached: the same matrix is reused for every image, which matters
    when hashing thousands of files (benchmarks, large datasets).
    The matrix is never mutated by callers.
    """
    return _dct_matrix_cached(n)


@lru_cache(maxsize=8)
def _dct_matrix_cached(n: int) -> np.ndarray:
    m = np.empty((n, n), dtype=np.float64)
    for k in range(n):
        for i in range(n):
            m[k, i] = np.cos((np.pi / n) * (i + 0.5) * k)
    m[0, :] *= np.sqrt(1.0 / n)
    m[1:, :] *= np.sqrt(2.0 / n)
    return m


def phash(path: str | Path, hash_size: int = 8, highfreq_factor: int = 4) -> int:
    """Perceptual hash (DCT-based): 64-bit int for ``hash_size=8``.

    Keeps the low-frequency DCT coefficients of a small grayscale
    image and thresholds them at their median. Robust to resize,
    re-encode, format change and light JPEG artefacts; weak to
    crop and rotation (later rings).
    """
    img_size = hash_size * highfreq_factor
    pixels = _grayscale_pixels(path, (img_size, img_size))
    dct = _dct_matrix(img_size)
    coeffs = dct @ pixels @ dct.T
    low = coeffs[:hash_size, :hash_size]
    median = np.median(low)
    return _bits_to_int(low > median)


def is_blank(path: str | Path) -> bool:
    """True when the image carries (almost) no structure.

    Grayscale-resized (32x32) standard deviation below 1.0 -- the
    same criterion the health check uses for "blank" images, but
    measured on the small image so it costs one cheap decode.
    Solid images have no structure for perceptual hashes to read:
    their dHash is always 0 and their pHash is float noise, so
    grouping them as near-duplicates is meaningless. Since 0.2.3,
    blank records are excluded from near-duplicate edges (byte
    identical blanks still group as exact).
    """
    pixels = _grayscale_pixels(path, (32, 32))
    return float(pixels.std()) < 1.0


def extract_features(
    path: str | Path,
    hash_algo: str = "md5",
    hash_size: int = 8,
    highfreq_factor: int = 4,
) -> dict:
    """Single-pass extraction of file hash, size, pHash, dHash, and blank flag.

    Opens and decodes the image once (EXIF-oriented, alpha composited on
    white) instead of decoding separately per hash/check.
    """
    p = Path(path)
    digest = file_hash(p, hash_algo)
    size = p.stat().st_size
    img_size = hash_size * highfreq_factor
    with _open_image_safe(p) as im:
        exif = im.getexif()
        orientation = exif.get(274, 1) if exif else 1
        raw_w, raw_h = im.size
        width, height = (raw_h, raw_w) if orientation in (5, 6, 7, 8) else (raw_w, raw_h)
        oriented = ImageOps.exif_transpose(im)
        gray = _to_rgb_no_black_alpha(oriented).convert("L")
        px_dct = np.asarray(gray.resize((img_size, img_size), Image.Resampling.LANCZOS), dtype=np.float64)
        px_dhash = np.asarray(gray.resize((hash_size + 1, hash_size), Image.Resampling.LANCZOS), dtype=np.float64)

    dct = _dct_matrix(img_size)
    coeffs = dct @ px_dct @ dct.T
    low = coeffs[:hash_size, :hash_size]
    ph = _bits_to_int(low > np.median(low))
    dh = _bits_to_int(px_dhash[:, 1:] > px_dhash[:, :-1])
    blank = float(px_dct.std()) < 1.0
    return {
        "md5": digest,
        "phash": ph,
        "dhash": dh,
        "width": width,
        "height": height,
        "size": size,
        "blank": blank,
    }
