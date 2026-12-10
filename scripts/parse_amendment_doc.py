#!/usr/bin/env python3
"""
parse_amendment_doc.py — Parser chuyên biệt cho Văn bản Sửa đổi, Bổ sung Luật
=============================================================================
Đọc file Word (.docx) hoặc PDF (.pdf) của các luật/nghị định sửa đổi, bổ sung
(ví dụ: Luật 76/2025/QH15 sửa đổi Luật Doanh nghiệp 59/2020/QH14), bóc tách
thành các lệnh vá (Patch Commands) chuẩn hóa: MODIFIED, ADDED, ABOLISHED.

Sử dụng:
  python3 scripts/parse_amendment_doc.py path/to/76_2025_QH15.docx \\
    --id ldn-amend-2025 \\
    --target-id ldn-2020 \\
    --target-title "Luật Doanh nghiệp" \\
    --title "Luật Sửa đổi, bổ sung một số điều của Luật Doanh nghiệp 2025" \\
    --code "76/2025/QH15" \\
    --effective 2025-07-01 \\
    --preview 10
"""

import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path
from typing import Optional

try:
    from parse_law_doc import (
        ARTICLE_PATTERN,
        SIGNATURE_PATTERN,
        _split_by_clause,
        calculate_clause_sort_order,
        extract_text_from_docx,
        extract_text_from_pdfs,
    )
except ImportError:
    from scripts.parse_law_doc import (
        ARTICLE_PATTERN,
        SIGNATURE_PATTERN,
        _split_by_clause,
        calculate_clause_sort_order,
        extract_text_from_docx,
        extract_text_from_pdfs,
    )

# ─── Patterns nhận diện cấu trúc văn bản sửa đổi ──────────────────────────────

# Đánh số cấp 1 trong Điều sửa đổi: "1. Sửa đổi, bổ sung...", "2. Bổ sung..."
TOP_ITEM_PATTERN = re.compile(r'^(\d+)\.\s+(.+)$', re.UNICODE)

# Đánh chữ cấp 2 trong Điều sửa đổi: "a) Sửa đổi...", "b) Bổ sung..."
SUB_ITEM_PATTERN = re.compile(r'^([a-zđ])\)\s+(.+)$', re.UNICODE | re.IGNORECASE)

# Bắt đầu đoạn trích dẫn nội dung mới: “..." hoặc "..."
OPEN_QUOTE_CHARS = ('"', '“')
CLOSE_QUOTE_CHARS = ('"', '”')

# Nhận diện ngữ cảnh Điều đang được sửa trong câu dẫn cha:
# VD: "Sửa đổi, bổ sung một số khoản của Điều 4 như sau:"
PARENT_ARTICLE_PATTERN = re.compile(
    r'(?:của|tại)\s+Điều\s+(\d+[a-zđ]?)',
    re.UNICODE | re.IGNORECASE,
)

# Nhận diện lệnh SỬA ĐỔI, BỔ SUNG
MODIFY_CLAUSE_PATTERN = re.compile(
    r'Sửa\s+đổi,\s*bổ\s+sung\s+(?:(điểm\s+[a-zđ](?:\s*(?:,|và)\s*điểm\s+[a-zđ])*)\s+)?'
    r'(khoản\s+\d+[a-zđ]?(?:\s*(?:,|và)\s*khoản\s+\d+[a-zđ]?)*)?'
    r'(?:\s*(?:của\s+)?Điều\s+(\d+[a-zđ]?))?',
    re.UNICODE | re.IGNORECASE,
)

MODIFY_ARTICLE_PATTERN = re.compile(
    r'Sửa\s+đổi,\s*bổ\s+sung\s+(?:tên\s+)?Điều\s+(\d+[a-zđ]?)\s+như\s+sau',
    re.UNICODE | re.IGNORECASE,
)

# Nhận diện lệnh BỔ SUNG MỚI
ADD_CLAUSE_PATTERN = re.compile(
    r'Bổ\s+sung\s+khoản\s+(\d+[a-zđ]?)\s+vào\s+sau\s+khoản\s+(\d+[a-zđ]?)'
    r'(?:\s*(?:của\s+)?Điều\s+(\d+[a-zđ]?))?',
    re.UNICODE | re.IGNORECASE,
)

ADD_POINT_PATTERN = re.compile(
    r'Bổ\s+sung\s+điểm\s+([a-zđ])\s+vào\s+sau\s+điểm\s+([a-zđ])\s+khoản\s+(\d+[a-zđ]?)'
    r'(?:\s*(?:của\s+)?Điều\s+(\d+[a-zđ]?))?',
    re.UNICODE | re.IGNORECASE,
)

ADD_ARTICLE_PATTERN = re.compile(
    r'Bổ\s+sung\s+Điều\s+(\d+[a-zđ]?)\s+vào\s+sau\s+Điều\s+(\d+[a-zđ]?)',
    re.UNICODE | re.IGNORECASE,
)

# Nhận diện lệnh BÃI BỎ
ABOLISH_PATTERN = re.compile(
    r'Bãi\s+bỏ\s+(.+?)\.?\s*$',
    re.UNICODE | re.IGNORECASE,
)

# Bãi bỏ một phần nội dung (đoạn / cụm từ / từ) — không phải bãi bỏ toàn bộ Điều/Khoản/Điểm
PARTIAL_ABOLISH_TARGET_PATTERN = re.compile(
    r'^(?:đoạn|cụm\s+từ|từ|chữ)\b',
    re.UNICODE | re.IGNORECASE,
)

# Nhận diện Điều hiệu lực / Điều khoản chuyển tiếp (không phải patch nội dung điều luật gốc)
NON_PATCH_ARTICLE_TITLE = re.compile(
    r'^(?:Hiệu\s+lực\s+thi\s+hành|Điều\s+khoản\s+(?:thi\s+hành|chuyển\s+tiếp)|Trách\s+nhiệm\s+thi\s+hành)',
    re.UNICODE | re.IGNORECASE,
)


def _extract_article_int(article_str: str) -> int:
    m = re.match(r'^(\d+)', str(article_str).strip())
    return int(m.group(1)) if m else 0


_STRUCTURAL_LINE_START = re.compile(
    r'^(?:Điều\s+\d+|CHƯƠNG\s+|MỤC\s+|TIỂU\s+MỤC\s+|PHẦN\s+|\d+[a-zđ]?\.\s+|[a-zđ]\)\s+|[-–•]\s+)',
    re.UNICODE | re.IGNORECASE,
)


def _unwrap_soft_line_breaks(lines: list[str]) -> str:
    """Nối các dòng bị ngắt ngang do lề trang PDF thành đoạn văn liền mạch, giữ ngắt dòng cấu trúc."""
    out: list[str] = []
    for raw in lines:
        line = raw.strip()
        if not line:
            continue
        if not out:
            out.append(line)
            continue
        prev = out[-1]
        if (
            _STRUCTURAL_LINE_START.match(line)
            or prev.endswith(":")
            or (prev.endswith((".", ";", "!", "?")) and line[0].isupper())
        ):
            out.append(line)
        else:
            out[-1] = f"{prev} {line}"
    return "\n".join(out)


