#!/usr/bin/env python3
"""
parse_law_doc.py — Parser file .doc/.docx Văn bản Luật pháp Việt Nam
=====================================================================
Đọc file Word (.doc/.docx) từ vbpl.vn, tách theo Điều/Khoản,
xuất dữ liệu JSON cho luồng ingest pháp luật.

Cài đặt:
    pip install python-docx

Nếu file là .doc (chưa phải .docx), cần convert trước:
    # Option 1: LibreOffice (miễn phí)
    soffice --headless --convert-to docx ~/Downloads/91.2015.QH13.doc

    # Option 2: Dùng online converter (word2cleanhtml.com, etc.)

Sử dụng:
    # Xem trước 5 điều đầu (kiểm tra parser nhận đúng không)
    python3 scripts/parse_law_doc.py ~/Downloads/blds_2015.docx --preview 5

    # Xem trước toàn văn đã parse → lưu JSON tạm
    python3 scripts/parse_law_doc.py ~/Downloads/blds_2015.docx \\
        --id blds-2015 \\
        --title "Bộ luật Dân sự 2015" \\
        --code "91/2015/QH13" \\
        --type BO_LUAT \\
        --authority QUOC_HOI \\
        --issued 2015-11-24 \\
        --effective 2017-01-01 \\
        --url "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=91939" \\
        --output scripts/data/blds_2015.json

    # Nạp dữ liệu chính thức qua manifest:
    # khai báo source trong scripts/laws_config.yaml rồi chạy pnpm rag:ingest

Hỗ trợ nhiều PDF (P1 + P2):
    python3 scripts/parse_law_doc.py P1.pdf P2.pdf --merge --output scripts/data/blds_2015.json
"""

import sys
import re
import json
import argparse
import unicodedata
from pathlib import Path
from typing import Optional

# ─── Constants ─────────────────────────────────────────────────────────────────

# Pattern nhận biết đầu Điều: "Điều 1.", "Điều 1a.", "Điều 468."
ARTICLE_PATTERN = re.compile(
    r'^(Điều\s+(\d+[a-zđ]?))\s*[.\-–:]\s*(.*)$',
    re.UNICODE
)

# Pattern nhận biết đầu Khoản: "1. ...", "2. ...", "5a. ...", "35. ..."
CLAUSE_PATTERN = re.compile(
    r'^(\d+([a-zđ])?)\.\s+(.+)$',
    re.UNICODE | re.IGNORECASE
)

# Pattern Chương để track context
CHAPTER_PATTERN = re.compile(
    r'^(CHƯƠNG|Chương)\s+([IVXLCDM\d]+)[.\s]*(.*)?$',
    re.UNICODE
)

# Pattern Mục / Tiểu mục (Section) trong văn bản luật
SECTION_PATTERN = re.compile(
    r'^(MỤC|Mục|TIỂU MỤC|Tiểu mục)\s+([IVXLCDM\d]+)[.\s]*(.*)?$',
    re.UNICODE
)

# Pattern Phần (Part) — hỗ trợ cả "Phần thứ nhất", "PHẦN THỨ HAI", "Phần I", "Phần 1"...
PART_PATTERN = re.compile(
    r'^(?:PHẦN|Phần)\s+(?:THỨ\s+[A-ZĐÀ-Ỹ]+(?:\s+[A-ZĐÀ-Ỹ]+)?|[IVXLCDM\d]+)[.\s]*(.*)?$',
    re.UNICODE | re.IGNORECASE
)

# Pattern khối ký duyệt / thông qua cuối văn bản (chỉ xuất hiện ở cuối văn bản luật)
SIGNATURE_PATTERN = re.compile(
    r'^(?:'
    r'(?:Bộ luật|Luật)\s+này\s+(?:đã\s+)?được\s+Quốc\s+hội\b.*|'
    r'CHỦ\s+TỊCH\s+QUỐC\s+HỘI\s*$|'
    r'TM\.\s*(?:QUỐC\s+HỘI|CHÍNH\s+PHỦ).*|'
    r'THỦ\s+TƯỚNG\s+CHÍNH\s+PHỦ\s*$|'
    r'Nơi\s+nhận\s*:|'
    r'\(Đã\s+ký\)|'
    r'[-_–—]{3,}'
    r')',
    re.UNICODE | re.IGNORECASE
)

