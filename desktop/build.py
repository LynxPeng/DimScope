"""Stage a self-contained Windows runtime for electron-builder."""
import hashlib
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'artifacts' / 'desktop'
CACHE = ROOT / 'artifacts' / 'electron-cache'
WORK = ROOT / 'artifacts' / 'pyinstaller'
MINGIT = 'https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/MinGit-2.56.1.2-64-bit.zip'
SHA256 = 'e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28'
SAMPLE = '811910ccf6eeb84a76bf5fdd8ce36800737edf22'


def bundle_git():
    archive = CACHE / MINGIT.split('/')[-1]
    if not archive.exists():
        subprocess.run(['curl.exe', '-fsSL', '--retry', '3', '--remove-on-error', MINGIT, '-o', archive], check=True)
    with archive.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != SHA256:
            raise ValueError(f'Invalid MinGit checksum. Remove {archive} and retry.')
    with zipfile.ZipFile(archive) as source:
        source.extractall(OUTPUT / 'git')


def bundle_sample():
    # Fetch only immutable objects. Never ship a developer's working tree or repository settings.
    local = ROOT / 'samples' / 'tinydb'
    source = local.as_uri() if (local / '.git').exists() else 'https://github.com/msiemens/tinydb.git'
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp) / 'tinydb'
        subprocess.run(['git', 'init', '--template=', '-b', 'main', repo], check=True)
        git = ['git', '-C', repo, '-c', 'core.logAllRefUpdates=false']
        subprocess.run([*git, 'fetch', '--no-tags', '--no-write-fetch-head', '--depth=24', source, SAMPLE], check=True)
        subprocess.run([*git, 'update-ref', 'refs/heads/main', SAMPLE], check=True)
        (repo / 'LICENSE').write_bytes(subprocess.check_output([*git, 'show', 'HEAD:LICENSE']))
        shutil.make_archive(str(OUTPUT / f'tinydb-{SAMPLE[:7]}'), 'zip', tmp, 'tinydb')


if __name__ == '__main__':
    for folder in (OUTPUT, CACHE, WORK):
        folder.mkdir(parents=True, exist_ok=True)
    bundle_sample()
    bundle_git()
    subprocess.run([
        sys.executable, '-m', 'PyInstaller', '--noconfirm', '--onedir', '--console', '--noupx',
        '--name', 'DimScopeService', '--paths', ROOT, '--distpath', OUTPUT,
        '--workpath', WORK, '--specpath', WORK, '--add-data', f'{ROOT / "dist"};dist',
        '--collect-all', 'tree_sitter_java', '--collect-submodules', 'langgraph',
        '--copy-metadata', 'langgraph', '--copy-metadata', 'langchain-core', '--copy-metadata', 'openai',
        ROOT / 'desktop' / 'service.py',
    ], check=True, cwd=ROOT)