def _strip_outer_quotes(lines: list[str]) -> str:
    """Loại bỏ dấu ngoặc kép bao ngoài và dấu chấm phẩy/chấm kết thúc của trích dẫn luật."""
    if not lines:
        return ""
    text = _unwrap_soft_line_breaks(lines).strip()
    if text and text[0] in OPEN_QUOTE_CHARS:
        text = text[1:]
    # Xóa dấu ; hoặc . ở cuối sau dấu ngoặc đóng (VD: ..."; hoặc ...".)
    text = re.sub(r'["”]\s*[;.]?\s*$', '', text)
    return text.strip()


def _is_quote_start(line: str) -> bool:
    stripped = line.lstrip()
    return bool(stripped and stripped[0] in OPEN_QUOTE_CHARS)


def _is_quote_end(line: str) -> bool:
    stripped = line.rstrip()
    return bool(re.search(r'["”]\s*[;.]?\s*$', stripped))


def _split_quoted_clauses(quoted_text: str, expected_clauses: list[str]) -> dict[str, str]:
    """
    Khi một lệnh sửa nhiều khoản cùng lúc (VD: "Sửa đổi, bổ sung khoản 4 và khoản 5 Điều 16 như sau:"),
    tách phần text trong ngoặc kép thành từng khoản riêng biệt.
    """
    if len(expected_clauses) <= 1:
        key = expected_clauses[0] if expected_clauses else ""
        return {key: quoted_text}

    result: dict[str, list[str]] = {}
    current_key: Optional[str] = None
    expected_set = {c.lower() for c in expected_clauses}

    for line in quoted_text.split("\n"):
        stripped = line.strip()
        if not stripped:
            continue
        m = re.match(r'^(\d+[a-zđ]?)\.\s+', stripped, re.IGNORECASE | re.UNICODE)
        if m and m.group(1).lower() in expected_set:
            current_key = m.group(1).lower()
            result[current_key] = [stripped]
        elif current_key is not None:
            result[current_key].append(stripped)

    if not result:
        return {expected_clauses[0]: quoted_text}

    return {k: "\n".join(v) for k, v in result.items()}


TRAILING_LAW_HINT_PATTERN = re.compile(
    r'\s+của\s+((?:Bộ\s+luật|Luật)\s+.+?)$',
    re.UNICODE | re.IGNORECASE,
)


def _extract_target_law_hint(text: str) -> str:
    """Trích xuất tên luật đích ở cuối câu (VD: 'của Luật Thương mại số 36/2005/QH11')."""
    cleaned = text.strip().rstrip(".;")
    m = TRAILING_LAW_HINT_PATTERN.search(cleaned)
    return m.group(1).strip() if m else ""


def _parse_abolish_targets(raw_target: str, default_article: Optional[int]) -> list[dict]:
    """
    Bóc tách các mục bị bãi bỏ trong câu 'Bãi bỏ ...'.
    Hỗ trợ cả danh sách số nhiều như:
    'khoản 3 Điều 28, khoản 3 Điều 29, các điều 31, 33, 242, 243, 244, 245, 246 và 247 của Luật Thương mại...'
    """
    patches = []
    # Tách bỏ phần 'của Luật ...' ở cuối để tránh bắt nhầm số hiệu 36/2005/QH11 thành số Điều
    cleaned_target = TRAILING_LAW_HINT_PATTERN.sub("", raw_target.strip()).strip()

    section_pattern = re.compile(
        r'Mục\s+([IVXLCDM\d]+)(?:\s+(?:của\s+)?Chương\s+([IVXLCDM\d]+))?',
        re.UNICODE | re.IGNORECASE,
    )
    chapter_only_pattern = re.compile(
        r'Chương\s+([IVXLCDM\d]+)',
        re.UNICODE | re.IGNORECASE,
    )
    pattern = re.compile(
        r'(?:điểm\s+([a-zđ])(?:\s+|$))?(?:khoản\s+(\d+[a-zđ]?)(?:\s+|$))?(?:(?:của\s+)?(?:các\s+)?Điều\s+(\d+[a-zđ]?))?',
        re.UNICODE | re.IGNORECASE,
    )
    in_plural_articles = False

    parts = [p.strip() for p in re.split(r'\s*(?:,|và)\s*', cleaned_target) if p.strip()]
    for idx, part in enumerate(parts):

        sec_m = section_pattern.search(part)
        if sec_m:
            in_plural_articles = False
            patches.append({
                "action": "ABOLISHED",
                "targetScope": "SECTION",
                "articleNumber": 0,
                "clauseNumber": None,
                "sortOrder": 0.0,
                "pointLetter": None,
                "sectionCode": sec_m.group(1),
                "chapterCode": sec_m.group(2) if sec_m.group(2) else None,
                "content": "",
            })
            continue

        chap_m = chapter_only_pattern.search(part)
        if chap_m and not re.search(r'\bĐiều\b', part, re.IGNORECASE | re.UNICODE):
            in_plural_articles = False
            patches.append({
                "action": "ABOLISHED",
                "targetScope": "CHAPTER",
                "articleNumber": 0,
                "clauseNumber": None,
                "sortOrder": 0.0,
                "pointLetter": None,
                "sectionCode": None,
                "chapterCode": chap_m.group(1),
                "content": "",
            })
            continue

        if re.search(r'\bcác\s+điều\b', part, re.IGNORECASE | re.UNICODE):
            in_plural_articles = True
        elif re.search(r'\b(?:khoản|điểm)\b', part, re.IGNORECASE | re.UNICODE):
            in_plural_articles = False

        # Nếu đang trong danh sách 'các điều 31, 33, 242...' và phần tử chỉ là số Điều (vd: '33', '242')
        bare_art_m = re.match(r'^(\d+[a-zđ]?)$', part, re.IGNORECASE | re.UNICODE)
        if in_plural_articles and bare_art_m:
            art_num = _extract_article_int(bare_art_m.group(1))
            if art_num > 0:
                patches.append({
                    "action": "ABOLISHED",
                    "targetScope": "ARTICLE",
                    "articleNumber": art_num,
                    "clauseNumber": None,
                    "sortOrder": 0.0,
                    "pointLetter": None,
                    "content": "",
                })
            continue

        m = pattern.search(part)
        if not m:
            continue
        point_letter = m.group(1).lower() if m.group(1) else None
        clause_code = m.group(2).lower() if m.group(2) else None
        if not point_letter and not clause_code and not m.group(3):
            continue
        if m.group(3):
            art_num = _extract_article_int(m.group(3))
        else:
            # Nếu là "khoản 7 và khoản 8 Điều 22", nhìn về phía trước để lấy Điều 22
            lookahead_art = None
            for next_part in parts[idx + 1:]:
                nm = pattern.search(next_part)
                if nm and nm.group(3):
                    lookahead_art = _extract_article_int(nm.group(3))
                    break
                if re.search(r'\b(?:Điều|Mục|Chương)\b', next_part, re.IGNORECASE | re.UNICODE):
                    break
            art_num = lookahead_art if lookahead_art is not None else default_article
        if not art_num:
            continue

        scope = "POINT" if point_letter else ("CLAUSE" if clause_code else "ARTICLE")
        patches.append({
            "action": "ABOLISHED",
            "targetScope": scope,
            "articleNumber": art_num,
            "clauseNumber": clause_code,
            "sortOrder": calculate_clause_sort_order(clause_code) if clause_code else 0.0,
            "pointLetter": point_letter,
            "content": "",
        })
    return patches


