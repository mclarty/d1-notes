#!/usr/bin/env python3
"""Publish a signed IPA to the ota HTTP Publish API."""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

DIRECT_UPLOAD_LIMIT = 95 * 1024 * 1024
DEFAULT_CHUNK_SIZE = 32 * 1024 * 1024
USER_AGENT = "d1-notes-ota-publish/1.0"


def env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise SystemExit(f"Missing required environment variable {name}")
    return value


def request(method: str, url: str, token: str, data: bytes | None = None, content_type: str | None = None, extra_headers: dict[str, str] | None = None) -> tuple[int, bytes]:
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json",
        "User-Agent": USER_AGENT,
    }
    if content_type:
        headers["Content-Type"] = content_type
    if extra_headers:
        headers.update(extra_headers)
    headers["User-Agent"] = USER_AGENT
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=300) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as err:
        body = err.read()
        raise SystemExit(f"{method} {url} failed ({err.code}): {body.decode('utf-8', 'replace')}") from err


def parse_json(body: bytes) -> dict:
    if not body:
        return {}
    try:
        parsed = json.loads(body.decode("utf-8"))
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def upload_id_from(payload: dict) -> str:
    for key in ("id", "uploadId", "upload_id"):
        value = payload.get(key)
        if isinstance(value, str) and value:
            return value
    return ""


def chunk_size_from(payload: dict) -> int:
    for key in ("chunkSize", "chunkBytes", "partSize", "part_size"):
        value = payload.get(key)
        if isinstance(value, int) and value > 0:
            return value
    return DEFAULT_CHUNK_SIZE


def main() -> None:
    ota_url = env("OTA_URL").rstrip("/")
    token = env("OTA_PUBLISH_TOKEN")
    app_slug = env("APP_SLUG")
    ipa_path = Path(env("IPA_PATH"))
    icon_path = Path(os.environ.get("ICON_PATH", ""))
    notes = os.environ.get("BUILD_NOTES", "")
    bundle_id = os.environ.get("BUNDLE_ID", "")
    version = os.environ.get("APP_VERSION", "")
    build = os.environ.get("APP_BUILD", "")

    if not ipa_path.is_file():
        raise SystemExit(f"IPA not found: {ipa_path}")

    base = f"{ota_url}/api/publish/apps/{app_slug}"
    ipa_size = ipa_path.stat().st_size
    metadata = {
        "fileName": ipa_path.name,
        "size": ipa_size,
        "ipaSize": ipa_size,
        "bundleId": bundle_id,
        "version": version,
        "build": build,
        "notes": notes,
        "releaseNotes": notes,
    }
    status, body = request(
        "POST",
        f"{base}/uploads",
        token,
        data=json.dumps(metadata).encode("utf-8"),
        content_type="application/json",
    )
    created = parse_json(body)
    upload_id = upload_id_from(created)
    print(f"Created upload ({status}) id={upload_id or 'none'}")

    query = f"?uploadId={upload_id}" if upload_id else ""
    if ipa_size < DIRECT_UPLOAD_LIMIT:
        request(
            "PUT",
            f"{base}/ipa{query}",
            token,
            data=ipa_path.read_bytes(),
            content_type="application/octet-stream",
            extra_headers={"X-Upload-Id": upload_id} if upload_id else None,
        )
        print(f"Uploaded IPA directly ({ipa_size} bytes)")
    else:
        chunk_size = chunk_size_from(created)
        with ipa_path.open("rb") as handle:
            part = 1
            offset = 0
            while offset < ipa_size:
                chunk = handle.read(chunk_size)
                end = offset + len(chunk) - 1
                headers = {
                    "Content-Range": f"bytes {offset}-{end}/{ipa_size}",
                    "X-Upload-Id": upload_id,
                    "X-Part-Number": str(part),
                }
                request(
                    "PUT",
                    f"{base}/ipa{query}&part={part}" if query else f"{base}/ipa?part={part}",
                    token,
                    data=chunk,
                    content_type="application/octet-stream",
                    extra_headers=headers,
                )
                print(f"Uploaded IPA chunk {part} ({len(chunk)} bytes)")
                offset += len(chunk)
                part += 1

    if icon_path.is_file():
        request(
            "PUT",
            f"{base}/icon{query}",
            token,
            data=icon_path.read_bytes(),
            content_type="image/png",
            extra_headers={"X-Upload-Id": upload_id} if upload_id else None,
        )
        print(f"Uploaded icon {icon_path.name}")
    else:
        print("No PNG icon found; skipping icon upload")

    complete_body = json.dumps({"uploadId": upload_id, "notes": notes, "releaseNotes": notes}).encode("utf-8")
    _, complete_raw = request(
        "POST",
        f"{base}/complete{query}",
        token,
        data=complete_body,
        content_type="application/json",
    )
    complete = parse_json(complete_raw)
    install_url = complete.get("installUrl") or complete.get("url") or f"{ota_url}/{app_slug}"
    print(f"Published {app_slug}: {install_url}")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write(f"## OTA publish\n\nInstall page: {ota_url}/{app_slug}\n")
            if notes:
                handle.write(f"\nNotes: {notes}\n")


if __name__ == "__main__":
    try:
        main()
    except BrokenPipeError:
        sys.exit(1)
