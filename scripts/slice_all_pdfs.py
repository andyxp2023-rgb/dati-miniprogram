#!/usr/bin/env python3
"""
Automated HD question slicer & sample-tag extractor for all 6 official MIF PDFs.

Outputs:
  - assets/questions/L{1..6}/{sample|exam_202611}/q{xx}.webp (+ q{21|26}_context.webp, _1, _2)
  - preview/tags_L{1..6}_sample.png  (stitched CoreCompetency bars for visual verification/extraction)
  - preview/sheet_L{1..6}_{sample|exam}.jpg  (contact sheets for visual QA of all 316 images)
  - data/l6_sample_tags.json (auto-extracted text tags for L6 sample)
"""
from pathlib import Path
import json
import math
import re
import numpy as np
from PIL import Image, ImageDraw
import pypdf
import pypdfium2 as pdfium

PROJECT_ROOT = Path(__file__).resolve().parents[2]
MINI_ROOT = Path(__file__).resolve().parents[1]
PDF_DIR = PROJECT_ROOT / "output" / "pdf" / "测评活动试题手册_印刷版"
ASSETS_DIR = MINI_ROOT / "assets" / "questions"
PREVIEW_DIR = MINI_ROOT / "preview"

SCALE = 2.2  # 1 PDF pt = 2.2 px -> ~1150px wide crisp question cards
MM = 72.0 / 25.4
BLEED_PT = 3.0 * MM  # 8.504 pt
HALF_PT = 210.0 * MM  # 595.276 pt

# Approximate sRGB for each level's CoreCompetency pill accent color (used to detect banner rows)
# Actually we don't even need exact RGB — a banner row ALWAYS has:
#   - Left pill x_pt in [62, 162]: low brightness or high saturation (non-white >= 60% of pixels)
#   - Right strip x_pt in [180, 520]: tinted background (non-pure-white >= 85% of pixels, low contrast)
# That works identically across ALL 6 color palettes!

SKILL_NAMES = [
    ("空间想象", "s"),
    ("逻辑推理", "l"),
    ("数感与计算", "n"),
    ("信息处理与统计", "i"),
    ("生活应用与常识", "a"),
    ("问题解决", "p"),
]

SOLO_PATTERNS = [
    (r"U\s*[（(]\s*单点结构\s*[）)]", "U"),
    (r"M\s*[（(]\s*多点结构\s*[）)]", "M"),
    (r"R\s*[（(]\s*关联结构\s*[）)]", "R"),
    (r"E\s*[（(]\s*抽象拓展结构\s*[）)]", "E"),
]


def pdf_path(level: int) -> Path:
    return PDF_DIR / f"数学好玩_LEVEL{level}_测评活动试题手册_含3mm出血.pdf"


def render_spread(page) -> Image.Image:
    return page.render(scale=SCALE).to_pil().convert("RGB")


def pt_to_px(v: float) -> int:
    return int(round(v * SCALE))


def half_crop(spread_img: Image.Image, side: int) -> Image.Image:
    """Extract the clean half-page (without 3mm bleed), size ~ 595.28*SCALE x 807.87*SCALE."""
    x0 = pt_to_px(BLEED_PT + side * HALF_PT)
    y0 = pt_to_px(BLEED_PT)
    x1 = pt_to_px(BLEED_PT + (side + 1) * HALF_PT)
    y1 = pt_to_px(BLEED_PT + 285.0 * MM)
    return spread_img.crop((x0, y0, x1, y1))


def find_runs(mask: np.ndarray, min_len: int = 1):
    runs = []
    in_run = False
    start = 0
    for i, val in enumerate(mask):
        if val and not in_run:
            in_run = True
            start = i
        elif not val and in_run:
            in_run = False
            if i - start >= min_len:
                runs.append((start, i))
    if in_run and len(mask) - start >= min_len:
        runs.append((start, len(mask)))
    return runs