INLINE_WORD_EDIT_START = re.compile(
    r'^(?:Bổ\s+sung|Thay\s+thế|Bỏ)\s+(?:một\s+số\s+)?(?:từ|cụm\s+từ|dấu)\b',
    re.UNICODE | re.IGNORECASE,
)

INLINE_STRUCTURAL_DROP_PATTERN = re.compile(
    r'^Bỏ\s+((?:điểm|khoản|Điều)\b.+?)\.?\s*$',
    re.UNICODE | re.IGNORECASE,
)


def _split_outside_quotes(text: str) -> list[str]:
    """Tách chuỗi theo dấu ';' hoặc ' và ' nằm ngoài dấu ngoặc kép."""
    segments: list[str] = []
    buf: list[str] = []
    in_q = False
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if ch == '“':
            in_q = True
            buf.append(ch)
            i += 1
        elif ch == '”':
            in_q = False
            buf.append(ch)
            i += 1
        elif ch == '"':
            in_q = not in_q
            buf.append(ch)
            i += 1
        elif not in_q and ch == ';':
            seg = "".join(buf).strip()
            if seg:
                segments.append(seg)
            buf = []
            i += 1
        elif not in_q and text[i:i + 4].lower() == ' và ' and (
            re.search(r'(?:từ|cụm\s+từ|dấu)\s+[“"]', text[i + 4:], re.IGNORECASE)
        ):
            seg = "".join(buf).strip()
            if seg:
                segments.append(seg)
            buf = []
            i += 4
        else:
            buf.append(ch)
            i += 1
    tail = "".join(buf).strip()
    if tail:
        segments.append(tail)
    return segments


def _parse_target_locations(target_str: str) -> list[tuple[int, Optional[str], Optional[str]]]:
    """Bóc danh sách (articleNumber, clauseNumber, pointLetter) từ cụm 'điểm c khoản 2 Điều 29, khoản 1 Điều 30'."""
    if not target_str:
        return []
    cleaned = re.sub(r'\btên\s+điều\s+và\s+', '', target_str.strip().rstrip('.;'), flags=re.IGNORECASE)
    cleaned = re.sub(r'\btên\s+điều\b', '', cleaned, flags=re.IGNORECASE).strip()
    raw_parts = [p.strip() for p in re.split(r'\s*(?:,|và)\s*', cleaned) if p.strip()]
    loc_re = re.compile(
        r'(?:điểm\s+([a-zđ])(?:\s+|$))?(?:khoản\s+(\d+[a-zđ]?)(?:\s+|$))?(?:(?:của\s+)?(?:các\s+)?Điều\s+(\d+[a-zđ]?))?',
        re.UNICODE | re.IGNORECASE,
    )
    parsed_parts: list[tuple[Optional[str], Optional[str], Optional[int]]] = []
    for part in raw_parts:
        m = loc_re.search(part)
        if not m:
            continue
        pt = m.group(1).lower() if m.group(1) else None
        cl = m.group(2).lower() if m.group(2) else None
        art = _extract_article_int(m.group(3)) if m.group(3) else None
        if not pt and not cl and not art:
            continue
        parsed_parts.append((pt, cl, art))

    # Lookahead articleNumber & clauseNumber for shorthand like "điểm a và điểm b khoản 3 Điều 369"
    results: list[tuple[int, Optional[str], Optional[str]]] = []
    for idx, (pt, cl, art) in enumerate(parsed_parts):
        resolved_art = art
        resolved_cl = cl
        if resolved_art is None:
            for _, n_cl, n_art in parsed_parts[idx + 1:]:
                if n_art is not None:
                    resolved_art = n_art
                    if resolved_cl is None and pt is not None and n_cl is not None:
                        resolved_cl = n_cl
                    break
        elif resolved_cl is None and pt is not None:
            for _, n_cl, _ in parsed_parts[idx + 1:]:
                if n_cl is not None:
                    resolved_cl = n_cl
                    break
        if resolved_art is not None:
            results.append((resolved_art, resolved_cl, pt))
    return results


