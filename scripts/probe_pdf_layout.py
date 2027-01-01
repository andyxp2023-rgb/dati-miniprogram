#!/usr/bin/env python3
"""
Inspect all 6 official printed PDFs to detect:
  - exact spread page ranges for Sample & Exam (via PDF outlines)
  - every CoreCompetency header banner (coordinates + text for Competencies & SOLO tier)
  - every EXPLORING INNOVATION context block
  - question numbering alignment (22 for L1-L2, 27 for L3-L6 per paper)
"""
from pathlib import Path
import json
import re
import pypdf
import pypdfium2 as pdfium

PROJECT_ROOT = Path(__file__).resolve().parents[2]
PDF_DIR = PROJECT_ROOT / "output" / "pdf" / "测评活动试题手册_印刷版"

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


def inspect_level(level: int):
    fp = pdf_path(level)
    reader = pypdf.PdfReader(str(fp))
    doc = pdfium.PdfDocument(str(fp))

    outline_pages = []
    for item in reader.outline:
        if not isinstance(item, list):
            outline_pages.append((item.title, reader.get_destination_page_number(item)))

    sample_start = outline_pages[2][1]
    exam_start = outline_pages[3][1]
    answer_page = len(reader.pages) - 1

    w, h = doc.get_page_size(sample_start)
    half_w = w / 2.0

    print(f"\n=== LEVEL {level} ({len(reader.pages)} spreads, size={w:.1f}x{h:.1f}) ===")
    print("  Outlines:", outline_pages)

    def scan_range(label: str, p_start: int, p_end: int):
        found_solo = []
        found_ei = []
        for pno in range(p_start, p_end):
            page = doc[pno]
            tp = page.get_textpage()
            for side, (x0, x1) in enumerate([(0, half_w), (half_w, w)]):
                # Skip rules left half-page on first spread of sample & exam
                if pno == p_start and side == 0:
                    continue
                txt = tp.get_text_bounded(x0 + 25, 40, x1 - 25, h - 65)
                lines = [ln.strip() for ln in txt.splitlines() if ln.strip()]
                has_ei = any("EXPLORING" in ln.upper() or "探究创新" in ln for ln in lines[:12])
                # Find competency / SOLO header lines
                header_hits = []
                for ln in lines:
                    matched_solo = None
                    for pat, code in SOLO_PATTERNS:
                        if re.search(pat, ln):
                            matched_solo = code
                            break
                    if matched_solo:
                        skills = [code for name, code in SKILL_NAMES if name in ln]
                        header_hits.append((skills, matched_solo, ln))
                if has_ei:
                    found_ei.append((pno, side))
                for hh in header_hits:
                    found_solo.append((pno, side, hh[0], hh[1], hh[2]))
        print(f"  [{label}] spreads {p_start}..{p_end-1}: SOLO headers={len(found_solo)}, InquiryHeaders={found_ei}")
        expected = 22 if level <= 2 else 27
        if len(found_solo) != expected:
            print(f"    WARNING: expected {expected}, got {len(found_solo)}")
            for item in found_solo:
                print(f"      p{item[0]} side{item[1]} skills={item[2]} solo={item[3]} | {item[4]}")
        else:
            missing_skill = [x for x in found_solo if not x[2]]
            if missing_skill:
                print(f"    WARNING: {len(missing_skill)} headers missing skill text:", missing_skill[:5])

    scan_range("sample", sample_start, exam_start)
    scan_range("exam", exam_start, answer_page)


if __name__ == "__main__":
    for lvl in range(1, 7):
        inspect_level(lvl)