# Pattern loại bỏ header / footer / số trang / watermark trong PDF & Word
PDF_NOISE_PATTERN = re.compile(
    r'^(?:'
    r'(\d+\s+)?CÔNG BÁO/Số.*|'
    r'HỆ THỐNG VĂN BẢN.*|'
    r'CƠ SỞ DỮ LIỆU QUỐC GIA.*|'
    r'VanBanGoc\.vn.*|'
    r'vbpl\.vn.*|'
    r'thuvienphapluat\.vn.*|'
    r'luatvietnam\.vn.*|'
    r'VĂN BẢN QUY PHẠM PHÁP LUẬT\s*$|'
    r'CHỦ TỊCH NƯỚC\s*-\s*QUỐC HỘI\s*$|'
    r'(?:Bộ luật|Luật)\s+số:?\s*\d+/\d+/QH\d+.*|'
    r'\(?(?:Tiếp theo|Xem tiếp)\s+Công báo.*?\)?:?\s*$|'
    r'(?:Bộ luật|Luật)\s+(?:Đất đai|Dân sự|Lao động|Thương mại|Doanh nghiệp|Nhà ở|Kinh doanh bất động sản)\s*$|'
    r'Trang\s+\d+|'
    r'\d+\s*/\s*\d+|'
    r'Page\s+\d+|'
    r'[–-]\s*\d+\s*[–-]'
    r')',
    re.UNICODE | re.IGNORECASE
)

# Số từ tối đa mỗi chunk trước khi tách theo Khoản
MAX_WORDS_PER_CHUNK = 600


# ─── Word Document Parser ───────────────────────────────────────────────────────

def extract_text_from_docx(docx_path: str) -> list[str]:
    """
    Đọc .docx và trả về list các đoạn text (paragraphs).
    Giữ nguyên cấu trúc từng đoạn để nhận biết Điều/Khoản.
    """
    try:
        import docx as python_docx
    except ImportError:
        print("❌ Cần cài: pip install python-docx")
        sys.exit(1)

    print(f"📖 Đang đọc Word document: {docx_path}")
    doc = python_docx.Document(docx_path)

    paragraphs = []
    for para in doc.paragraphs:
        text = para.text.strip()
        if text:
            paragraphs.append(text)

    # Cũng đọc trong các bảng (tables) nếu có
    for table in doc.tables:
        for row in table.rows:
            for cell in row.cells:
                for para in cell.paragraphs:
                    text = para.text.strip()
                    if text and text not in paragraphs:
                        paragraphs.append(text)

    print(f"   → Tổng số đoạn văn: {len(paragraphs):,}")
    return paragraphs


# ─── PDF Parser (hỗ trợ multi-part) ───────────────────────────────────────────