def _parse_inline_word_edits(
    instr: str,
    amendment_article: int,
    code_number: str,
    effective_date: str,
) -> list[dict]:
    """Parse các lệnh 'Bổ sung/Thay thế/Bỏ từ, cụm từ, dấu...' thành MODIFIED patches có textEdits."""
    stripped = instr.strip().rstrip('.')
    if not INLINE_WORD_EDIT_START.match(stripped):
        return []

    mode = "INSERT"
    if re.match(r'^Thay\s+thế\b', stripped, re.IGNORECASE):
        mode = "REPLACE"
    elif re.match(r'^Bỏ\b', stripped, re.IGNORECASE):
        mode = "DELETE"

    segments = _split_outside_quotes(stripped)
    parsed_ops: list[tuple[dict, list[tuple[int, Optional[str], Optional[str]]]]] = []

    insert_re = re.compile(
        r'(?:Bổ\s+sung\s+)?(?:một\s+số\s+)?(?:từ|cụm\s+từ|dấu)\s+[“"]([^”"]+)[”"]\s+vào\s+'
        r'(?:(đầu|cuối)|(?:(trước|sau)\s+(?:từ|cụm\s+từ|dấu)\s+[“"]([^”"]+)[”"]))'
        r'(?:\s*(?:tại|của)?\s*(.*))?$',
        re.UNICODE | re.IGNORECASE,
    )
    replace_re = re.compile(
        r'(?:Thay\s+thế\s+)?(?:từ|cụm\s+từ|dấu)\s+[“"]([^”"]+)[”"]\s+bằng\s+(?:từ|cụm\s+từ|dấu)\s+[“"]([^”"]+)[”"]'
        r'(?:\s+(trước|sau)\s+(?:từ|cụm\s+từ|dấu)\s+[“"]([^”"]+)[”"])?'
        r'(?:\s+tại\s+(.+))?$',
        re.UNICODE | re.IGNORECASE,
    )
    delete_re = re.compile(
        r'(?:Bỏ\s+)?(?:từ|cụm\s+từ|dấu)\s+[“"]([^”"]+)[”"]'
        r'(?:\s+(trước|sau)\s+(?:từ|cụm\s+từ|dấu)\s+[“"]([^”"]+)[”"])?'
        r'(?:\s+tại\s+(.+))?$',
        re.UNICODE | re.IGNORECASE,
    )

    for seg in segments:
        seg_mode = mode
        if re.match(r'^Bổ\s+sung\b', seg, re.IGNORECASE):
            seg_mode = "INSERT"
        elif re.match(r'^Thay\s+thế\b', seg, re.IGNORECASE):
            seg_mode = "REPLACE"
        elif re.match(r'^Bỏ\b', seg, re.IGNORECASE):
            seg_mode = "DELETE"

        if seg_mode == "INSERT":
            m = insert_re.search(seg)
            if not m:
                continue
            text_val = m.group(1)
            edge = (m.group(2) or "").lower()
            rel_pos = (m.group(3) or "").lower()
            anchor = m.group(4)
            target_str = (m.group(5) or "").strip()
            if edge == "đầu":
                op = {"op": "INSERT_START", "text": text_val}
            elif edge == "cuối":
                op = {"op": "INSERT_END", "text": text_val}
            elif rel_pos == "trước" and anchor:
                op = {"op": "INSERT_BEFORE", "text": text_val, "anchor": anchor}
            elif anchor:
                op = {"op": "INSERT_AFTER", "text": text_val, "anchor": anchor}
            else:
                continue
            locs = _parse_target_locations(target_str)
            # Nếu target_str chỉ có "điểm c khoản 2" (chưa có Điều), giữ nguyên raw_target để kế thừa Điều từ segment sau
            parsed_ops.append((op, locs if locs else [("__RAW__", target_str, None)]))  # type: ignore[list-item]
        elif seg_mode == "REPLACE":
            m = replace_re.search(seg)
            if not m:
                continue
            old_val, new_val = m.group(1), m.group(2)
            rel_pos = (m.group(3) or "").lower()
            anchor = m.group(4)
            target_str = (m.group(5) or "").strip()
            op = {"op": "REPLACE", "text": new_val, "anchor": old_val}
            if rel_pos and anchor:
                op["contextAnchor"] = anchor
                op["contextPos"] = "BEFORE" if rel_pos == "trước" else "AFTER"
            locs = _parse_target_locations(target_str)
            parsed_ops.append((op, locs if locs else [("__RAW__", target_str, None)]))  # type: ignore[list-item]
        else:
            m = delete_re.search(seg)
            if not m:
                continue
            del_val = m.group(1)
            rel_pos = (m.group(2) or "").lower()
            anchor = m.group(3)
            target_str = (m.group(4) or "").strip()
            op = {"op": "DELETE", "text": del_val}
            if rel_pos and anchor:
                op["contextAnchor"] = anchor
                op["contextPos"] = "BEFORE" if rel_pos == "trước" else "AFTER"
            locs = _parse_target_locations(target_str)
            parsed_ops.append((op, locs if locs else [("__RAW__", target_str, None)]))  # type: ignore[list-item]

    if not parsed_ops:
        return []

    # Backward-fill articleNumber / locations for segments that omitted Điều X
    resolved_ops: list[tuple[dict, list[tuple[int, Optional[str], Optional[str]]]]] = []
    for idx, (op, locs) in enumerate(parsed_ops):
        if locs and isinstance(locs[0][0], int):
            resolved_ops.append((op, locs))
            continue
        raw_t = locs[0][1] if locs else ""
        # Tìm Điều X ở segment phía sau
        next_locs: list[tuple[int, Optional[str], Optional[str]]] = []
        for _, cand_locs in parsed_ops[idx + 1:]:
            if cand_locs and isinstance(cand_locs[0][0], int):
                next_locs = cand_locs
                break
        if not next_locs:
            continue
        if raw_t:
            # Gắn Điều từ next_locs[0][0] vào raw_t (vd: "điểm c khoản 2" + " Điều 29")
            combined = _parse_target_locations(f"{raw_t} Điều {next_locs[0][0]}")
            resolved_ops.append((op, combined if combined else next_locs))
        else:
            resolved_ops.append((op, next_locs))

    # Gom textEdits theo (articleNumber, clauseNumber, pointLetter)
    grouped: dict[tuple[int, Optional[str], Optional[str]], list[dict]] = {}
    order_keys: list[tuple[int, Optional[str], Optional[str]]] = []
    for op, locs in resolved_ops:
        for art_num, cl_num, pt_let in locs:
            if art_num <= 0:
                continue
            key = (art_num, cl_num, pt_let)
            if key not in grouped:
                grouped[key] = []
                order_keys.append(key)
            grouped[key].append(op)

    patches: list[dict] = []
    for art_num, cl_num, pt_let in order_keys:
        scope = "POINT" if pt_let else ("CLAUSE" if cl_num else "ARTICLE")
        patches.append({
            "action": "MODIFIED",
            "targetScope": scope,
            "articleNumber": art_num,
            "clauseNumber": cl_num,
            "sortOrder": calculate_clause_sort_order(cl_num) if cl_num else 0.0,
            "pointLetter": pt_let,
            "content": "",
            "textEdits": grouped[(art_num, cl_num, pt_let)],
            "rawInstruction": instr,
            "amendmentArticle": amendment_article,
            "amendedByDocCode": code_number,
            "effectiveFrom": effective_date,
        })
    return patches


