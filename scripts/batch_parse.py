#!/usr/bin/env python3
"""Parse configured legal sources into one JSON file per law."""

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any

import yaml

try:
    from parse_amendment_doc import (
        NON_PATCH_ARTICLE_TITLE,
        _resolve_target_for_patch,
        extract_amendment_patches,
        run_amendment_pipeline,
    )
    from parse_law_doc import run_pipeline
except ImportError:
    from scripts.parse_amendment_doc import (
        NON_PATCH_ARTICLE_TITLE,
        _resolve_target_for_patch,
        extract_amendment_patches,
        run_amendment_pipeline,
    )
    from scripts.parse_law_doc import run_pipeline


ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG = ROOT_DIR / "scripts" / "laws_config.yaml"
DEFAULT_OUTPUT_DIR = ROOT_DIR / "scripts" / "data"
SUPPORTED_TYPES = {"BO_LUAT", "LUAT", "NGHI_DINH", "THONG_TU", "AN_LE"}
SUPPORTED_AUTHORITIES = {"QUOC_HOI", "CHINH_PHU", "TOA_AN_TOI_CAO", "BO_TU_PHAP"}


def fail(message: str) -> None:
    raise ValueError(message)


def validate_manifest(data: Any) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    if not isinstance(data, dict):
        fail("Manifest root must be a YAML object.")
    if data.get("configVersion") != 1:
        fail("configVersion must be 1.")

    collections = data.get("collections")
    laws = data.get("laws")
    if not isinstance(collections, list) or not isinstance(laws, list):
        fail("Manifest must define collections and laws as lists.")

    collection_ids: set[str] = set()
    for collection in collections:
        if not isinstance(collection, dict) or not collection.get("id"):
            fail("Each collection must be an object with a non-empty id.")
        collection_id = collection["id"]
        if collection_id in collection_ids:
            fail(f"Duplicate collection id: {collection_id}")
        if not collection.get("name"):
            fail(f"Collection {collection_id} is missing name.")
        collection_ids.add(collection_id)

    law_ids: set[str] = set()
    required_fields = (
        "id", "title", "code", "type", "authority", "issuedDate",
        "effectiveDate", "status", "officialUrl", "collections", "sources",
    )
    for law in laws:
        if not isinstance(law, dict):
            fail("Each law entry must be an object.")
        missing = [field for field in required_fields if field not in law]
        if missing:
            fail(f"Law entry is missing fields: {', '.join(missing)}")

        law_id = law["id"]
        if not isinstance(law_id, str) or not law_id.strip() or "/" in law_id or "\\" in law_id:
            fail("Each law must have a non-empty string id.")
        if law_id in law_ids:
            fail(f"Duplicate law id: {law_id}")
        law_ids.add(law_id)

        if law["type"] not in SUPPORTED_TYPES:
            fail(f"Law {law_id} has unsupported type: {law['type']}")
        if law["authority"] not in SUPPORTED_AUTHORITIES:
            fail(f"Law {law_id} has unsupported authority: {law['authority']}")
        if not isinstance(law["collections"], list) or not law["collections"]:
            fail(f"Law {law_id} must belong to at least one collection.")
        unknown_collections = set(law["collections"]) - collection_ids
        if unknown_collections:
            fail(f"Law {law_id} references unknown collections: {', '.join(sorted(unknown_collections))}")
        if not isinstance(law["sources"], list) or not law["sources"]:
            fail(f"Law {law_id} must define at least one source.")

    for law in laws:
        amends_val = law.get("amends")
        if amends_val is not None:
            if isinstance(amends_val, str):
                if not amends_val.strip():
                    fail(f"Law {law['id']} has invalid amends target.")
                if amends_val == law["id"]:
                    fail(f"Law {law['id']} cannot amend itself.")
                if amends_val not in law_ids:
                    fail(f"Law {law['id']} amends unknown law id: {amends_val}")
            elif isinstance(amends_val, list) and amends_val:
                for entry in amends_val:
                    if not isinstance(entry, dict) or not isinstance(entry.get("targetId"), str) or not entry["targetId"].strip():
                        fail(f"Law {law['id']} has invalid amends entry; expected {{targetId, match/article}}.")
                    t_id = entry["targetId"]
                    if t_id == law["id"]:
                        fail(f"Law {law['id']} cannot amend itself.")
                    if t_id not in law_ids:
                        fail(f"Law {law['id']} amends unknown law id: {t_id}")
                    if not entry.get("match") and entry.get("article") is None:
                        fail(f"Law {law['id']} amends entry for {t_id} must define 'match' or 'article'.")
            else:
                fail(f"Law {law['id']} amends must be a law id string or non-empty list.")

    return laws, collections