def extract_text_from_pdfs(pdf_paths: list[str]) -> list[str]:
    """
    Đọc 1 hoặc nhiều PDF (P1, P2...) và trả về list paragraphs.
    """
    try:
        import pdfplumber
    except ImportError:
        print("❌ Cần cài: pip install pdfplumber")
        sys.exit(1)

    all_lines = []
    for pdf_path in pdf_paths:
        print(f"📖 Đang đọc PDF: {pdf_path}")
        with pdfplumber.open(pdf_path) as pdf:
            total = len(pdf.pages)
            print(f"   → {total} trang")
            for i, page in enumerate(pdf.pages, 1):
                text = page.extract_text(x_tolerance=3, y_tolerance=3)
                if text:
                    for line in text.split("\n"):
                        line = line.strip()
                        if not line or re.match(r'^\d+$', line) or PDF_NOISE_PATTERN.match(line):
                            continue
                        all_lines.append(line)
                if i % 50 == 0:
                    print(f"   → {i}/{total} trang...")

    print(f"   → Tổng dòng text: {len(all_lines):,}")
    if len(all_lines) == 0:
        import os
        import shutil
        import subprocess
        import tempfile

        vision_script = Path(__file__).with_name("ocr_pdf_vision.swift")
        swift_bin = shutil.which("swift")
        if swift_bin and vision_script.exists():
            print("   ⚠️ PDF là bản scan ảnh. Đang thử OCR tiếng Việt bằng macOS Vision...")
            env = os.environ.copy()
            env.setdefault("CLANG_MODULE_CACHE_PATH", "/tmp/swift-cache")
            vision_ok = True
            vision_lines: list[str] = []
            for pdf_path in pdf_paths:
                proc = subprocess.run(
                    [swift_bin, str(vision_script), str(pdf_path)],
                    capture_output=True,
                    text=True,
                    env=env,
                    check=False,
                )
                if proc.stderr:
                    for err_line in proc.stderr.splitlines():
                        print(f"   {err_line}")
                if proc.returncode != 0:
                    vision_ok = False
                    break
                for line in (proc.stdout or "").splitlines():
                    line = line.strip()
                    if not line or re.match(r'^\d+$', line) or PDF_NOISE_PATTERN.match(line):
                        continue
                    vision_lines.append(line)
            if vision_ok and len(vision_lines) > 0:
                all_lines.extend(vision_lines)
                print(f"   → Tổng dòng text sau macOS Vision OCR: {len(all_lines):,}")
                return all_lines

        tesseract_bin = shutil.which("tesseract")
        has_vie_ocr = False
        if tesseract_bin:
            langs = subprocess.run(
                [tesseract_bin, "--list-langs"],
                capture_output=True,
                text=True,
                check=False,
            )
            has_vie_ocr = "vie" in (langs.stdout or "").splitlines()

        if tesseract_bin and has_vie_ocr:
            print("   ⚠️ PDF không có lớp văn bản (bản scan ảnh). Đang chạy OCR tiếng Việt (tesseract -l vie)...")
            with tempfile.TemporaryDirectory() as tmpdir:
                for pdf_path in pdf_paths:
                    with pdfplumber.open(pdf_path) as pdf:
                        total = len(pdf.pages)
                        for i, page in enumerate(pdf.pages, 1):
                            img_path = Path(tmpdir) / f"page_{i}.png"
                            page.to_image(resolution=200).original.save(img_path)
                            ocr = subprocess.run(
                                [tesseract_bin, str(img_path), "stdout", "-l", "vie"],
                                capture_output=True,
                                text=True,
                                check=False,
                            )
                            for line in (ocr.stdout or "").splitlines():
                                line = line.strip()
                                if not line or re.match(r'^\d+$', line) or PDF_NOISE_PATTERN.match(line):
                                    continue
                                all_lines.append(line)
                            if i % 20 == 0 or i == total:
                                print(f"   → OCR {i}/{total} trang...")
            print(f"   → Tổng dòng text sau OCR: {len(all_lines):,}")
        else:
            raise ValueError(
                "File PDF là bản scan ảnh (0 dòng text, không có lớp văn bản). "
                "Vui lòng tải bản Word (.doc/.docx) hoặc PDF có chữ (ví dụ từ vbpl.vn), "
                "hoặc cài đặt gói OCR tiếng Việt: `brew install tesseract-lang`."
            )

    return all_lines


# ─── Core Article Parser ───────────────────────────────────────────────────────

