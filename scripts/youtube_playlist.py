#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = [
#   "google-api-python-client>=2.0",
#   "google-auth-oauthlib>=1.0",
#   "google-auth-httplib2>=0.2",
#   "pysocks>=1.7",  # httplib2 proxy support
# ]
# ///
"""YouTube playlist helper for scripts/pjsk_series.ts.

Uploads go through an external `$YOUTUBE_UPLOADER_DIR/scripts/youtube_upload.py` (private), whose token
only has the `youtube.upload` scope. Playlists need the `youtube` scope, so this keeps its own token
(same OAuth client), created once with a browser consent:

  uv run --script scripts/youtube_playlist.py auth

  uv run --script scripts/youtube_playlist.py create --title "..." --description "..."   # prints the id
  uv run --script scripts/youtube_playlist.py add --playlist PLxxxx --video VIDEO_ID
  uv run --script scripts/youtube_playlist.py delete-video --video VIDEO_ID   # e.g. a part re-rendered and re-uploaded
"""
import argparse
import os
import sys
from pathlib import Path
from urllib.parse import urlparse

import httplib2
from google_auth_httplib2 import AuthorizedHttp

from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build

SCOPES = ["https://www.googleapis.com/auth/youtube"]
DEFAULT_CLIENT_SECRETS = Path(os.environ.get("YOUTUBE_UPLOADER_DIR", ".")) / "scripts/client_secret.json"
DEFAULT_TOKEN = Path.home() / ".config/hasu-pjsk/youtube_playlist_token.json"


def build_youtube(creds: Credentials):
    """The API client, through an env HTTP proxy if one is set (httplib2 ignores HTTPS_PROXY; same as
    the uploader's youtube_upload.py build_http)."""
    proxy_url = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if not proxy_url:
        return build("youtube", "v3", credentials=creds)
    p = urlparse(proxy_url)
    h = httplib2.Http(proxy_info=httplib2.ProxyInfo(proxy_type=httplib2.socks.PROXY_TYPE_HTTP, proxy_host=p.hostname, proxy_port=p.port or 80))
    return build("youtube", "v3", http=AuthorizedHttp(creds, http=h))


def credentials(client_secrets: Path, token: Path, interactive: bool) -> Credentials:
    creds = Credentials.from_authorized_user_file(str(token), SCOPES) if token.exists() else None
    if creds and creds.expired and creds.refresh_token:
        creds.refresh(Request())
    if not creds or not creds.valid:
        if not interactive:
            sys.exit(f"ERROR: no valid playlist token at {token}; run `{sys.argv[0]} auth` once.")
        flow = InstalledAppFlow.from_client_secrets_file(str(client_secrets), SCOPES)
        creds = flow.run_local_server(port=0)
    try:
        token.parent.mkdir(parents=True, exist_ok=True)
        token.write_text(creds.to_json(), encoding="utf-8")
        token.chmod(0o600)
    except OSError as e:  # a read-only sandbox: the refresh token in the old file still works
        if interactive:
            raise
        print(f"(couldn't save the refreshed token: {e})", file=sys.stderr)
    return creds


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["auth", "create", "add", "delete-video"])
    ap.add_argument("--title")
    ap.add_argument("--description", default="")
    ap.add_argument("--playlist")
    ap.add_argument("--video")
    ap.add_argument("--client-secrets", type=Path, default=DEFAULT_CLIENT_SECRETS)
    ap.add_argument("--token", type=Path, default=DEFAULT_TOKEN)
    args = ap.parse_args()

    creds = credentials(args.client_secrets, args.token, interactive=args.command == "auth")
    if args.command == "auth":
        print(f"Playlist token saved to {args.token}")
        return
    yt = build_youtube(creds)
    if args.command == "create":
        if not args.title:
            sys.exit("ERROR: --title is required")
        res = yt.playlists().insert(
            part="snippet,status",
            body={"snippet": {"title": args.title, "description": args.description}, "status": {"privacyStatus": "private"}},
        ).execute()
        print(res["id"])
    elif args.command == "add":
        if not (args.playlist and args.video):
            sys.exit("ERROR: --playlist and --video are required")
        yt.playlistItems().insert(
            part="snippet",
            body={"snippet": {"playlistId": args.playlist, "resourceId": {"kind": "youtube#video", "videoId": args.video}}},
        ).execute()
        print(f"added {args.video} to {args.playlist}")
    elif args.command == "delete-video":
        if not args.video:
            sys.exit("ERROR: --video is required")
        yt.videos().delete(id=args.video).execute()
        print(f"deleted {args.video}")


if __name__ == "__main__":
    main()