def parse_amendment_instruction(
    instruction: str,
    quoted_text: str,
    parent_article: Optional[int],
    amendment_article: int,
    code_number: str,
    effective_date: str,
) -> list[dict]:
    """Phân tích một lệnh sửa đổi/bổ sung/bãi bỏ và nội dung đi kèm thành danh sách patch."""
    instr = instruction.strip()
    patches: list[dict] = []

    # 0. Nếu là lệnh sửa đổi/bổ sung từ, cụm từ, dấu câu ở Điều 2 (không có quote khối riêng)
    if not quoted_text.strip():
        inline_patches = _parse_inline_word_edits(
            instr=instr,
            amendment_article=amendment_article,
            code_number=code_number,
            effective_date=effective_date,
        )
        if inline_patches:
            return inline_patches

        # Bỏ điểm/khoản/điều dạng "Bỏ điểm đ khoản 2, điểm b khoản 3..."
        m_drop_struct = INLINE_STRUCTURAL_DROP_PATTERN.match(instr)
        if m_drop_struct:
            dropped = _parse_abolish_targets(m_drop_struct.group(1), parent_article)
            for item in dropped:
                item.update({
                    "rawInstruction": instr,
                    "amendmentArticle": amendment_article,
                    "amendedByDocCode": code_number,
                    "effectiveFrom": effective_date,
                })
                patches.append(item)
            return patches

    # 1. Bổ sung Điều mới: "Bổ sung Điều 17a vào sau Điều 17..."
    m_add_art = ADD_ARTICLE_PATTERN.search(instr)
    if m_add_art:
        if not quoted_text.strip():
            return patches
        raw_new_art = m_add_art.group(1).lower()
        new_art = _extract_article_int(raw_new_art)
        after_art = _extract_article_int(m_add_art.group(2))
        title_m = re.match(r'^Điều\s+\d+[a-zđ]*\.\s+([^\n]+)', quoted_text.strip(), re.IGNORECASE | re.UNICODE)
        new_art_title = title_m.group(1).strip() if title_m else None
        patches.append({
            "action": "ADDED",
            "targetScope": "ARTICLE",
            "articleNumber": new_art,
            "articleCode": raw_new_art,
            "articleTitle": new_art_title,
            "afterArticleNumber": after_art,
            "clauseNumber": None,
            "sortOrder": 0.0,
            "pointLetter": None,
            "content": quoted_text,
            "rawInstruction": instr,
            "amendmentArticle": amendment_article,
            "amendedByDocCode": code_number,
            "effectiveFrom": effective_date,
        })
        return patches

    # 2. Bổ sung Điểm mới: "Bổ sung điểm h vào sau điểm g khoản 1 Điều 11..."
    m_add_pt = ADD_POINT_PATTERN.search(instr)
    if m_add_pt:
        if not quoted_text.strip():
            return patches
        new_pt = m_add_pt.group(1).lower()
        after_pt = m_add_pt.group(2).lower()
        clause_code = m_add_pt.group(3).lower()
        art_num = _extract_article_int(m_add_pt.group(4)) if m_add_pt.group(4) else parent_article
        if art_num:
            patches.append({
                "action": "ADDED",
                "targetScope": "POINT",
                "articleNumber": art_num,
                "clauseNumber": clause_code,
                "sortOrder": calculate_clause_sort_order(clause_code),
                "pointLetter": new_pt,
                "afterPointLetter": after_pt,
                "content": quoted_text,
                "rawInstruction": instr,
                "amendmentArticle": amendment_article,
                "amendedByDocCode": code_number,
                "effectiveFrom": effective_date,
            })
            return patches

    # 3. Bổ sung Khoản mới: "Bổ sung khoản 35 vào sau khoản 34..." hoặc "Bổ sung khoản 5a vào sau khoản 5 Điều 8..."
    m_add_cl = ADD_CLAUSE_PATTERN.search(instr)
    if m_add_cl:
        if not quoted_text.strip():
            return patches
        new_cl = m_add_cl.group(1).lower()
        after_cl = m_add_cl.group(2).lower()
        art_num = _extract_article_int(m_add_cl.group(3)) if m_add_cl.group(3) else parent_article
        if art_num:
            patches.append({
                "action": "ADDED",
                "targetScope": "CLAUSE",
                "articleNumber": art_num,
                "clauseNumber": new_cl,
                "afterClauseNumber": after_cl,
                "sortOrder": calculate_clause_sort_order(new_cl),
                "pointLetter": None,
                "content": quoted_text,
                "rawInstruction": instr,
                "amendmentArticle": amendment_article,
                "amendedByDocCode": code_number,
                "effectiveFrom": effective_date,
            })
            return patches

    # 4. Sửa đổi toàn bộ Điều: "Sửa đổi, bổ sung Điều 17 như sau:"
    m_mod_art = MODIFY_ARTICLE_PATTERN.search(instr)
    if m_mod_art:
        if not quoted_text.strip():
            return patches
        art_num = _extract_article_int(m_mod_art.group(1))
        patches.append({
            "action": "MODIFIED",
            "targetScope": "ARTICLE",
            "articleNumber": art_num,
            "clauseNumber": None,
            "sortOrder": 0.0,
            "pointLetter": None,
            "content": quoted_text,
            "rawInstruction": instr,
            "amendmentArticle": amendment_article,
            "amendedByDocCode": code_number,
            "effectiveFrom": effective_date,
        })
        return patches

    # 5. Sửa đổi Khoản / Điểm: "Sửa đổi, bổ sung khoản 14 như sau:" hoặc "khoản 4 và khoản 5 Điều 16"
    m_mod_cl = MODIFY_CLAUSE_PATTERN.search(instr)
    if m_mod_cl and (m_mod_cl.group(1) or m_mod_cl.group(2)):
        if not quoted_text.strip():
            return patches
        points_part = m_mod_cl.group(1) or ""
        clauses_part = m_mod_cl.group(2) or ""
        art_num = _extract_article_int(m_mod_cl.group(3)) if m_mod_cl.group(3) else parent_article

        clause_codes = [c.lower() for c in re.findall(r'khoản\s+(\d+[a-zđ]?)', clauses_part, re.IGNORECASE)]
        point_letters = [p.lower() for p in re.findall(r'điểm\s+([a-zđ])', points_part, re.IGNORECASE)]

        if art_num:
            if point_letters:
                clause_code = clause_codes[0] if clause_codes else None
                for pt in point_letters:
                    patches.append({
                        "action": "MODIFIED",
                        "targetScope": "POINT",
                        "articleNumber": art_num,
                        "clauseNumber": clause_code,
                        "sortOrder": calculate_clause_sort_order(clause_code) if clause_code else 0.0,
                        "pointLetter": pt,
                        "content": quoted_text,
                        "rawInstruction": instr,
                        "amendmentArticle": amendment_article,
                        "amendedByDocCode": code_number,
                        "effectiveFrom": effective_date,
                    })
                return patches

            if clause_codes:
                split_map = _split_quoted_clauses(quoted_text, clause_codes)
                for cl in clause_codes:
                    patches.append({
                        "action": "MODIFIED",
                        "targetScope": "CLAUSE",
                        "articleNumber": art_num,
                        "clauseNumber": cl,
                        "sortOrder": calculate_clause_sort_order(cl),
                        "pointLetter": None,
                        "content": split_map.get(cl, quoted_text),
                        "rawInstruction": instr,
                        "amendmentArticle": amendment_article,
                        "amendedByDocCode": code_number,
                        "effectiveFrom": effective_date,
                    })
                return patches

    # 6. Bãi bỏ: "Bãi bỏ khoản 3 Điều 20..."
    m_abolish = ABOLISH_PATTERN.search(instr)
    if m_abolish and not quoted_text:
        abolish_target = m_abolish.group(1).strip()
        # Bỏ qua "Bãi bỏ đoạn / cụm từ ..." vì chỉ xóa một phần câu chữ, không bãi bỏ cả Điều/Khoản/Điểm
        if PARTIAL_ABOLISH_TARGET_PATTERN.match(abolish_target):
            return patches
        law_hint = _extract_target_law_hint(instr)
        abolished = _parse_abolish_targets(abolish_target, parent_article)
        for item in abolished:
            item.update({
                "rawInstruction": instr,
                "amendmentArticle": amendment_article,
                "amendedByDocCode": code_number,
                "effectiveFrom": effective_date,
            })
            if law_hint:
                item["targetLawHint"] = law_hint
            patches.append(item)
        return patches

    return patches


