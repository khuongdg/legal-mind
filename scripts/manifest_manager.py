#!/usr/bin/env python3
"""Safely read and update scripts/laws_config.yaml using PyYAML and batch_parse validation."""

import argparse
import json
import sys
from pathlib import Path
from typing import Any

import yaml

try:
    from batch_parse import validate_manifest
except ImportError:
    from scripts.batch_parse import validate_manifest

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG = ROOT_DIR / "scripts" / "laws_config.yaml"


def load_manifest(config_path: Path) -> dict[str, Any]:
    with config_path.open("r", encoding="utf-8") as f:
        data = yaml.safe_load(f)
    if not isinstance(data, dict):
        raise ValueError("Invalid laws_config.yaml root object.")
    return data


def save_manifest(config_path: Path, data: dict[str, Any]) -> None:
    # Validate before writing so we never corrupt laws_config.yaml
    validate_manifest(data)
    header = (
        "# Canonical manifest for legal documents to ingest into the RAG corpus.\n"
        "# Managed via Admin UI or manual edits. Paths under sources are relative to the repository root.\n\n"
    )
    dumped = yaml.safe_dump(
        data,
        allow_unicode=True,
        sort_keys=False,
        default_flow_style=False,
        width=120,
    )
    config_path.write_text(header + dumped, encoding="utf-8")


def cmd_get(config_path: Path) -> int:
    data = load_manifest(config_path)
    print(json.dumps(data, ensure_ascii=False))
    return 0


def cmd_upsert_law(config_path: Path, payload_json: str) -> int:
    law = json.loads(payload_json)
    if not isinstance(law, dict) or not law.get("id"):
        raise ValueError("Law payload must be an object with a non-empty id.")

    data = load_manifest(config_path)
    laws = data.setdefault("laws", [])

    # Normalize optional amends field
    if not law.get("amends"):
        law.pop("amends", None)

    # Ensure officialUrl is present (string) for schema compatibility
    if "officialUrl" not in law or law["officialUrl"] is None:
        law["officialUrl"] = ""

    idx = next((i for i, item in enumerate(laws) if item.get("id") == law["id"]), None)
    if idx is not None:
        laws[idx] = law
    else:
        laws.append(law)

    save_manifest(config_path, data)
    print(json.dumps({"ok": True, "law": law}, ensure_ascii=False))
    return 0


def cmd_delete_law(config_path: Path, law_id: str) -> int:
    data = load_manifest(config_path)
    laws = data.get("laws", [])
    target = next((item for item in laws if item.get("id") == law_id), None)
    if target is None:
        raise ValueError(f"Law not found: {law_id}")

    # Prevent deleting a law that is referenced by an amendment
    referencing = []
    for item in laws:
        amends_val = item.get("amends")
        if amends_val == law_id:
            referencing.append(item["id"])
        elif isinstance(amends_val, list) and any(
            isinstance(entry, dict) and entry.get("targetId") == law_id for entry in amends_val
        ):
            referencing.append(item["id"])
    if referencing:
        raise ValueError(
            f"Cannot delete {law_id} because it is amended by: {', '.join(referencing)}"
        )

    data["laws"] = [item for item in laws if item.get("id") != law_id]
    save_manifest(config_path, data)
    print(json.dumps({"ok": True, "deletedId": law_id, "removedLaw": target}, ensure_ascii=False))
    return 0


def cmd_upsert_collection(config_path: Path, payload_json: str) -> int:
    col = json.loads(payload_json)
    if not isinstance(col, dict) or not col.get("id") or not col.get("name"):
        raise ValueError("Collection payload must include id and name.")

    data = load_manifest(config_path)
    collections = data.setdefault("collections", [])
    idx = next((i for i, item in enumerate(collections) if item.get("id") == col["id"]), None)
    if idx is not None:
        collections[idx] = col
    else:
        collections.append(col)

    save_manifest(config_path, data)
    print(json.dumps({"ok": True, "collection": col}, ensure_ascii=False))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Manage scripts/laws_config.yaml")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("get")

    p_law = sub.add_parser("upsert-law")
    p_law.add_argument("--payload", required=True, help="JSON string of law object")

    p_del = sub.add_parser("delete-law")
    p_del.add_argument("--id", required=True, help="Law ID to delete")

    p_col = sub.add_parser("upsert-collection")
    p_col.add_argument("--payload", required=True, help="JSON string of collection object")

    args = parser.parse_args()
    try:
        if args.command == "get":
            return cmd_get(args.config)
        if args.command == "upsert-law":
            return cmd_upsert_law(args.config, args.payload)
        if args.command == "delete-law":
            return cmd_delete_law(args.config, args.id)
        if args.command == "upsert-collection":
            return cmd_upsert_collection(args.config, args.payload)
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