# Exact rendered sRGB of each level's CoreCompetency left pill
ACCENT_RGB = {
    1: np.array([35, 177, 228], dtype=np.int16),
    2: np.array([37, 103, 179], dtype=np.int16),
    3: np.array([137, 183, 63], dtype=np.int16),
    4: np.array([225, 183, 63], dtype=np.int16),
    5: np.array([119, 70, 155], dtype=np.int16),
    6: np.array([223, 52, 118], dtype=np.int16),
}


def detect_competency_bars(half_img: Image.Image, level: int):
    """
    Detect all CoreCompetency horizontal header bars in a half-page image.
    Returns list of (bar_top_px, bar_bot_px, core_top_px, core_bot_px) sorted top-to-bottom.
    """
    arr = np.asarray(half_img, dtype=np.int16)
    h, w, _ = arr.shape
    accent = ACCENT_RGB[level]

    # Only scan inside the white card vertical body: y_pt in [76, 745]
    y_min = pt_to_px(76)
    y_max = min(h, pt_to_px(745))

    # Left colored pill: x_pt in [54, 172]
    lx0, lx1 = pt_to_px(54), pt_to_px(172)
    # Right tinted bar: x_pt in [185, 515]
    rx0, rx1 = pt_to_px(185), pt_to_px(515)

    left_patch = arr[y_min:y_max, lx0:lx1]
    right_patch = arr[y_min:y_max, rx0:rx1]

    # Exact color match to this level's CoreCompetency pill accent color (even across white text rows)
    dist = np.abs(left_patch - accent).sum(axis=2)
    left_match = (dist < 85).mean(axis=1)

    # Right strip has light uniform tint (non-pure-white across >= 75% of width, not dark)
    right_nonwhite = (right_patch.min(axis=2) < 248).mean(axis=1)
    right_bright = right_patch.mean(axis=2).mean(axis=1)

    row_match = (left_match >= 0.12) & (right_nonwhite >= 0.75) & (right_bright > 150)

    raw_runs = find_runs(row_match, min_len=pt_to_px(3))
    # Merge runs separated by <= 18 pt (in case bold text row briefly dips)
    merged = []
    for a, b in raw_runs:
        if merged and a - merged[-1][1] <= pt_to_px(18):
            merged[-1] = (merged[-1][0], b)
        else:
            merged.append((a, b))

    bars = []
    for a, b in merged:
        if (b - a) < pt_to_px(14):
            continue
        # Expand slightly to include top icon ear & bottom edge of pill
        top_px = max(pt_to_px(74), y_min + a - pt_to_px(16))
        bot_px = min(h, y_min + b + pt_to_px(7))
        bars.append((top_px, bot_px, y_min + a, y_min + b))
    return bars


def find_separator_above(half_img: Image.Image, bar_top_px: int) -> int:
    """
    Find the dotted horizontal separator line right above a CoreCompetency bar (if any),
    and return the safe bottom y_px for the region ABOVE this bar.
    """
    arr = np.asarray(half_img, dtype=np.int16)
    search_top = max(pt_to_px(90), bar_top_px - pt_to_px(58))
    search_bot = max(search_top + 1, bar_top_px - pt_to_px(2))
    x0, x1 = pt_to_px(45), pt_to_px(550)
    patch = arr[search_top:search_bot, x0:x1]
    # Dotted separator has periodic tinted circles spanning the full width (non-white >= 15% of width,
    # specifically present on both far left x in [45..95] and far right x in [495..550])
    nonwhite = patch.min(axis=2) < 245
    left_edge = nonwhite[:, : pt_to_px(50)].mean(axis=1) > 0.10
    right_edge = nonwhite[:, -pt_to_px(50) :].mean(axis=1) > 0.10
    sep_rows = np.where(left_edge & right_edge)[0]
    if len(sep_rows) > 0:
        return search_top + int(sep_rows[0]) - pt_to_px(4)
    return bar_top_px - pt_to_px(6)