def unwrap_article_lines(raw_lines: list[str], base_title: str) -> tuple[list[str], str]:
    """
    Chuẩn hóa các dòng text trong một Điều từ PDF/DOCX:
    - Nối các dòng bị ngắt ngang do lề trang PDF thành câu/đoạn hoàn chỉnh.
    - Hoàn thiện tiêu đề Điều nếu tiêu đề bị ngắt sang dòng tiếp theo trước Khoản 1.
    - Giữ nguyên cấu trúc ngắt dòng chuẩn cho Điều, Khoản (1.), Điểm (a)), Gạch đầu dòng (-).
    """
    if not raw_lines:
        return [], base_title

    first_line = raw_lines[0]
    art_m = ARTICLE_PATTERN.match(first_line)
    if not art_m:
        return raw_lines, base_title

    art_num_str = art_m.group(2)
    initial_title = art_m.group(3).strip()
    title_parts = [initial_title] if initial_title else []

    # Kiểm tra xem Điều này có Khoản 1 (1. ...) hay không
    first_clause_idx = -1
    for i in range(1, len(raw_lines)):
        if CLAUSE_PATTERN.match(raw_lines[i].strip()):
            first_clause_idx = i
            break

    lead_in_lines: list[str] = []

    if first_clause_idx != -1:
        pre_clause = [l.strip() for l in raw_lines[1:first_clause_idx] if l.strip()]
        if pre_clause:
            if pre_clause[-1].endswith(":"):
                # Dòng cuối kết thúc bằng ":" là câu dẫn nhập vào các khoản
                leadin_start = 0
                if initial_title:
                    for k, l in enumerate(pre_clause):
                        if l and (l[0].islower() or title_parts[-1].endswith(",")):
                            title_parts.append(l)
                        else:
                            leadin_start = k
                            break
                lead_in_lines = pre_clause[leadin_start:]
            else:
                # Không có dấu ":" -> tất cả dòng trước Khoản 1 là phần tiếp theo của tiêu đề
                title_parts.extend(pre_clause)
        idx = first_clause_idx
    else:
        idx = 1

    full_title = " ".join(filter(None, title_parts)).strip() or base_title
    title_line = f"Điều {art_num_str}. {full_title}" if full_title else f"Điều {art_num_str}"

    body_blocks: list[str] = []
    if lead_in_lines:
        body_blocks.append(" ".join(lead_in_lines))

    current_block: list[str] = []

    def flush_block():
        if current_block:
            body_blocks.append(" ".join(current_block))
            current_block.clear()

    remaining_lines = raw_lines[idx:]

    for line in remaining_lines:
        line = line.strip()
        if not line:
            continue

        is_clause = bool(CLAUSE_PATTERN.match(line))
        is_point = bool(re.match(r'^[a-zđ]\)\s+', line, re.IGNORECASE))
        is_dash = bool(re.match(r'^[-–+]\s+', line))

        if is_clause or is_point or is_dash:
            flush_block()
            current_block.append(line)
        else:
            if not current_block:
                current_block.append(line)
            else:
                prev = current_block[-1]
                # Nếu dòng trước kết thúc bằng dấu chấm và dòng sau bắt đầu bằng chữ hoa,
                # thì coi như đoạn mới trong khoản (ví dụ đoạn "Đối với..." trong khoản 2)
                ends_period = bool(re.search(r'[\.:;]\s*$', prev)) and not bool(re.search(r'\b(TP|v\.v|năm)\.\s*$', prev, re.IGNORECASE))
                if ends_period and line[0].isupper() and not line[0].isdigit():
                    flush_block()
                    current_block.append(line)
                else:
                    current_block.append(line)

    flush_block()

    result_lines = [title_line] + body_blocks
    return result_lines, full_title