def resolve_sources(law: dict[str, Any]) -> list[Path]:
    sources = law["sources"]
    paths: list[Path] = []
    parts: list[int] = []

    for source in sources:
        if not isinstance(source, dict) or not isinstance(source.get("path"), str):
            fail(f"Law {law['id']} has a source without a string path.")
        source_path = source["path"].strip()
        if not source_path:
            fail(f"Law {law['id']} has an empty source path; fill it in laws_config.yaml.")
        path = Path(source_path).expanduser()
        if not path.is_absolute():
            path = ROOT_DIR / path
        if not path.is_file():
            fail(f"Source file for {law['id']} does not exist: {path}")
        paths.append(path)

        part = source.get("part")
        if part is not None:
            if not isinstance(part, int) or part < 1:
                fail(f"Source part for {law['id']} must be a positive integer.")
            parts.append(part)

    if len(paths) > 1:
        if len(parts) != len(paths):
            fail(f"Law {law['id']} has multiple sources; add part to every source.")
        if len(set(parts)) != len(parts):
            fail(f"Law {law['id']} has duplicate source part numbers.")
        paths = [path for _, path in sorted(zip(parts, paths))]

    extensions = {path.suffix.lower() for path in paths}
    if len(extensions) != 1:
        fail(f"Law {law['id']} mixes source formats; use a single format per law.")
    extension = next(iter(extensions))
    if extension == ".docx" and len(paths) > 1:
        fail(f"Law {law['id']} has multiple DOCX sources; merge them before parsing.")
    if extension not in {".docx", ".pdf"}:
        fail(f"Law {law['id']} has unsupported source format {extension}; use DOCX or PDF.")

    return paths


def _extract_base_law_name(title: str) -> str:
    """Chuẩn hóa tên luật gốc bằng cách bỏ phần 'số ...' hoặc năm ở cuối tiêu đề."""
    name = title.strip()
    name = re.sub(r'\s+số\s+[\w/\-]+$', '', name, flags=re.IGNORECASE | re.UNICODE).strip()
    name = re.sub(r'\s+(?:năm\s+)?\d{4}$', '', name, flags=re.IGNORECASE | re.UNICODE).strip()
    return name