def extract_amendment_patches(
    lines: list[str],
    code_number: str,
    effective_date: str,
) -> list[dict]:
    """
    Duyệt toàn văn bản sửa đổi, bổ sung và bóc tách danh sách các Patch Commands.
    """
    all_patches: list[dict] = []
    current_amendment_article = 0
    current_amendment_article_title = ""
    in_effective_article = False
    parent_article: Optional[int] = None

    current_instruction: Optional[str] = None
    in_quote = False
    quote_lines: list[str] = []

    def flush_pending():
        nonlocal current_instruction, in_quote, quote_lines
        if current_instruction:
            quoted_text = _strip_outer_quotes(quote_lines)
            patches = parse_amendment_instruction(
                instruction=current_instruction,
                quoted_text=quoted_text,
                parent_article=parent_article,
                amendment_article=current_amendment_article,
                code_number=code_number,
                effective_date=effective_date,
            )
            for p in patches:
                p["amendmentArticleTitle"] = current_amendment_article_title
            all_patches.extend(patches)
        current_instruction = None
        in_quote = False
        quote_lines = []

    for raw_line in lines:
        line = unicodedata.normalize("NFC", raw_line).replace("\u00D0", "Đ").replace("\u00F0", "đ").strip()
        if not line:
            continue

        if SIGNATURE_PATTERN.match(line):
            flush_pending()
            break

        # Kiểm tra đầu Điều trong văn bản sửa đổi (VD: "Điều 1. Sửa đổi, bổ sung...")
        art_m = ARTICLE_PATTERN.match(line)
        if not in_quote and art_m:
            flush_pending()
            current_amendment_article = _extract_article_int(art_m.group(2))
            art_title = art_m.group(3).strip()
            current_amendment_article_title = art_title
            in_effective_article = bool(NON_PATCH_ARTICLE_TITLE.match(art_title))
            parent_article = None
            continue

        if current_amendment_article == 0:
            continue

        # Trong Điều 'Hiệu lực thi hành' / 'Điều khoản thi hành', chỉ nhặt các câu 'Bãi bỏ ... của Bộ luật/Luật ...'
        if in_effective_article:
            top_m = TOP_ITEM_PATTERN.match(line)
            if top_m:
                flush_pending()
                body = top_m.group(2).strip()
                if ABOLISH_PATTERN.match(body):
                    current_instruction = body
                    if body.endswith(".") and _extract_target_law_hint(body):
                        flush_pending()
                continue
            if current_instruction and ABOLISH_PATTERN.match(current_instruction):
                current_instruction = f"{current_instruction} {line}"
                if line.endswith("."):
                    if _extract_target_law_hint(current_instruction):
                        flush_pending()
                    else:
                        current_instruction = None
            continue

        # Nếu đang trong khối ngoặc kép của nội dung sửa đổi
        if in_quote:
            quote_lines.append(line)
            if _is_quote_end(line):
                flush_pending()
            continue

        # Bắt đầu khối ngoặc kép mới
        if _is_quote_start(line) and current_instruction:
            quote_lines.append(line)
            if _is_quote_end(line) and len(line) > 2:
                flush_pending()
            else:
                in_quote = True
            continue

        # Mục cấp 1: "1. Sửa đổi, bổ sung một số khoản của Điều 4 như sau:"
        top_m = TOP_ITEM_PATTERN.match(line)
        if top_m:
            flush_pending()
            body = top_m.group(2).strip()
            if not ABOLISH_PATTERN.match(body):
                p_art_m = PARENT_ARTICLE_PATTERN.search(body)
                if p_art_m:
                    parent_article = _extract_article_int(p_art_m.group(1))
                else:
                    # Nếu câu dẫn cấp 1 trực tiếp nhắc tới Điều X (VD: "Bổ sung khoản 5a vào sau khoản 5 Điều 8")
                    direct_art_m = re.search(r'Điều\s+(\d+[a-zđ]?)', body, re.IGNORECASE | re.UNICODE)
                    if direct_art_m:
                        parent_article = _extract_article_int(direct_art_m.group(1))
            current_instruction = body
            # Lệnh bãi bỏ chỉ flush ngay khi kết thúc câu bằng dấu chấm
            if ABOLISH_PATTERN.match(body) and body.endswith("."):
                flush_pending()
            continue

        # Mục cấp 2: "a) Sửa đổi, bổ sung khoản 5 như sau:"
        sub_m = SUB_ITEM_PATTERN.match(line)
        if sub_m:
            flush_pending()
            body = sub_m.group(2).strip()
            current_instruction = body
            if ABOLISH_PATTERN.match(body) and body.endswith("."):
                flush_pending()
            continue

        # Dòng nối tiếp của câu dẫn (nếu câu dẫn bị ngắt dòng trước dấu ":" hoặc lệnh Bãi bỏ bị ngắt dòng trước dấu ".")
        if current_instruction and not current_instruction.endswith(":"):
            is_abolish_instr = bool(ABOLISH_PATTERN.match(current_instruction))
            current_instruction = f"{current_instruction} {line}"
            if is_abolish_instr:
                if line.endswith("."):
                    flush_pending()
            else:
                p_art_m = PARENT_ARTICLE_PATTERN.search(current_instruction)
                if p_art_m:
                    parent_article = _extract_article_int(p_art_m.group(1))

    flush_pending()
    return all_patches


TRANSITIONAL_ONLY_TITLE = re.compile(
    r'^Điều\s+khoản\s+chuyển\s+tiếp\b',
    re.UNICODE | re.IGNORECASE,
)