def parse_articles(lines: list[str]) -> tuple[list[dict], dict[str, str]]:
    """
    Tách danh sách dòng text thành list Article.
    Trả về (articles, chapter_map) — chapter_map[article_num] = chapter_context
    """
    articles = []
    chapter_map: dict[str, str] = {}
    current_article: Optional[dict] = None
    current_lines: list[str] = []
    current_chapter = ""
    current_section = ""
    current_subsection = ""
    pending_part_title = False
    pending_chapter_title = False
    pending_section_title = False
    pending_subsection_title = False

    def save_current_article():
        nonlocal current_article, current_lines
        if current_article is not None and current_lines:
            unwrapped_lines, clean_title = unwrap_article_lines(
                current_lines, current_article["article_title"]
            )
            current_article["article_title"] = clean_title
            current_article["raw_content"] = "\n".join(unwrapped_lines)
            articles.append(current_article)
            ctx_parts = []
            if current_chapter:
                ctx_parts.append(current_chapter)
            if current_section:
                ctx_parts.append(f"MỤC: {current_section}")
            if current_subsection:
                ctx_parts.append(f"TIỂU MỤC: {current_subsection}")
            chapter_map[current_article["article_number_str"]] = " | ".join(ctx_parts)
            current_article = None
            current_lines = []

    for line in lines:
        line = unicodedata.normalize("NFC", line).replace("\u00D0", "Đ").replace("\u00F0", "đ").strip()
        if not line:
            continue

        # Lọc bỏ số trang và running headers/footers trong PDF/Word
        if re.match(r'^\d+$', line) or PDF_NOISE_PATTERN.match(line):
            continue

        # Kết thúc văn bản (khối ký duyệt/thông qua)
        if SIGNATURE_PATTERN.match(line):
            save_current_article()
            continue

        # Cập nhật Phần (Part) — bỏ qua dòng Phần và dòng tiêu đề Phần ngay sau nó
        part_m = PART_PATTERN.match(line)
        if part_m:
            save_current_article()
            pending_part_title = not bool((part_m.group(1) or "").strip())
            continue

        if pending_part_title:
            pending_part_title = False
            if (
                not CHAPTER_PATTERN.match(line)
                and not SECTION_PATTERN.match(line)
                and not ARTICLE_PATTERN.match(line)
            ):
                continue

        # Cập nhật Chương
        chap_m = CHAPTER_PATTERN.match(line)
        if chap_m:
            save_current_article()
            num = chap_m.group(2)
            title = (chap_m.group(3) or "").strip()
            current_section = ""
            current_subsection = ""
            pending_section_title = False
            pending_subsection_title = False
            if title:
                current_chapter = f"{num} - {title}"
                pending_chapter_title = False
            else:
                current_chapter = num
                pending_chapter_title = True
            continue

        # Nếu dòng trước là Chương X và tên chương nằm ở dòng tiếp theo
        if pending_chapter_title:
            if not ARTICLE_PATTERN.match(line) and not SECTION_PATTERN.match(line):
                current_chapter = f"{current_chapter} - {line}"
                pending_chapter_title = False
                continue
            pending_chapter_title = False

        # Cập nhật Mục / Tiểu mục (Section / Subsection)
        sec_m = SECTION_PATTERN.match(line)
        if sec_m:
            save_current_article()
            sec_kind = sec_m.group(1).strip().lower()
            sec_num = sec_m.group(2).strip()
            sec_title = (sec_m.group(3) or "").strip()
            if sec_kind.startswith("mục"):
                current_subsection = ""
                pending_subsection_title = False
                if sec_title:
                    current_section = f"{sec_num} - {sec_title}"
                    pending_section_title = False
                else:
                    current_section = sec_num
                    pending_section_title = True
            elif sec_kind.startswith("tiểu mục"):
                if sec_title:
                    current_subsection = f"{sec_num} - {sec_title}"
                    pending_subsection_title = False
                else:
                    current_subsection = sec_num
                    pending_subsection_title = True
            continue

        # Nếu dòng trước là Mục X và tên mục nằm ở dòng tiếp theo
        if pending_section_title:
            if not ARTICLE_PATTERN.match(line) and not SECTION_PATTERN.match(line) and not CHAPTER_PATTERN.match(line):
                current_section = f"{current_section} - {line}"
                pending_section_title = False
                continue
            pending_section_title = False

        # Nếu dòng trước là Tiểu mục X và tên tiểu mục nằm ở dòng tiếp theo
        if pending_subsection_title:
            if not ARTICLE_PATTERN.match(line) and not SECTION_PATTERN.match(line) and not CHAPTER_PATTERN.match(line):
                current_subsection = f"{current_subsection} - {line}"
                pending_subsection_title = False
                continue
            pending_subsection_title = False

        # Nhận biết Điều mới
        art_m = ARTICLE_PATTERN.match(line)
        if art_m:
            save_current_article()

            full_num_str = art_m.group(2)   # "468", "1a"
            title = art_m.group(3).strip()

            try:
                article_num = int(re.sub(r'[a-zđ]+$', '', full_num_str))
            except ValueError:
                article_num = 0

            current_article = {
                "article_number": article_num,
                "article_number_str": full_num_str,
                "article_title": title,
                "raw_content": ""
            }
            current_lines = [line]

        elif current_article is not None:
            # Tránh thu thập quá nhiều (header/watermark)
            if len(current_lines) < 1000:
                current_lines.append(line)

    # Lưu điều cuối
    save_current_article()

    return articles, chapter_map


