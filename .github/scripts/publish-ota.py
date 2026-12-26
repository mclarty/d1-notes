#!/usr/bin/env python3
"""Publish a signed IPA to the ota HTTP Publish API.

API (see scottwater/ota README, "Publish HTTP API"):
  POST /api/publish/apps/:slug/uploads                         -> { buildId, uploadId? }
  PUT  /api/publish/apps/:slug/uploads/:buildId/ipa             (single request, < 95 MB)
  PUT  /api/publish/apps/:slug/uploads/:buildId/parts/:n?uploadId=...
  PUT  /api/publish/apps/:slug/uploads/:buildId/icon            (optional PNG)
  POST /api/publish/apps/:slug/uploads/:buildId/complete        (bundleId, version, build, title, notes)
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

DIRECT_UPLOAD_LIMIT = 95 * 1024 * 1024
DEFAULT_CHUNK_SIZE = 16 * 1024 * 1024
USER_AGENT = "d1-notes-ota-publish/1.0"
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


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
        raise RuntimeError(f"{method} {url} failed ({err.code}): {body.decode('utf-8', 'replace')}") from err


def parse_json(body: bytes) -> dict:
    if not body:
        return {}
    try:
        parsed = json.loads(body.decode("utf-8"))
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def main() -> None:
    ota_url = env("OTA_URL").rstrip("/")
    token = env("OTA_PUBLISH_TOKEN")
    app_slug = env("APP_SLUG")
    ipa_path = Path(env("IPA_PATH"))
    icon_path = Path(os.environ.get("ICON_PATH", "").strip() or "/nonexistent")
    notes = os.environ.get("BUILD_NOTES", "")
    bundle_id = env("BUNDLE_ID")
    version = env("APP_VERSION")
    build = env("APP_BUILD")
    title = os.environ.get("APP_TITLE", "").strip() or "D1 Notes"

    if not ipa_path.is_file():
        raise SystemExit(f"IPA not found: {ipa_path}")

    base = f"{ota_url}/api/publish/apps/{app_slug}"
    ipa_size = ipa_path.stat().st_size
    multipart = ipa_size >= DIRECT_UPLOAD_LIMIT

    status, body = request(
        "POST",
        f"{base}/uploads",
        token,
        data=json.dumps({"multipart": multipart}).encode("utf-8"),
        content_type="application/json",
    )
    created = parse_json(body)
    build_id = created.get("buildId")
    if not isinstance(build_id, str) or not build_id:
        raise SystemExit(f"Upload init ({status}) did not return a buildId: {body.decode('utf-8', 'replace')}")
    upload_id = created.get("uploadId") if isinstance(created.get("uploadId"), str) else ""
    print(f"Created upload ({status}) buildId={build_id}{' multipart' if multipart else ''}")

    upload_base = f"{base}/uploads/{build_id}"
    parts: list[dict] = []
    try:
        if not multipart:
            request(
                "PUT",
                f"{upload_base}/ipa",
                token,
                data=ipa_path.read_bytes(),
                content_type="application/octet-stream",
            )
            print(f"Uploaded IPA directly ({ipa_size} bytes)")
        else:
            if not upload_id:
                raise RuntimeError("Multipart upload init did not return an uploadId")
            with ipa_path.open("rb") as handle:
                part = 1
                offset = 0
                while offset < ipa_size:
                    chunk = handle.read(DEFAULT_CHUNK_SIZE)
                    _, part_raw = request(
                        "PUT",
                        f"{upload_base}/parts/{part}?uploadId={upload_id}",
                        token,
                        data=chunk,
                        content_type="application/octet-stream",
                    )
                    etag = parse_json(part_raw).get("etag")
                    if not isinstance(etag, str) or not etag:
                        raise RuntimeError(f"Part {part} response did not include an etag")
                    parts.append({"partNumber": part, "etag": etag})
                    print(f"Uploaded IPA chunk {part} ({len(chunk)} bytes)")
                    offset += len(chunk)
                    part += 1

        if icon_path.is_file():
            icon_bytes = icon_path.read_bytes()
            if icon_bytes.startswith(PNG_MAGIC) and len(icon_bytes) <= 2 * 1024 * 1024:
                request("PUT", f"{upload_base}/icon", token, data=icon_bytes, content_type="image/png")
                print(f"Uploaded icon {icon_path.name}")
            else:
                print(f"Icon {icon_path.name} is not a PNG under 2 MB; skipping icon upload")
        else:
            print("No PNG icon found; skipping icon upload")

        complete_payload: dict = {
            "bundleId": bundle_id,
            "version": version,
            "build": build,
            "title": title,
        }
        if notes:
            complete_payload["notes"] = notes
        if multipart:
            complete_payload["uploadId"] = upload_id
            complete_payload["parts"] = parts
        _, complete_raw = request(
            "POST",
            f"{upload_base}/complete",
            token,
            data=json.dumps(complete_payload).encode("utf-8"),
            content_type="application/json",
        )
    except Exception:
        try:
            request("DELETE", upload_base + (f"?uploadId={upload_id}" if upload_id else ""), token)
            print(f"Aborted unpublished upload {build_id}")
        except Exception as abort_err:  # noqa: BLE001
            print(f"Could not abort upload {build_id}: {abort_err}")
        raise

    complete = parse_json(complete_raw)
    page_url = complete.get("pageUrl") or f"{ota_url}/{app_slug}"
    print(f"Published {app_slug} {version} ({build}): {page_url}")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write(f"## OTA publish\n\nInstall page: {ota_url}/{app_slug}\n")
            if notes:
                handle.write(f"\nNotes: {notes}\n")


if __name__ == "__main__":
    try:
        main()
    except (BrokenPipeError, RuntimeError) as err:
        print(err, file=sys.stderr)
        sys.exit(1)