def trim_card_crop(half_img: Image.Image, y0: int, y1: int, pad_x: int = 28, pad_y: int = 24) -> Image.Image:
    """Crop inside the white card [x_pt 38..556, y0..y1], trim excess white margins cleanly, add uniform padding."""
    x0 = pt_to_px(38)
    x1 = pt_to_px(556)
    y0 = max(pt_to_px(76), y0)
    y1 = min(pt_to_px(762), y1)
    if y1 <= y0 + 10:
        return Image.new("RGB", (600, 120), "white")

    sub = half_img.crop((x0, y0, x1, y1))
    arr = np.asarray(sub)
    # Content pixels: anything noticeably darker/colored than pure white card
    mask = arr.min(axis=2) < 244
    ys = np.where(mask.any(axis=1))[0]
    xs = np.where(mask.any(axis=0))[0]
    if len(ys) == 0 or len(xs) == 0:
        return sub

    top = max(0, int(ys[0]) - pad_y)
    bot = min(sub.height, int(ys[-1]) + 1 + pad_y)
    # Keep consistent horizontal framing for nice alignment, trimming only extreme outer margins
    left = max(0, min(int(xs[0]) - pad_x, pt_to_px(30)))
    right = min(sub.width, max(int(xs[-1]) + 1 + pad_x, sub.width - pt_to_px(30)))

    cropped = sub.crop((left, top, right, bot))
    # Ensure clean white border & cap width to 1080px for crisp lightweight WebP
    out = Image.new("RGB", (cropped.width + 16, cropped.height + 16), "white")
    out.paste(cropped, (8, 8))
    if out.width > 1080:
        new_h = int(round(out.height * (1080 / out.width)))
        out = out.resize((1080, new_h), Image.Resampling.LANCZOS)
    return out


def crop_tag_strip(half_img: Image.Image, bar_tuple) -> Image.Image:
    _, _, core_top, core_bot = bar_tuple
    x0 = pt_to_px(172)
    x1 = pt_to_px(538)
    y0 = max(0, core_top - 4)
    y1 = min(half_img.height, core_bot + 4)
    return half_img.crop((x0, y0, x1, y1))


def has_substantial_content(half_img: Image.Image, y0: int, y1: int) -> bool:
    if y1 - y0 < pt_to_px(100):
        return False
    x0, x1 = pt_to_px(55), pt_to_px(540)
    sub = np.asarray(half_img.crop((x0, y0, x1, y1)))
    ink_ratio = (sub.min(axis=2) < 235).mean()
    return ink_ratio > 0.015


def make_contact_sheet(labeled_imgs, out_path: Path, cols: int = 4, thumb_w: int = 360):
    if not labeled_imgs:
        return
    thumbs = []
    for label, im in labeled_imgs:
        scale = thumb_w / im.width
        th = max(40, min(420, int(round(im.height * scale))))
        thumbs.append((label, im.resize((thumb_w, th), Image.Resampling.LANCZOS)))
    rows = math.ceil(len(thumbs) / cols)
    row_heights = []
    for r in range(rows):
        chunk = thumbs[r * cols : (r + 1) * cols]
        row_heights.append(max(t[1].height for t in chunk) + 34)
    pad = 12
    W = cols * (thumb_w + pad) + pad
    H = sum(row_heights) + (rows + 1) * pad
    canvas = Image.new("RGB", (W, H), "#E5E7EB")
    draw = ImageDraw.Draw(canvas)
    y = pad
    for r in range(rows):
        chunk = thumbs[r * cols : (r + 1) * cols]
        for c, (label, im) in enumerate(chunk):
            x = pad + c * (thumb_w + pad)
            draw.rectangle([x - 1, y - 1, x + thumb_w, y + im.height + 24], fill="white", outline="#94A3B8")
            canvas.paste(im, (x, y + 22))
            draw.text((x + 6, y + 4), label, fill="#0F172A")
        y += row_heights[r] + pad
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path, quality=82)