# ─── Chunking ──────────────────────────────────────────────────────────────────

def calculate_clause_sort_order(clause_code: str | int) -> float:
    """
    Tính sort_order cho khoản:
    '5' -> 5.0
    '5a' -> 5.1
    '5b' -> 5.2
    '35' -> 35.0
    """
    code_str = str(clause_code).strip()
    m = re.match(r'^(\d+)([a-zđ]?)$', code_str, re.IGNORECASE)
    if not m:
        try:
            return float(code_str)
        except ValueError:
            return 0.0
    base = float(m.group(1))
    sub = m.group(2)
    if not sub:
        return base
    offset = (ord(sub.lower()) - ord('a') + 1) * 0.1
    return round(base + offset, 2)


def split_into_chunks(article: dict, chapter_context: str, doc_title: str) -> list[dict]:
    """Chuyển 1 Article → 1 hoặc nhiều chunks (luôn tách theo Khoản nếu Điều có Khoản)."""
    raw = article["raw_content"]
    article_num = article["article_number"]
    article_title = article["article_title"]

    # Xây context prefix dùng cho các chunk pháp luật.
    base_prefix = f"[VĂN BẢN: {doc_title}"
    if chapter_context:
        base_prefix += f" | CHƯƠNG: {chapter_context}"
    base_prefix += f" | ĐIỀU: {article_num} - {article_title}]"

    # Luôn ưu tiên tách theo Khoản (kể cả Điều ngắn) để Patch Engine cập nhật chuẩn từng Khoản
    clauses = _split_by_clause(raw)
    if clauses:
        chunks = []
        for clause_num, clause_text in clauses:
            clause_text = clause_text.strip()
            if not clause_text:
                continue
            if clause_num is None:
                chunks.append({
                    "articleNumber": article_num,
                    "articleTitle": article_title,
                    "sortOrder": 0.0,
                    "content": clause_text,
                    "contextPrefix": f"{base_prefix} | LỜI DẪN",
                })
            else:
                chunks.append({
                    "articleNumber": article_num,
                    "articleTitle": article_title,
                    "clauseNumber": clause_num,
                    "sortOrder": calculate_clause_sort_order(clause_num),
                    "content": clause_text,
                    "contextPrefix": f"{base_prefix} | KHOẢN: {clause_num}",
                })
        if chunks:
            return chunks

    # Điều không có Khoản (đoạn đơn)
    word_count = len(raw.split())
    if word_count <= MAX_WORDS_PER_CHUNK:
        return [{
            "articleNumber": article_num,
            "articleTitle": article_title,
            "sortOrder": 0.0,
            "content": raw,
            "contextPrefix": base_prefix,
        }]

    truncated = " ".join(raw.split()[:MAX_WORDS_PER_CHUNK])
    return [{
        "articleNumber": article_num,
        "articleTitle": article_title,
        "sortOrder": 0.0,
        "content": truncated + "...",
        "contextPrefix": base_prefix,
    }]


