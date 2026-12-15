"""Run the packaged server for the lifetime of Electron's input pipe."""
import json
import os
from pathlib import Path
import secrets
import sys
import tempfile
import threading
import zipfile

from dotenv import load_dotenv

from backend.server import create_server


def install_sample(data_dir, archive):
    version = data_dir / 'samples' / archive.stem
    target = version / 'tinydb'
    if not target.exists():
        version.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=version) as tmp:
            with zipfile.ZipFile(archive) as source:
                source.extractall(tmp)
            (Path(tmp) / 'tinydb').rename(target)
    return target


def main():
    data_dir = Path(sys.argv[1]).resolve()
    data_dir.mkdir(parents=True, exist_ok=True)
    load_dotenv(data_dir / '.env', override=False)
    if getattr(sys, 'frozen', False):
        resources = Path(sys.executable).parent.parent
        os.environ['DIMSCOPE_GIT'] = str(resources / 'git' / 'cmd' / 'git.exe')
        sample = install_sample(data_dir, resources / 'tinydb-811910c.zip')
    else:
        sample = Path(__file__).resolve().parents[1] / 'samples' / 'tinydb'

    token = secrets.token_hex(32)
    with create_server(0, database=data_dir / 'architecture.db', sample_path=sample, desktop_token=token) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        print(json.dumps({'port': server.server_port, 'token': token}), flush=True)
        try:
            sys.stdin.buffer.read(1)
        finally:
            server.shutdown()


if __name__ == '__main__':
    main()