def extract_transitional_chunks(lines: list[str], doc_title: str) -> list[dict]:
    """
    Trích xuất các Điều khoản chuyển tiếp (hoặc khoản quy định chuyển tiếp trong Điều khoản thi hành)
    của văn bản sửa đổi thành chunks tham chiếu để RAG trả lời được các câu hỏi chuyển tiếp.
    """
    articles: list[tuple[int, str, list[str]]] = []
    cur_art: Optional[tuple[int, str, list[str]]] = None

    for raw_line in lines:
        line = unicodedata.normalize("NFC", raw_line).replace("\u00D0", "Đ").replace("\u00F0", "đ").strip()
        if not line:
            continue
        if SIGNATURE_PATTERN.match(line):
            if cur_art is not None:
                articles.append(cur_art)
                cur_art = None
            break
        art_m = ARTICLE_PATTERN.match(line)
        if art_m:
            if cur_art is not None:
                articles.append(cur_art)
            art_num = _extract_article_int(art_m.group(2))
            art_title = art_m.group(3).strip()
            if NON_PATCH_ARTICLE_TITLE.match(art_title):
                cur_art = (art_num, art_title, [line])
            else:
                cur_art = None
            continue
        if cur_art is not None:
            cur_art[2].append(line)

    if cur_art is not None:
        articles.append(cur_art)

    chunks: list[dict] = []
    for art_num, art_title, art_lines in articles:
        is_explicit_transitional = bool(TRANSITIONAL_ONLY_TITLE.match(art_title))
        raw_text = "\n".join(art_lines).strip()
        if not raw_text:
            continue
        base_prefix = f"[VĂN BẢN: {doc_title} | ĐIỀU: {art_num} - {art_title}]"
        split_clauses = _split_by_clause(raw_text)

        if split_clauses:
            for cl_num, cl_text in split_clauses:
                cleaned = cl_text.strip()
                if not cleaned:
                    continue
                if not is_explicit_transitional:
                    # Trong Điều khoản thi hành, chỉ giữ lại khoản chuyển tiếp thực sự (bỏ câu hiệu lực đơn giản / câu bãi bỏ)
                    if cl_num is None:
                        continue
                    if ABOLISH_PATTERN.match(re.sub(r'^\d+[a-zđ]?\.\s*', '', cleaned)):
                        continue
                    if re.search(r'có\s+hiệu\s+lực\s+thi\s+hành\s+từ\s+ngày', cleaned, re.IGNORECASE) and len(cleaned.split()) < 30:
                        continue
                chunk_entry: dict = {
                    "articleNumber": art_num,
                    "articleTitle": art_title,
                    "sortOrder": 0.0 if cl_num is None else calculate_clause_sort_order(cl_num),
                    "content": cleaned,
                    "contextPrefix": f"{base_prefix} | LỜI DẪN" if cl_num is None else f"{base_prefix} | KHOẢN: {cl_num}",
                }
                if cl_num is not None:
                    chunk_entry["clauseNumber"] = cl_num
                chunks.append(chunk_entry)
        elif is_explicit_transitional:
            chunks.append({
                "articleNumber": art_num,
                "articleTitle": art_title,
                "sortOrder": 0.0,
                "content": raw_text,
                "contextPrefix": base_prefix,
            })

    return chunks


def _primary_law_from_article_title(art_title: str) -> str:
    """Lấy phần tên luật chính được sửa đổi trong tiêu đề Điều (bỏ phần 'đã được sửa đổi, bổ sung...')."""
    return re.sub(
        r'\s+đã\s+được\s+sửa\s+đổi.*$',
        '',
        (art_title or "").strip(),
        flags=re.IGNORECASE | re.UNICODE,
    ).strip()


_EXPLICIT_LAW_CODE_RE = re.compile(r'\b\d+/\d{4}/[A-ZĐ0-9\-]+\b', re.IGNORECASE | re.UNICODE)
_EXPLICIT_LAW_YEAR_RE = re.compile(r'(?<![/\d])(?:năm\s+)?((?:19|20)\d{2})(?![/\d])', re.IGNORECASE | re.UNICODE)


def _extract_explicit_codes(text: str) -> set[str]:
    return {m.group(0).casefold() for m in _EXPLICIT_LAW_CODE_RE.finditer(text or "")}


def _extract_explicit_years(text: str) -> set[str]:
    return {m.group(1) for m in _EXPLICIT_LAW_YEAR_RE.finditer(text or "")}


def _target_matches_explicit_codes(target: dict, explicit_codes: set[str]) -> bool:
    if not explicit_codes:
        return True
    target_code = (target.get("code") or "").strip().casefold()
    if not target_code:
        return True
    return target_code in explicit_codes


def _target_matches_explicit_years(target: dict, explicit_years: set[str]) -> bool:
    if not explicit_years:
        return True
    target_year = (target.get("issuedYear") or "").strip()
    if not target_year:
        return True
    return target_year in explicit_years


def _resolve_target_for_patch(patch: dict, amends_targets: list[dict]) -> Optional[str]:
    """
    Khớp một patch với targetId:
    - Nếu patch có targetLawHint (từ câu 'Bãi bỏ ... của Luật X' trong Điều khoản thi hành),
      CHỈ khớp theo targetLawHint để tuyệt đối không vá nhầm các điều khoản của luật khác.
    - Ngược lại, khớp theo tiêu đề Điều (đã bỏ phần chú thích lịch sử sửa đổi) hoặc số thứ tự Điều.
    - Nếu văn bản sửa đổi ghi đích danh số hiệu (vd: 10/2012/QH13) hoặc năm (vd: năm 2012),
      không khớp sang luật có số hiệu hoặc năm ban hành khác (vd: 45/2019/QH14).
    """
    law_hint = (patch.get("targetLawHint") or "").casefold()
    if law_hint:
        explicit_codes = _extract_explicit_codes(law_hint)
        explicit_years = _extract_explicit_years(law_hint)
        for target in amends_targets:
            if not _target_matches_explicit_codes(target, explicit_codes):
                continue
            if not _target_matches_explicit_years(target, explicit_years):
                continue
            match_str = (target.get("match") or "").strip().casefold()
            if match_str and match_str in law_hint:
                return target["targetId"]
        return None

    art_num = patch.get("amendmentArticle")
    art_title = _primary_law_from_article_title(patch.get("amendmentArticleTitle") or "").casefold()
    explicit_codes = _extract_explicit_codes(art_title)
    explicit_years = _extract_explicit_years(art_title)
    for target in amends_targets:
        if not _target_matches_explicit_codes(target, explicit_codes):
            continue
        if not _target_matches_explicit_years(target, explicit_years):
            continue
        target_art = target.get("article")
        match_str = (target.get("match") or "").strip().casefold()
        if target_art is not None and art_num == int(target_art):
            return target["targetId"]
        if match_str and match_str in art_title:
            return target["targetId"]
    return None


def _names_specific_law(patch: dict) -> bool:
    """Kiểm tra xem patch (qua targetLawHint hoặc tiêu đề Điều) có chỉ đích danh một Bộ luật/Luật cụ thể không."""
    if (patch.get("targetLawHint") or "").strip():
        return True
    primary_title = _primary_law_from_article_title(patch.get("amendmentArticleTitle") or "")
    return bool(re.search(r'\b(?:Bộ\s+luật|Luật)\s+\S+', primary_title, re.IGNORECASE | re.UNICODE))


def _extract_unmatched_law_label(patch: dict) -> str:
    """Lấy tên luật ngắn gọn từ patch bị bỏ qua (chưa có trong kho)."""
    hint = (patch.get("targetLawHint") or "").strip()
    if hint:
        return hint
    primary = _primary_law_from_article_title(patch.get("amendmentArticleTitle") or "")
    m = re.search(r'((?:Bộ\s+luật|Luật)\s+.+)$', primary, re.IGNORECASE | re.UNICODE)
    if m:
        return m.group(1).strip()
    return primary or f"Điều {patch.get('amendmentArticle', '?')}"