def _split_by_clause(text: str) -> list[tuple[Optional[str], str]]:
    """
    Tách nội dung điều theo Khoản (1., 2., 3., 5a., 35....).
    Đảm bảo:
    - Nhận diện đúng số Khoản pháp lý kể cả các khoản bổ sung xen kẽ như 5a, 5b...
    - Nếu có câu dẫn chung trước Khoản 1 (sau khi bỏ tiêu đề Điều X.), tách thành chunk riêng
      với clauseNumber = None (sortOrder = 0.0) để không bị dính vào Khoản 1.
    - Bỏ qua các số thứ tự con nằm trong trích dẫn ngoặc kép (như Điều 219 trích Điều 54).
    """
    lines = text.split("\n")
    header_lines: list[str] = []
    clauses: list[tuple[str, list[str]]] = []
    expected_clause = 1
    in_quote = False

    for line in lines:
        stripped = line.strip()
        if not stripped:
            continue

        m = CLAUSE_PATTERN.match(stripped)
        if not in_quote and m:
            full_clause_match = m.group(1)
            num_match = re.match(r'^(\d+)', full_clause_match)
            sub_letter = m.group(2)
            base_num = int(num_match.group(1)) if num_match else None

            # Khoản bình thường (1, 2, 3...)
            if not sub_letter and base_num == expected_clause:
                clause_str = str(base_num)
                clauses.append((clause_str, [stripped]))
                expected_clause += 1
            # Khoản bổ sung xen kẽ (ví dụ 5a sau khi đã qua khoản 5, đang chờ 6)
            elif sub_letter and base_num is not None and (base_num == expected_clause - 1 or base_num == expected_clause):
                clause_str = full_clause_match.lower()
                clauses.append((clause_str, [stripped]))
                # Không tăng expected_clause vì vẫn cần đón nhận khoản số nguyên kế tiếp
            elif clauses:
                clauses[-1][1].append(stripped)
            else:
                header_lines.append(stripped)
        elif clauses:
            clauses[-1][1].append(stripped)
        else:
            header_lines.append(stripped)

        # Track dấu ngoặc kép để tránh bắt nhầm số thứ tự trong nội dung trích dẫn
        for ch in stripped:
            if ch in ('“',):
                in_quote = True
            elif ch in ('”',):
                in_quote = False
            elif ch == '"':
                in_quote = not in_quote

    if not clauses:
        return []

    # Loại bỏ dòng tiêu đề "Điều X. ..." khỏi header_lines để tránh lặp lại tên Điều
    # (chỉ giữ lại câu dẫn nhập thực sự như "Trong Luật này, các từ ngữ dưới đây được hiểu như sau:")
    intro_lines = [h for h in header_lines if not ARTICLE_PATTERN.match(h)]

    result: list[tuple[Optional[str], str]] = []
    if intro_lines:
        result.append((None, "\n".join(intro_lines)))
    for cnum, clines in clauses:
        result.append((cnum, "\n".join(clines)))
    return result


# ─── Main Pipeline ─────────────────────────────────────────────────────────────

def run_pipeline(
    input_files: list[str],
    doc_id: str,
    doc_title: str,
    code_number: str,
    document_type: str,
    issuing_authority: str,
    issued_date: str,
    effective_date: str,
    official_source_url: str,
    status: str = "ACTIVE",
) -> dict:
    """Full pipeline: file(s) -> normalized parsed-document JSON."""

    # Xác định định dạng
    first_ext = Path(input_files[0]).suffix.lower()

    if first_ext in (".docx",):
        lines = extract_text_from_docx(input_files[0])
    elif first_ext == ".doc":
        print("⚠️  File .doc (binary format) cần convert sang .docx trước!")
        print("   Chạy: soffice --headless --convert-to docx " + input_files[0])
        print("   Hoặc mở bằng Word/LibreOffice và Save As .docx")
        sys.exit(1)
    elif first_ext == ".pdf":
        lines = extract_text_from_pdfs(input_files)
    else:
        print(f"❌ Không hỗ trợ định dạng: {first_ext}")
        print("   Hỗ trợ: .docx, .pdf")
        sys.exit(1)

    # Parse
    print("🔍 Đang tách Điều/Khoản...")
    articles, chapter_map = parse_articles(lines)
    print(f"   → Tìm thấy {len(articles)} điều luật")

    # Chunking
    all_chunks = []
    for article in articles:
        chapter = chapter_map.get(article["article_number_str"], "")
        chunks = split_into_chunks(article, chapter, doc_title)
        all_chunks.extend(chunks)

    print(f"   → Tạo {len(all_chunks)} chunks")

    return {
        "id": doc_id,
        "title": doc_title,
        "codeNumber": code_number,
        "documentType": document_type,
        "issuingAuthority": issuing_authority,
        "issuedDate": issued_date,
        "effectiveDate": effective_date,
        "status": status,
        "officialSourceUrl": official_source_url,
        "chunks": all_chunks,
    }