def make_tag_sheet(tag_strips, out_path: Path):
    if not tag_strips:
        return
    w = max(im.width for _, im in tag_strips) + 70
    row_h = max(im.height for _, im in tag_strips) + 8
    canvas = Image.new("RGB", (w, row_h * len(tag_strips) + 10), "white")
    draw = ImageDraw.Draw(canvas)
    for idx, (label, im) in enumerate(tag_strips):
        y = 5 + idx * row_h
        draw.text((6, y + row_h // 3), label, fill="#0F172A")
        canvas.paste(im, (62, y + 2))
        draw.line([(0, y + row_h - 1), (w, y + row_h - 1)], fill="#E2E8F0")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)


def extract_l6_sample_tags(doc, p_start: int, p_end: int):
    """L6 sample PDF has live text for all 27 CoreCompetency headers."""
    w, h = doc.get_page_size(p_start)
    half_w = w / 2.0
    tags = []
    for pno in range(p_start, p_end):
        tp = doc[pno].get_textpage()
        for side, (x0, x1) in enumerate([(0, half_w), (half_w, w)]):
            if pno == p_start and side == 0:
                continue
            txt = tp.get_text_bounded(x0 + 25, 40, x1 - 25, h - 65)
            for ln in txt.splitlines():
                ln = ln.strip()
                matched_solo = None
                for pat, code in SOLO_PATTERNS:
                    if re.search(pat, ln):
                        matched_solo = code
                        break
                if matched_solo:
                    skills = [code for name, code in SKILL_NAMES if name in ln]
                    tags.append({"competencies": skills, "soloLevel": matched_solo, "raw": ln})
    return tags


def process_section(level: int, paper_type: str, doc, p_start: int, p_end: int):
    expected_q = 22 if level <= 2 else 27
    inquiry_no = 21 if level <= 2 else 26
    slug = "sample" if paper_type == "sample" else "exam_202611"
    out_dir = ASSETS_DIR / f"L{level}" / slug
    out_dir.mkdir(parents=True, exist_ok=True)

    q_images = []
    tag_strips = []
    context_candidates = []

    for pno in range(p_start, p_end):
        spread_img = render_spread(doc[pno])
        for side in (0, 1):
            # First left half-page of each section is the Rules & Score Threshold sheet
            if pno == p_start and side == 0:
                continue
            half_img = half_crop(spread_img, side)
            bars = detect_competency_bars(half_img, level)

            # Check if there is an Inquiry Context block on this half-page
            # Case A: No competency bars at all, near the end of section -> full-page Inquiry Context
            if len(bars) == 0:
                # Start below page header (y_pt ~ 115 on left, ~82 on right)
                top_y = pt_to_px(115 if side == 0 else 84)
                if has_substantial_content(half_img, top_y, pt_to_px(760)):
                    ctx_img = trim_card_crop(half_img, top_y, pt_to_px(760))
                    context_candidates.append((pno, side, ctx_img))
                continue

            # Case B: First bar is well down the page (y_pt > 280) -> Inquiry Context above first bar!
            first_bar_top = bars[0][0]
            if first_bar_top > pt_to_px(280):
                top_y = pt_to_px(115 if side == 0 else 84)
                sep_y = find_separator_above(half_img, first_bar_top)
                if has_substantial_content(half_img, top_y, sep_y):
                    ctx_img = trim_card_crop(half_img, top_y, sep_y)
                    context_candidates.append((pno, side, ctx_img))

            # Slice each question below its CoreCompetency bar
            for idx, bar in enumerate(bars):
                bar_top, bar_bot, core_top, core_bot = bar
                q_y0 = bar_bot + pt_to_px(4)
                if idx + 1 < len(bars):
                    q_y1 = find_separator_above(half_img, bars[idx + 1][0])
                else:
                    q_y1 = pt_to_px(762)
                q_img = trim_card_crop(half_img, q_y0, q_y1)
                q_images.append((pno, side, q_img))
                tag_strips.append((pno, side, crop_tag_strip(half_img, bar)))

    print(
        f"  L{level} {paper_type:6s}: detected {len(q_images):2d}/{expected_q} questions, "
        f"{len(context_candidates)} context block(s)"
    )

    if len(q_images) != expected_q:
        print(f"    ⚠️ COUNT MISMATCH for L{level} {paper_type}! Pages {p_start}..{p_end-1}")
    if len(context_candidates) != 1:
        print(f"    ⚠️ CONTEXT COUNT != 1 for L{level} {paper_type}: {[(c[0], c[1]) for c in context_candidates]}")

    # Save WebP files
    sheet_items = []
    # Save context image — vertically stitch if inquiry context spans 2 pages (e.g., L4/L5/L6 sample)
    if context_candidates:
        ctx_imgs = [c[2] for c in context_candidates]
        if len(ctx_imgs) == 1:
            ctx_img = ctx_imgs[0]
        else:
            max_w = max(im.width for im in ctx_imgs)
            gap = 20
            total_h = sum(im.height for im in ctx_imgs) + gap * (len(ctx_imgs) - 1)
            ctx_img = Image.new("RGB", (max_w, total_h), "white")
            draw = ImageDraw.Draw(ctx_img)
            yy = 0
            for idx_c, im in enumerate(ctx_imgs):
                ctx_img.paste(im, ((max_w - im.width) // 2, yy))
                yy += im.height
                if idx_c < len(ctx_imgs) - 1:
                    draw.line([(40, yy + gap // 2), (max_w - 40, yy + gap // 2)], fill="#CBD5E1", width=2)
                    yy += gap
        ctx_name = f"q{inquiry_no:02d}_context.webp"
        ctx_img.save(out_dir / ctx_name, format="WEBP", quality=86, method=4)
        sheet_items.append((f"CTX({inquiry_no})", ctx_img))

    labeled_tags = []
    for i, (pno, side, im) in enumerate(q_images):
        is_inq = i >= (expected_q - 2)
        if is_inq:
            sub = i - (expected_q - 2) + 1
            fname = f"q{inquiry_no:02d}_{sub}.webp"
            lbl = f"Q{inquiry_no}({sub})"
        else:
            fname = f"q{i+1:02d}.webp"
            lbl = f"Q{i+1:02d}"
        im.save(out_dir / fname, format="WEBP", quality=86, method=4)
        sheet_items.append((lbl, im))
        labeled_tags.append((lbl, tag_strips[i][2]))

    make_contact_sheet(sheet_items, PREVIEW_DIR / f"sheet_L{level}_{paper_type}.jpg")
    if paper_type == "sample":
        make_tag_sheet(labeled_tags, PREVIEW_DIR / f"tags_L{level}_sample.png")

    return {
        "level": level,
        "paperType": paper_type,
        "detectedQuestions": len(q_images),
        "expectedQuestions": expected_q,
        "detectedContexts": len(context_candidates),
    }


def main():
    import sys
    only_levels = [int(x) for x in sys.argv[1:]] if len(sys.argv) > 1 else list(range(1, 7))
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    report = []

    for level in only_levels:
        fp = pdf_path(level)
        reader = pypdf.PdfReader(str(fp))
        doc = pdfium.PdfDocument(str(fp))
        outlines = [
            reader.get_destination_page_number(item)
            for item in reader.outline
            if not isinstance(item, list)
        ]
        sample_start = outlines[2]
        exam_start = outlines[3]
        answer_page = len(reader.pages) - 1

        print(f"Processing LEVEL {level} (sample p{sample_start}..{exam_start-1}, exam p{exam_start}..{answer_page-1})...")
        report.append(process_section(level, "sample", doc, sample_start, exam_start))
        report.append(process_section(level, "exam", doc, exam_start, answer_page))

        if level == 6:
            l6_tags = extract_l6_sample_tags(doc, sample_start, exam_start)
            (MINI_ROOT / "data" / "l6_sample_tags.json").write_text(
                json.dumps(l6_tags, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            print(f"  L6 sample live text tags saved: {len(l6_tags)}")

    # Compute total WebP footprint
    webp_files = list(ASSETS_DIR.rglob("*.webp"))
    total_mb = sum(f.stat().st_size for f in webp_files) / (1024 * 1024)
    print(f"\nDone! Total WebP files: {len(webp_files)}, Total size: {total_mb:.2f} MB")
    (PREVIEW_DIR / "slice_report.json").write_text(
        json.dumps({"totalFiles": len(webp_files), "totalMB": round(total_mb, 2), "sections": report}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