def run_amendment_pipeline(
    input_files: list[str],
    doc_id: str,
    doc_title: str,
    code_number: str,
    target_doc_id: str = "",
    target_doc_title: str = "",
    amends_targets: Optional[list[dict]] = None,
    known_targets: Optional[list[dict]] = None,
    document_type: str = "LUAT",
    issuing_authority: str = "QUOC_HOI",
    issued_date: str = "2025-01-01",
    effective_date: str = "2025-07-01",
    official_source_url: str = "https://vbpl.vn",
) -> dict:
    """Pipeline đầy đủ: File sửa đổi (.docx/.pdf) -> JSON chứa danh sách patches (hỗ trợ 1 luật hoặc nhiều luật)."""
    first_ext = Path(input_files[0]).suffix.lower()

    if first_ext == ".docx":
        lines = extract_text_from_docx(input_files[0])
    elif first_ext == ".pdf":
        lines = extract_text_from_pdfs(input_files)
    else:
        raise ValueError(f"Không hỗ trợ định dạng {first_ext}. Chỉ hỗ trợ .docx và .pdf")

    raw_patches = extract_amendment_patches(
        lines=lines,
        code_number=code_number,
        effective_date=effective_date,
    )

    unmatched_map: dict[str, dict] = {}

    def record_unmatched(p: dict):
        label = _extract_unmatched_law_label(p)
        key = label.casefold()
        if key not in unmatched_map:
            unmatched_map[key] = {
                "lawName": label,
                "amendmentArticle": p.get("amendmentArticle"),
                "patchCount": 0,
            }
        unmatched_map[key]["patchCount"] += 1

    if amends_targets:
        filtered_patches: list[dict] = []
        matched_ids: list[str] = []
        for p in raw_patches:
            resolved_id = _resolve_target_for_patch(p, amends_targets)
            if resolved_id:
                p["targetDocumentId"] = resolved_id
                filtered_patches.append(p)
                if resolved_id not in matched_ids:
                    matched_ids.append(resolved_id)
            else:
                record_unmatched(p)
        patches = filtered_patches
        target_document_ids = matched_ids
        primary_target_id = matched_ids[0] if matched_ids else amends_targets[0]["targetId"]
    elif known_targets and target_doc_id:
        # Chế độ 'Sửa đổi 1 luật' nhưng vẫn tự động phát hiện nếu có Điều sửa luật khác trong kho (hoặc lọc bỏ luật chưa nạp)
        filtered_patches = []
        matched_ids = []
        for p in raw_patches:
            resolved_id = _resolve_target_for_patch(p, known_targets)
            if resolved_id:
                p["targetDocumentId"] = resolved_id
                filtered_patches.append(p)
                if resolved_id not in matched_ids:
                    matched_ids.append(resolved_id)
            elif not _names_specific_law(p):
                p["targetDocumentId"] = target_doc_id
                filtered_patches.append(p)
                if target_doc_id not in matched_ids:
                    matched_ids.append(target_doc_id)
            else:
                record_unmatched(p)
        patches = filtered_patches
        target_document_ids = matched_ids
        primary_target_id = target_doc_id
    else:
        for p in raw_patches:
            p["targetDocumentId"] = target_doc_id
        patches = raw_patches
        target_document_ids = [target_doc_id] if target_doc_id else []
        primary_target_id = target_doc_id

    transitional_chunks = extract_transitional_chunks(lines=lines, doc_title=doc_title)

    return {
        "id": doc_id,
        "title": doc_title,
        "codeNumber": code_number,
        "documentType": document_type,
        "issuingAuthority": issuing_authority,
        "issuedDate": issued_date,
        "effectiveDate": effective_date,
        "officialSourceUrl": official_source_url,
        "isAmendment": True,
        "targetDocumentId": primary_target_id,
        "targetDocumentIds": target_document_ids,
        "targetDocumentTitle": target_doc_title,
        "chunks": transitional_chunks,
        "patches": patches,
        "unmatchedLaws": list(unmatched_map.values()),
    }


def main():
    parser = argparse.ArgumentParser(
        description="Parse văn bản sửa đổi, bổ sung (.docx / .pdf) thành danh sách Patch JSON",
    )
    parser.add_argument("files", nargs="+", help="File .docx hoặc .pdf của văn bản sửa đổi")
    parser.add_argument("--id", required=True, help="Document ID của văn bản sửa đổi (vd: ldn-amend-2025)")
    parser.add_argument("--target-id", required=True, help="Document ID của văn bản gốc bị sửa (vd: ldn-2020)")
    parser.add_argument("--target-title", default="", help="Tên văn bản gốc (vd: Luật Doanh nghiệp)")
    parser.add_argument("--title", required=True, help="Tên văn bản sửa đổi")
    parser.add_argument("--code", required=True, help="Số hiệu văn bản sửa đổi (vd: 76/2025/QH15)")
    parser.add_argument("--type", default="LUAT", choices=["BO_LUAT", "LUAT", "NGHI_DINH", "THONG_TU"])
    parser.add_argument("--authority", default="QUOC_HOI", choices=["QUOC_HOI", "CHINH_PHU", "BO_TU_PHAP"])
    parser.add_argument("--issued", default="2025-01-01")
    parser.add_argument("--effective", default="2025-07-01")
    parser.add_argument("--url", default="https://vbpl.vn")
    parser.add_argument("--output", default="", help="Đường dẫn lưu file JSON output")
    parser.add_argument("--preview", type=int, default=0, help="In N patch đầu tiên để kiểm tra")

    args = parser.parse_args()

    result = run_amendment_pipeline(
        input_files=args.files,
        doc_id=args.id,
        doc_title=args.title,
        code_number=args.code,
        target_doc_id=args.target_id,
        target_doc_title=args.target_title,
        document_type=args.type,
        issuing_authority=args.authority,
        issued_date=args.issued,
        effective_date=args.effective,
        official_source_url=args.url,
    )

    if args.preview > 0:
        print(f"\n📋 Preview {args.preview}/{len(result['patches'])} patches:\n")
        for idx, p in enumerate(result["patches"][:args.preview], 1):
            print(f"  [{idx}] {p['action']} ({p['targetScope']}) -> Điều {p['articleNumber']}"
                  + (f", Khoản {p['clauseNumber']}" if p.get("clauseNumber") else "")
                  + (f", Điểm {p['pointLetter']}" if p.get("pointLetter") else "")
                  + f" [sortOrder={p.get('sortOrder')}]")
            if p.get("content"):
                print(f"      Nội dung: {p['content'][:160]}...")
        return

    output_str = json.dumps(result, ensure_ascii=False, indent=2)
    if args.output:
        Path(args.output).parent.mkdir(parents=True, exist_ok=True)
        Path(args.output).write_text(output_str, encoding="utf-8")
        print(f"✅ Đã lưu {len(result['patches'])} patches vào: {args.output}")
    else:
        print(output_str)


if __name__ == "__main__":
    main()