# ─── CLI ───────────────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(
        description="Parse .docx / .pdf văn bản luật Việt Nam thành JSON trung gian",
        epilog="""
Ví dụ với file .docx (tốt nhất):
  python3 scripts/parse_law_doc.py ~/Downloads/blds.docx \\
    --id blds-2015 --title "Bộ luật Dân sự 2015" \\
    --code 91/2015/QH13 --type BO_LUAT \\
    --issued 2015-11-24 --effective 2017-01-01 \\
    --output scripts/data/blds_2015.json

Ví dụ với 2 file PDF (P1 + P2):
  python3 scripts/parse_law_doc.py P1.pdf P2.pdf \\
    --id blds-2015 --title "Bộ luật Dân sự 2015" \\
    --output scripts/data/blds_2015.json
        """
    )
    parser.add_argument("files", nargs="+", help="File .docx hoặc .pdf (có thể nhiều file P1, P2...)")
    parser.add_argument("--id", default="", help="Document ID (vd: blds-2015)")
    parser.add_argument("--title", default="", help="Tên đầy đủ văn bản")
    parser.add_argument("--code", default="", help="Số hiệu (vd: 91/2015/QH13)")
    parser.add_argument("--type", default="LUAT",
                        choices=["BO_LUAT", "LUAT", "NGHI_DINH", "THONG_TU", "AN_LE"])
    parser.add_argument("--authority", default="QUOC_HOI",
                        choices=["QUOC_HOI", "CHINH_PHU", "TOA_AN_TOI_CAO", "BO_TU_PHAP"])
    parser.add_argument("--issued", default="2024-01-01")
    parser.add_argument("--effective", default="2024-01-01")
    parser.add_argument("--url", default="https://vbpl.vn")
    parser.add_argument("--status", default="ACTIVE",
                        choices=["ACTIVE", "EXPIRED", "AMENDED"])
    parser.add_argument("--output", default="", help="Lưu JSON ra file")
    parser.add_argument("--preview", type=int, default=0,
                        help="Chỉ in N điều đầu để kiểm tra parser")

    args = parser.parse_args()

    # Tự suy ra ID/title từ tên file đầu tiên nếu chưa đặt
    first_file = Path(args.files[0])
    doc_id = args.id or first_file.stem.lower().replace(" ", "-").replace("_", "-")
    doc_title = args.title or first_file.stem.replace("_", " ").title()

    print(f"\n⚖️  Legal-Mind Doc Parser")
    print(f"{'─'*50}")
    print(f"Input:    {', '.join(args.files)}")
    print(f"Doc ID:   {doc_id}")
    print(f"Loại:     {args.type}")
    print(f"{'─'*50}\n")

    seed_doc = run_pipeline(
        input_files=args.files,
        doc_id=doc_id,
        doc_title=doc_title,
        code_number=args.code,
        document_type=args.type,
        issuing_authority=args.authority,
        issued_date=args.issued,
        effective_date=args.effective,
        official_source_url=args.url,
        status=args.status,
    )

    # Preview mode
    if args.preview > 0:
        print(f"\n📋 Preview {args.preview} chunks đầu tiên:\n")
        for i, chunk in enumerate(seed_doc["chunks"][:args.preview], 1):
            print(f"  [{i}] Điều {chunk['articleNumber']} — {chunk['articleTitle']}")
            print(f"      Prefix : {chunk['contextPrefix']}")
            print(f"      Nội dung ({len(chunk['content'].split())} từ):")
            print(f"      {chunk['content'][:200]}...")
            print()
        return

    # Lưu hoặc in
    output_str = json.dumps(seed_doc, ensure_ascii=False, indent=2)
    if args.output:
        Path(args.output).parent.mkdir(parents=True, exist_ok=True)
        Path(args.output).write_text(output_str, encoding="utf-8")
        print(f"\n✅ Đã lưu: {args.output}")
    else:
        print(output_str)

    # Thống kê
    total_words = sum(len(c["content"].split()) for c in seed_doc["chunks"])
    avg_words = total_words / max(len(seed_doc["chunks"]), 1)
    print(f"\n📊 Thống kê:")
    print(f"   Tổng chunks : {len(seed_doc['chunks'])}")
    print(f"   Tổng từ     : {total_words:,}")
    print(f"   TB từ/chunk : {avg_words:.0f}")
    print("\nĐể nạp dữ liệu, khai báo file nguồn trong scripts/laws_config.yaml rồi chạy:")
    print("   pnpm rag:ingest")


if __name__ == "__main__":
    main()
