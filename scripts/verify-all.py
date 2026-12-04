"""Verificador unificado do HiAnoter (Desktop/Web + Android).

Garante paridade entre as versoes Web/Desktop e Android e executa as suites
automatizadas em um unico comando:

  python scripts/verify-all.py                  # Paridade + testes backend + frontend unit/build
  python scripts/verify-all.py --parity-only    # Apenas paridade (versao, deps, privacidade, platform, links)
  python scripts/verify-all.py --with-browser   # Inclui testes E2E Playwright (npm run test:browser)
  python scripts/verify-all.py --with-android   # Inclui compilacao do APK de debug Android
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
FRONTEND_DIR = ROOT / "frontend"
ANDROID_DIR = FRONTEND_DIR / "android"
GRADLE_FILE = ANDROID_DIR / "app" / "build.gradle"

LINK_RE = re.compile(r"\[[^\]]+\]\(([^)]+)\)")


def fail(msg: str) -> None:
    print(f"[FAIL] {msg}", file=sys.stderr)
    raise SystemExit(1)


def ok(msg: str) -> None:
    print(f"[OK]   {msg}")


def section(title: str) -> None:
    print(f"\n=== {title} ===")


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def resolve_python() -> str:
    if os.name == "nt":
        venv_py = ROOT / ".venv" / "Scripts" / "python.exe"
    else:
        venv_py = ROOT / ".venv" / "bin" / "python3"
    return str(venv_py) if venv_py.is_file() else sys.executable


def run(cmd: list[str], cwd: Path | None = None, env: dict[str, str] | None = None) -> None:
    printable = " ".join(cmd)
    print(f"  -> {printable}")
    result = subprocess.run(cmd, cwd=str(cwd or ROOT), env=env)
    if result.returncode != 0:
        fail(f"Comando falhou (exit {result.returncode}): {printable}")


def _normalize_semver(version: str) -> str:
    return re.sub(r"\s+", "-", version.strip()).lower()


def check_version_parity() -> None:
    version_file = ROOT / "VERSION"
    if not version_file.is_file():
        fail("Arquivo VERSION ausente na raiz.")
    expected = version_file.read_text(encoding="utf-8").strip()
    if not re.match(r"^\d+\.\d+\.\d+(?:[\s-][A-Za-z0-9._-]+)?$", expected):
        fail(f"Formato invalido em VERSION: {expected!r} (esperado X.Y.Z ou X.Y.Z Beta).")

    pkg_version = str(json.loads((FRONTEND_DIR / "package.json").read_text(encoding="utf-8")).get("version") or "")
    if _normalize_semver(pkg_version) != _normalize_semver(expected):
        fail(f"frontend/package.json version ({pkg_version}) difere de VERSION ({expected}).")

    sys.path.insert(0, str(BACKEND_DIR))
    try:
        import app as backend_app  # type: ignore[import-not-found]

        backend_version = backend_app.__version__
    finally:
        sys.path.pop(0)
    if backend_version != expected:
        fail(f"backend/app.__version__ ({backend_version}) difere de VERSION ({expected}).")

    gradle_text = GRADLE_FILE.read_text(encoding="utf-8")
    if 'new File(repoRoot, "VERSION")' not in gradle_text or "versionName appVersion" not in gradle_text:
        fail("frontend/android/app/build.gradle nao esta lendo versionName a partir de VERSION.")

    ok(f"Versao unificada: {expected} (VERSION == backend == frontend == Gradle)")


def check_dependency_parity() -> None:
    req_main = (BACKEND_DIR / "requirements.txt").read_text(encoding="utf-8")
    if "-r requirements-core.txt" not in req_main or "-r requirements-desktop.txt" not in req_main:
        fail("backend/requirements.txt deve incluir -r requirements-core.txt e -r requirements-desktop.txt.")

    core_file = BACKEND_DIR / "requirements-core.txt"
    constraints_file = ANDROID_DIR / "app" / "android-constraints.txt"
    if not core_file.is_file() or not constraints_file.is_file():
        fail("backend/requirements-core.txt ou frontend/android/app/android-constraints.txt ausente.")

    core_specs = [
        line.strip()
        for line in core_file.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.strip().startswith(("#", "-"))
    ]
    if not core_specs:
        fail("backend/requirements-core.txt esta vazio.")

    gradle_text = GRADLE_FILE.read_text(encoding="utf-8")
    if "backend/requirements-core.txt" not in gradle_text or "android-constraints.txt" not in gradle_text:
        fail("frontend/android/app/build.gradle nao esta lendo backend/requirements-core.txt + android-constraints.txt.")

    ok(f"Dependencias unificadas: {len(core_specs)} pacotes em requirements-core.txt consumidos por Desktop e Android")


def check_privacy_policy_sync() -> None:
    src = FRONTEND_DIR / "public" / "privacy.html"
    dst = ROOT / "docs" / "privacy-policy.html"
    if not src.is_file() or not dst.is_file():
        fail("Arquivo de politica de privacidade ausente.")
    if sha256(src) != sha256(dst):
        fail("frontend/public/privacy.html e docs/privacy-policy.html estao dessincronizados.")
    ok("Politica de privacidade sincronizada (frontend/public/privacy.html == docs/privacy-policy.html)")


def check_platform_isolation() -> None:
    leaks: list[str] = []
    allowed = {(BACKEND_DIR / "app" / "platform.py").resolve()}
    for py_file in (BACKEND_DIR / "app").rglob("*.py"):
        if py_file.resolve() in allowed:
            continue
        for lineno, line in enumerate(py_file.read_text(encoding="utf-8").splitlines(), start=1):
            stripped = line.strip()
            if stripped.startswith("#"):
                continue
            if 'getenv("HIANOTER_ANDROID")' in line or "getenv('HIANOTER_ANDROID')" in line or 'environ["HIANOTER_ANDROID"]' in line:
                leaks.append(f"{py_file.relative_to(ROOT)}:{lineno}")
    if leaks:
        fail("HIANOTER_ANDROID deve ser consultado apenas em backend/app/platform.py. Vazamentos: " + ", ".join(leaks))
    ok("Isolamento de plataforma no backend (HIANOTER_ANDROID centralizado em backend/app/platform.py)")


def check_markdown_links() -> None:
    md_files = [
        ROOT / "README.md",
        ROOT / "AGENTS.md",
        ROOT / "DESIGN.md",
        ROOT / "llms.txt",
        ROOT / "CHANGELOG.md",
        *sorted((ROOT / "docs").glob("*.md")),
    ]
    broken: list[str] = []
    for md in md_files:
        if not md.is_file():
            continue
        text = md.read_text(encoding="utf-8")
        for match in LINK_RE.finditer(text):
            target = match.group(1).strip()
            if target.startswith(("http://", "https://", "mailto:", "#")):
                continue
            path_only = target.split("#", 1)[0]
            if not path_only:
                continue
            resolved = (md.parent / path_only).resolve()
            if not resolved.exists():
                broken.append(f"{md.relative_to(ROOT)} -> {target}")
    if broken:
        fail("Links Markdown quebrados: " + "; ".join(broken))
    ok(f"Links internos validos em {len(md_files)} documentos Markdown")


def run_backend_tests() -> None:
    section("Testes do Backend (Python)")
    py = resolve_python()
    tests = sorted((BACKEND_DIR / "tests").glob("test_*.py"))
    if not tests:
        fail("Nenhum arquivo backend/tests/test_*.py encontrado.")
    env = dict(os.environ)
    existing = env.get("PYTHONPATH", "")
    env["PYTHONPATH"] = f"{BACKEND_DIR}{os.pathsep}{existing}" if existing else str(BACKEND_DIR)
    for test_file in tests:
        run([py, str(test_file)], cwd=ROOT, env=env)
    ok(f"{len(tests)} suites de teste do backend aprovadas")


def run_frontend_checks(with_browser: bool) -> None:
    section("Testes e Build do Frontend (Node / TypeScript / Vite)")
    npm = "npm.cmd" if os.name == "nt" else "npm"
    run([npm, "test"], cwd=FRONTEND_DIR)
    run([npm, "run", "build"], cwd=FRONTEND_DIR)
    ok("Frontend unit tests + TypeScript/Vite build aprovados")
    if with_browser:
        section("Testes E2E de Navegador (Playwright)")
        run([npm, "run", "test:browser"], cwd=FRONTEND_DIR)
        ok("Suite E2E de navegador aprovada")


def run_android_debug_build() -> None:
    section("Testes Unitarios e Build Android Debug (APK)")
    if os.name == "nt":
        run(["cmd.exe", "/d", "/c", "android.cmd", "debug"], cwd=ROOT)
    else:
        run(["npm", "run", "android:plugins"], cwd=FRONTEND_DIR)
        run(["./gradlew", ":app:testDebugUnitTest", "assembleDebug"], cwd=ANDROID_DIR)
    apk = ANDROID_DIR / "app" / "build" / "outputs" / "apk" / "debug" / "app-debug.apk"
    if not apk.is_file():
        fail(f"APK de debug nao encontrado em {apk}")
    ok(f"APK Android gerado: {apk.relative_to(ROOT)}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Verificacao unificada do HiAnoter (Desktop/Web + Android).")
    parser.add_argument("--parity-only", action="store_true", help="Executa apenas os checks de paridade e integridade.")
    parser.add_argument("--with-browser", action="store_true", help="Inclui testes E2E Playwright (npm run test:browser).")
    parser.add_argument("--with-android", action="store_true", help="Inclui compilacao do APK de debug Android.")
    args = parser.parse_args()

    section("Paridade Web/Desktop <-> Android")
    check_version_parity()
    check_dependency_parity()
    check_privacy_policy_sync()
    check_platform_isolation()
    check_markdown_links()

    if not args.parity_only:
        run_backend_tests()
        run_frontend_checks(with_browser=args.with_browser)
        if args.with_android:
            run_android_debug_build()

    print("\n[SUCESSO] Todas as verificacoes passaram sem erros.")


if __name__ == "__main__":
    main()