def auto_detect_embedded_patches(
    parsed: dict[str, Any],
    law: dict[str, Any],
    laws_by_id: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Tự động quét các Điều khoản thi hành / Hiệu lực thi hành hoặc Điều sửa đổi trong một văn bản gốc độc lập
    (VD: Khoản 3 Điều 112 Luật 05/2017/QH14) để phát hiện lệnh bãi bỏ/sửa đổi liên quan tới các luật khác đã khai báo.
    """
    chunks = parsed.get("chunks") or []
    if not chunks:
        return []

    candidate_lines: list[str] = []
    seen_articles: set[int] = set()
    for chunk in chunks:
        art_num = chunk.get("articleNumber")
        art_title = (chunk.get("articleTitle") or "").strip()
        is_candidate = bool(
            NON_PATCH_ARTICLE_TITLE.match(art_title)
            or re.match(r'^Sửa\s+đổi,\s*bổ\s+sung\b', art_title, re.IGNORECASE | re.UNICODE)
        )
        if not is_candidate:
            continue
        if art_num not in seen_articles:
            seen_articles.add(art_num)
            candidate_lines.append(f"Điều {art_num}. {art_title}")
        for line in (chunk.get("content") or "").splitlines():
            stripped = line.replace("\u00D0", "Đ").replace("\u00F0", "đ").strip()
            if stripped and not re.match(r'^Điều\s+\d+[a-zđ]?\.', stripped, re.IGNORECASE | re.UNICODE):
                candidate_lines.append(stripped)

    if not candidate_lines:
        return []

    raw_patches = extract_amendment_patches(
        lines=candidate_lines,
        code_number=law["code"],
        effective_date=law["effectiveDate"],
    )
    if not raw_patches:
        return []

    source_issued = (law.get("issuedDate") or "").strip()
    amends_targets: list[dict[str, Any]] = []
    for other_id, other_law in laws_by_id.items():
        if other_id == law["id"] or other_law.get("amends"):
            continue
        other_issued = (other_law.get("issuedDate") or "").strip()
        if source_issued and other_issued and other_issued > source_issued:
            # Một văn bản ban hành trước không thể sửa đổi/bãi bỏ văn bản ban hành sau
            continue
        other_code = (other_law.get("code") or "").strip()
        other_year = other_issued[:4] if len(other_issued) >= 4 else ""
        base_title = _extract_base_law_name(other_law["title"])
        if base_title:
            amends_targets.append({"targetId": other_id, "match": base_title, "code": other_code, "issuedYear": other_year})
        if other_code:
            amends_targets.append({"targetId": other_id, "match": other_code, "code": other_code, "issuedYear": other_year})

    matched_patches: list[dict[str, Any]] = []
    for patch in raw_patches:
        target_id = _resolve_target_for_patch(patch, amends_targets)
        if target_id:
            patch["targetDocumentId"] = target_id
            matched_patches.append(patch)

    return matched_patches


def _build_known_targets(laws_by_id: dict[str, dict[str, Any]], exclude_id: str, primary_id: str = "") -> list[dict[str, Any]]:
    """Tạo danh sách targetId + từ khóa tên/số hiệu từ tất cả văn bản gốc trong manifest."""
    targets: list[dict[str, Any]] = []
    ordered_ids = ([primary_id] if primary_id else []) + [i for i in laws_by_id if i != primary_id]
    for other_id in ordered_ids:
        other_law = laws_by_id.get(other_id)
        if not other_law or other_id == exclude_id or other_law.get("amends"):
            continue
        other_code = (other_law.get("code") or "").strip()
        other_issued = (other_law.get("issuedDate") or "").strip()
        other_year = other_issued[:4] if len(other_issued) >= 4 else ""
        base_title = _extract_base_law_name(other_law["title"])
        if base_title:
            targets.append({"targetId": other_id, "match": base_title, "code": other_code, "issuedYear": other_year})
        if other_code:
            targets.append({"targetId": other_id, "match": other_code, "code": other_code, "issuedYear": other_year})
    return targets


def parse_law(
    law: dict[str, Any],
    output_dir: Path,
    parser_profile: str,
    laws_by_id: dict[str, dict[str, Any]],
) -> Path:
    source_paths = resolve_sources(law)
    amends_val = law.get("amends")
    fingerprint = hashlib.sha256()
    fingerprint.update(parser_profile.encode("utf-8"))
    fingerprint.update(Path(__file__).with_name("parse_law_doc.py").read_bytes())
    if amends_val:
        fingerprint.update(Path(__file__).with_name("parse_amendment_doc.py").read_bytes())
        fingerprint.update(json.dumps(amends_val, sort_keys=True, ensure_ascii=False).encode("utf-8"))
        if isinstance(amends_val, str):
            known_targets_for_hash = _build_known_targets(laws_by_id, exclude_id=law["id"], primary_id=amends_val)
            fingerprint.update(json.dumps(known_targets_for_hash, sort_keys=True, ensure_ascii=False).encode("utf-8"))
    fingerprint.update(law["title"].encode("utf-8"))
    fingerprint.update(law["code"].encode("utf-8"))
    for source_path in source_paths:
        fingerprint.update(source_path.name.encode("utf-8"))
        fingerprint.update(source_path.read_bytes())

    source_hash = fingerprint.hexdigest()
    output_dir.mkdir(parents=True, exist_ok=True)
    output_path = output_dir / f"{law['id']}.json"

    if output_path.is_file():
        try:
            existing = json.loads(output_path.read_text(encoding="utf-8"))
            if isinstance(existing, dict) and existing.get("sourceHash") == source_hash:
                # Update lightweight manifest metadata without re-parsing PDF/DOCX
                existing["collections"] = law["collections"]
                existing["status"] = law["status"]
                existing["issuedDate"] = law["issuedDate"]
                existing["effectiveDate"] = law["effectiveDate"]
                existing["officialSourceUrl"] = law["officialUrl"]
                if not amends_val:
                    embedded = auto_detect_embedded_patches(existing, law, laws_by_id)
                    if embedded:
                        existing["embeddedPatches"] = embedded
                    else:
                        existing.pop("embeddedPatches", None)
                output_path.write_text(json.dumps(existing, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                print(f"Cached (source unchanged) -> reusing {output_path.name}")
                return output_path
        except (OSError, json.JSONDecodeError):
            pass

    if amends_val:
        if isinstance(amends_val, list):
            parsed = run_amendment_pipeline(
                input_files=[str(path) for path in source_paths],
                doc_id=law["id"],
                doc_title=law["title"],
                code_number=law["code"],
                amends_targets=amends_val,
                document_type=law["type"],
                issuing_authority=law["authority"],
                issued_date=law["issuedDate"],
                effective_date=law["effectiveDate"],
                official_source_url=law["officialUrl"],
            )
        else:
            target_law = laws_by_id.get(amends_val, {})
            known_targets = _build_known_targets(laws_by_id, exclude_id=law["id"], primary_id=amends_val)
            parsed = run_amendment_pipeline(
                input_files=[str(path) for path in source_paths],
                doc_id=law["id"],
                doc_title=law["title"],
                code_number=law["code"],
                target_doc_id=amends_val,
                target_doc_title=target_law.get("title", ""),
                known_targets=known_targets,
                document_type=law["type"],
                issuing_authority=law["authority"],
                issued_date=law["issuedDate"],
                effective_date=law["effectiveDate"],
                official_source_url=law["officialUrl"],
            )
        parsed["status"] = law["status"]
    else:
        parsed = run_pipeline(
            input_files=[str(path) for path in source_paths],
            doc_id=law["id"],
            doc_title=law["title"],
            code_number=law["code"],
            document_type=law["type"],
            issuing_authority=law["authority"],
            issued_date=law["issuedDate"],
            effective_date=law["effectiveDate"],
            official_source_url=law["officialUrl"],
            status=law["status"],
        )
    parsed["collections"] = law["collections"]
    parsed["sourceHash"] = fingerprint.hexdigest()

    if not amends_val:
        embedded = auto_detect_embedded_patches(parsed, law, laws_by_id)
        if embedded:
            parsed["embeddedPatches"] = embedded
            targets_str = ", ".join(sorted({p["targetDocumentId"] for p in embedded}))
            print(f"   → Tự động phát hiện {len(embedded)} điều khoản sửa đổi/bãi bỏ liên quan tới: [{targets_str}]")

    if amends_val:
        if not parsed.get("patches"):
            raise ValueError(
                f"Không tách được điều khoản sửa đổi (patch) nào từ file nguồn của {law['id']}."
            )
    elif not parsed.get("chunks"):
        raise ValueError(
            f"Không tách được Điều/Khoản nào từ file nguồn của {law['id']}. "
            "Hãy kiểm tra lại file có đúng định dạng văn bản luật (.docx hoặc PDF có chữ) không."
        )

    output_dir.mkdir(parents=True, exist_ok=True)
    output_path = output_dir / f"{law['id']}.json"
    output_path.write_text(json.dumps(parsed, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return output_path


def has_unconfigured_sources(law: dict[str, Any]) -> bool:
    paths = [source.get("path", "").strip() for source in law["sources"]]
    if all(not path for path in paths):
        return True
    if any(not path for path in paths):
        fail(f"Law {law['id']} mixes configured and empty source paths.")
    return False


def _law_references_targets(law: dict[str, Any], target_ids: set[str], output_dir: Path) -> bool:
    """Kiểm tra xem một văn bản khác có sửa đổi/bãi bỏ bất kỳ ID nào trong target_ids không."""
    amends_val = law.get("amends")
    if isinstance(amends_val, str) and amends_val in target_ids:
        return True
    if isinstance(amends_val, list) and any(
        isinstance(entry, dict) and entry.get("targetId") in target_ids for entry in amends_val
    ):
        return True

    # Kiểm tra nhanh trong JSON cache xem văn bản sửa đổi hoặc văn bản độc lập có patch trỏ tới target_ids không
    cached_path = output_dir / f"{law['id']}.json"
    if cached_path.is_file():
        try:
            cached = json.loads(cached_path.read_text(encoding="utf-8"))
            if not amends_val:
                for patch in cached.get("embeddedPatches") or []:
                    if patch.get("targetDocumentId") in target_ids:
                        return True
            else:
                if any(t_id in target_ids for t_id in (cached.get("targetDocumentIds") or [])):
                    return True
                for patch in cached.get("patches") or []:
                    if patch.get("targetDocumentId") in target_ids:
                        return True
        except (OSError, json.JSONDecodeError):
            pass
    return False


def main() -> int:
    parser = argparse.ArgumentParser(description="Parse laws listed in laws_config.yaml into JSON files.")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG, help="Path to YAML manifest.")
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR, help="Directory for parsed JSON.")
    parser.add_argument("--law", action="append", dest="law_ids", help="Law ID to parse; may be repeated.")
    args = parser.parse_args()

    config_path = args.config.expanduser()
    if not config_path.is_absolute():
        config_path = Path.cwd() / config_path
    output_dir = args.output_dir.expanduser()
    if not output_dir.is_absolute():
        output_dir = Path.cwd() / output_dir

    try:
        with config_path.open(encoding="utf-8") as config_file:
            manifest = yaml.safe_load(config_file)
        laws, collections = validate_manifest(manifest)
        laws_by_id = {law["id"]: law for law in laws}

        if args.law_ids:
            requested_ids = set(args.law_ids)
            known_ids = {law["id"] for law in laws}
            unknown_ids = requested_ids - known_ids
            if unknown_ids:
                fail(f"Unknown law IDs: {', '.join(sorted(unknown_ids))}")
            # Tự động kéo theo các văn bản sửa đổi hoặc văn bản độc lập có patches liên quan tới requested_ids
            expanded_ids = set(requested_ids)
            parser_profile = manifest.get("defaults", {}).get("parserProfile", "vietnamese-legal-v1")
            for law in laws:
                if law["id"] not in expanded_ids and not has_unconfigured_sources(law):
                    # Làm mới nhanh embeddedPatches trên JSON cache nếu có luật mới được thêm
                    if not law.get("amends"):
                        cached_path = output_dir / f"{law['id']}.json"
                        if cached_path.is_file():
                            try:
                                cached = json.loads(cached_path.read_text(encoding="utf-8"))
                                embedded = auto_detect_embedded_patches(cached, law, laws_by_id)
                                if embedded:
                                    cached["embeddedPatches"] = embedded
                                    cached_path.write_text(
                                        json.dumps(cached, ensure_ascii=False, indent=2) + "\n",
                                        encoding="utf-8",
                                    )
                            except (OSError, json.JSONDecodeError):
                                pass
                    elif isinstance(law.get("amends"), str):
                        # Nếu là văn bản sửa đổi 1 luật, làm mới nhanh cache để nhận diện thêm luật đích mới nếu có
                        try:
                            parse_law(law, output_dir, parser_profile, laws_by_id)
                        except Exception:
                            pass
                    if _law_references_targets(law, requested_ids, output_dir):
                        expanded_ids.add(law["id"])
            laws = [law for law in laws if law["id"] in expanded_ids]

        output_dir.mkdir(parents=True, exist_ok=True)
        handoff_path = output_dir / "ingest-manifest.json"
        handoff_path.unlink(missing_ok=True)

        parsed_count = 0
        skipped_count = 0
        failures = 0
        parsed_ids: list[str] = []
        parsed_amendment_items: list[tuple[str, str]] = []
        parser_profile = manifest.get("defaults", {}).get("parserProfile", "vietnamese-legal-v1")
        for law in laws:
            if has_unconfigured_sources(law):
                skipped_count += 1
                print(f"\nSkipping {law['id']} — {law['title']}: no source path configured.")
                continue

            print(f"\nParsing {law['id']} — {law['title']}")
            try:
                output_path = parse_law(law, output_dir, parser_profile, laws_by_id)
                print(f"Created {output_path.relative_to(ROOT_DIR) if output_path.is_relative_to(ROOT_DIR) else output_path}")
                parsed_count += 1
                if law.get("amends"):
                    parsed_amendment_items.append((str(law.get("effectiveDate", "")), law["id"]))
                else:
                    parsed_ids.append(law["id"])
            except Exception as error:
                failures += 1
                print(f"ERROR {law['id']}: {error}", file=sys.stderr)

        parsed_amendment_ids = [
            law_id for _, law_id in sorted(parsed_amendment_items, key=lambda item: item[0])
        ]

        print(
            f"\nBatch complete: {parsed_count} parsed, "
            f"{skipped_count} skipped, {failures} failed."
        )
        if failures == 0:
            handoff = {
                "configVersion": manifest["configVersion"],
                "collections": collections,
                "lawIds": parsed_ids,
                "amendmentIds": parsed_amendment_ids,
            }
            handoff_path.write_text(
                json.dumps(handoff, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
        return 1 if failures else 0
    except (OSError, yaml.YAMLError, ValueError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())