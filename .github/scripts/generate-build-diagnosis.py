#!/usr/bin/env python3
"""Generate a redacted Vitecare 2.0 Android build diagnosis report."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Dict, List, Optional, Tuple


SENSITIVE_ENV_NAME_RE = re.compile(
    r"(KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|DATABASE_URL|SIGNING|KEYSTORE|AUTH|PRIVATE|WEBHOOK)",
    re.IGNORECASE,
)

# Patterns ordered from broadest multi-line blocks to inline key/value pairs.
REDACTION_PATTERNS: List[Tuple[re.Pattern[str], str]] = [
    (
        re.compile(
            r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----"
        ),
        "[REDACTED_PRIVATE_KEY]",
    ),
    (re.compile(r"\bAIza[0-9A-Za-z_\-]{20,}\b"), "[REDACTED_GOOGLE_API_KEY]"),
    (re.compile(r"\bgh[pousr]_[A-Za-z0-9_]{20,}\b"), "[REDACTED_GITHUB_TOKEN]"),
    (re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b"), "[REDACTED_GITHUB_TOKEN]"),
    (re.compile(r"\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b"), "[REDACTED_API_KEY]"),
    (re.compile(r"\bsk-[A-Za-z0-9_\-]{20,}\b"), "[REDACTED_API_KEY]"),
    (
        re.compile(r"(?i)\b((?:postgres|postgresql|mysql|mongodb|mongodb\+srv|redis)://[^:\s/@]+:)([^@\s]+)(@)"),
        r"\1[REDACTED]\3",
    ),
    (
        re.compile(r"(?i)\b(Authorization\s*[:=]\s*(?:Bearer|Basic|Token)\s+)([^\s\"',;]+)"),
        r"\1[REDACTED]",
    ),
    (
        re.compile(r"(?i)\b(Bearer\s+)([A-Za-z0-9\-._~+/]+=*)"),
        r"\1[REDACTED]",
    ),
    (
        re.compile(r"(?i)\b(X-API-Key\s*[:=]\s*)([^\s\"',;]+)"),
        r"\1[REDACTED]",
    ),
    (
        re.compile(
            r"(?i)([\"']?(?:password|passwd|secret|client_secret|api[_-]?key|apikey|access[_-]?token|"
            r"refresh[_-]?token|auth[_-]?token|private[_-]?key|signing[_-]?key|store[_-]?password|"
            r"key[_-]?password|keystore[_-]?password|pgpassword|database[_-]?url|gh_token|github_token)"
            r"[\"']?\s*[:=]\s*)([\"'])(?:\\.|[^\"'])*\2"
        ),
        r'\1"[REDACTED]"',
    ),
    (
        re.compile(
            r"(?i)(\b(?:password|passwd|secret|client_secret|api[_-]?key|apikey|access[_-]?token|"
            r"refresh[_-]?token|auth[_-]?token|private[_-]?key|signing[_-]?key|store[_-]?password|"
            r"key[_-]?password|keystore[_-]?password|pgpassword|database[_-]?url|gh_token|github_token)"
            r"\s*[:=]\s*)([^\s\"',;}]+)"
        ),
        r"\1[REDACTED]",
    ),
]

ORDERED_LOGS: List[Tuple[str, str]] = [
    ("npm-ci.log", "Install dependencies (npm ci)"),
    ("typecheck-eslint.log", "TypeScript typecheck & ESLint"),
    ("tests.log", "Backend & unit test suite"),
    ("web-build.log", "Build production web application"),
    ("bundle-verify.log", "Verify production bundle"),
    ("cap-sync.log", "Sync web build to Capacitor Android"),
    ("sdk-verify.log", "Verify Android SDK packages"),
    ("gradle-build.log", "Build Android Debug APK (Gradle)"),
    ("apk-verify.log", "Stage and verify APK & ZIP"),
]

STEP_TO_LOG: Dict[str, str] = {
    "npm_ci": "npm-ci.log",
    "typecheck_eslint": "typecheck-eslint.log",
    "tests": "tests.log",
    "web_build": "web-build.log",
    "bundle_verify": "bundle-verify.log",
    "cap_sync": "cap-sync.log",
    "sdk_verify": "sdk-verify.log",
    "gradle_build": "gradle-build.log",
    "apk_verify": "apk-verify.log",
}

ERROR_LINE_RE = re.compile(
    r"(?i)(^FAILURE:|^\* What went wrong:|^Execution failed for task|^> Task .+ FAILED|"
    r"^\s*error:|:\s*error[:\s]|npm ERR!|npm error|ERESOLVE|Could not resolve|Could not find|"
    r"No such property|cannot find symbol|incompatible types|OutOfMemoryError|Exception in thread|"
    r"BUILD FAILED|FAILED\b|\[fatal\]|Warning: Failed to find package|AssertionError|TypeError|SyntaxError|"
    r"Missing \w+ permission|apksigner.*FAIL|Zip is corrupt|No space left on device)"
)

DEP_FAILURE_RE = re.compile(
    r"(?i)(Could not resolve|Could not find|ERESOLVE|peer dependency|npm ERR!|npm error|"
    r"No matching variant|Could not determine the dependencies|Duplicate class|"
    r"Unable to resolve dependency|incompatible with|requires .* version|not found in any)"
)

WARNING_RE = re.compile(
    r"(?i)(\bwarning\b|\bdeprecated\b|\bdeprecation\b|^Note:|uses or overrides a deprecated API|"
    r"unchecked or unsafe operations)"
)

GRADLE_TASK_FAILED_RE = re.compile(r"^> Task\s+(:[^\s]+)\s+FAILED\b", re.MULTILINE)
EXEC_FAILED_TASK_RE = re.compile(r"Execution failed for task '([^']+)'")


def collect_secret_values() -> List[str]:
    values: List[str] = []
    for name, val in os.environ.items():
        if not val or len(val) < 6:
            continue
        if name.upper() in {"GITHUB_STEP_SUMMARY", "GITHUB_OUTPUT", "GITHUB_PATH", "GITHUB_ENV", "PATH"}:
            continue
        if SENSITIVE_ENV_NAME_RE.search(name):
            values.append(val)
    # Longest first to avoid partial leftover substrings
    return sorted(set(values), key=len, reverse=True)


SECRET_ENV_VALUES = collect_secret_values()


def redact(text: str) -> str:
    if not text:
        return ""
    out = text
    for secret in SECRET_ENV_VALUES:
        if secret in out:
            out = out.replace(secret, "[REDACTED_ENV_SECRET]")
    for pat, repl in REDACTION_PATTERNS:
        out = pat.sub(repl, out)
    return out


def run_cmd(args: List[str], cwd: Optional[Path] = None, timeout: int = 15) -> str:
    try:
        proc = subprocess.run(
            args,
            cwd=str(cwd) if cwd else None,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=timeout,
            check=False,
        )
        out = (proc.stdout or "").strip()
        return redact(out) if out else "(no output)"
    except FileNotFoundError:
        return f"unavailable ({args[0]} not found)"
    except subprocess.TimeoutExpired:
        return f"unavailable ({args[0]} timed out after {timeout}s)"
    except Exception as exc:  # pragma: no cover - defensive
        return f"unavailable ({type(exc).__name__}: {exc})"


def read_text_safe(path: Path, max_bytes: int = 512_000) -> str:
    if not path.is_file():
        return ""
    try:
        data = path.read_bytes()
        if len(data) > max_bytes:
            # Preserve start (first root error) and tail (final summary/stack trace)
            head = data[: max_bytes // 3].decode("utf-8", errors="replace")
            tail = data[-(max_bytes * 2 // 3) :].decode("utf-8", errors="replace")
            return f"{head}\n\n... [LOG TRUNCATED FOR SIZE] ...\n\n{tail}"
        return data.decode("utf-8", errors="replace")
    except Exception as exc:
        return f"(unable to read {path.name}: {exc})"


def parse_step_outcomes(raw_json: str) -> List[Dict[str, str]]:
    if not raw_json:
        return []
    try:
        parsed = json.loads(raw_json)
        if isinstance(parsed, list):
            return [item for item in parsed if isinstance(item, dict)]
    except Exception:
        pass
    return []


def collect_project_versions(repo_root: Path) -> List[str]:
    lines: List[str] = []
    pkg_path = repo_root / "package.json"
    if pkg_path.is_file():
        try:
            pkg = json.loads(pkg_path.read_text(encoding="utf-8"))
            deps = {**pkg.get("dependencies", {}), **pkg.get("devDependencies", {})}
            lines.append("Package / Capacitor / Toolchain versions (package.json):")
            for key in sorted(deps):
                if (
                    key.startswith("@capacitor/")
                    or key in {"typescript", "eslint", "vite", "firebase", "firebase-admin", "react", "tsx", "esbuild"}
                ):
                    lines.append(f"  - {key}: {deps[key]}")
        except Exception as exc:
            lines.append(f"  - unable to parse package.json: {exc}")

    cap_cfg = repo_root / "capacitor.config.json"
    if cap_cfg.is_file():
        try:
            cfg = json.loads(cap_cfg.read_text(encoding="utf-8"))
            server = cfg.get("server", {}) if isinstance(cfg.get("server"), dict) else {}
            lines.append("Capacitor config (non-secret fields):")
            lines.append(f"  - appId: {cfg.get('appId', 'missing')}")
            lines.append(f"  - appName: {cfg.get('appName', 'missing')}")
            lines.append(f"  - webDir: {cfg.get('webDir', 'missing')}")
            lines.append(f"  - server.androidScheme: {server.get('androidScheme', 'default')}")
        except Exception as exc:
            lines.append(f"  - unable to parse capacitor.config.json: {exc}")

    wrapper_props = repo_root / "android" / "gradle" / "wrapper" / "gradle-wrapper.properties"
    if wrapper_props.is_file():
        for row in wrapper_props.read_text(encoding="utf-8", errors="replace").splitlines():
            if row.strip().startswith("distributionUrl="):
                lines.append(f"Gradle wrapper: {row.strip()}")

    vars_gradle = repo_root / "android" / "variables.gradle"
    if vars_gradle.is_file():
        lines.append("android/variables.gradle:")
        for row in vars_gradle.read_text(encoding="utf-8", errors="replace").splitlines():
            stripped = row.strip()
            if stripped and not stripped.startswith("//") and "=" in stripped:
                lines.append(f"  - {stripped}")

    root_gradle = repo_root / "android" / "build.gradle"
    if root_gradle.is_file():
        lines.append("android/build.gradle classpath plugins:")
        for row in root_gradle.read_text(encoding="utf-8", errors="replace").splitlines():
            if "classpath " in row:
                lines.append(f"  - {row.strip()}")

    app_gradle = repo_root / "android" / "app" / "build.gradle"
    if app_gradle.is_file():
        lines.append("android/app/build.gradle highlights:")
        for row in app_gradle.read_text(encoding="utf-8", errors="replace").splitlines():
            stripped = row.strip()
            if any(
                token in stripped
                for token in (
                    "namespace",
                    "applicationId",
                    "versionCode",
                    "versionName",
                    "sourceCompatibility",
                    "targetCompatibility",
                    "firebase-bom",
                    "firebase-messaging",
                )
            ):
                lines.append(f"  - {stripped}")
    return lines


def collect_config_checks(repo_root: Path) -> List[str]:
    checks: List[str] = []

    gradlew = repo_root / "android" / "gradlew"
    if gradlew.is_file():
        checks.append(f"- android/gradlew present: YES (executable: {'YES' if os.access(gradlew, os.X_OK) else 'NO'})")
    else:
        checks.append("- android/gradlew present: NO")

    # Never print raw contents or keys of google-services.json
    gs_path = repo_root / "android" / "app" / "google-services.json"
    if gs_path.is_file():
        try:
            gs = json.loads(gs_path.read_text(encoding="utf-8"))
            clients = gs.get("client", []) if isinstance(gs.get("client"), list) else []
            packages = [
                c.get("client_info", {}).get("android_client_info", {}).get("package_name", "")
                for c in clients
                if isinstance(c, dict)
            ]
            has_match = "com.vitecare.app" in packages
            checks.append(
                f"- android/app/google-services.json present: YES (valid JSON, clients={len(clients)}, "
                f"matches com.vitecare.app: {'YES' if has_match else 'NO'}; contents omitted for security)"
            )
        except Exception as exc:
            checks.append(f"- android/app/google-services.json present: YES (INVALID JSON: {type(exc).__name__})")
    else:
        checks.append("- android/app/google-services.json present: NO (FCM plugin will be skipped)")

    assets_index = repo_root / "android" / "app" / "src" / "main" / "assets" / "public" / "index.html"
    assets_cap = repo_root / "android" / "app" / "src" / "main" / "assets" / "capacitor.config.json"
    checks.append(f"- Synced web index.html in Android assets: {'YES' if assets_index.is_file() else 'NO'}")
    checks.append(f"- Synced capacitor.config.json in Android assets: {'YES' if assets_cap.is_file() else 'NO'}")

    manifest_path = repo_root / "android" / "app" / "src" / "main" / "AndroidManifest.xml"
    if manifest_path.is_file():
        try:
            tree = ET.parse(manifest_path)
            root = tree.getroot()
            ns = "{http://schemas.android.com/apk/res/android}"
            perms = sorted(
                {
                    el.attrib.get(f"{ns}name", "").replace("android.permission.", "")
                    for el in root.findall("uses-permission")
                }
            )
            checks.append(f"- AndroidManifest.xml valid XML: YES (permissions: {', '.join(p for p in perms if p)})")
        except Exception as exc:
            checks.append(f"- AndroidManifest.xml valid XML: NO ({exc})")
    else:
        checks.append("- AndroidManifest.xml present: NO")

    checks.append("- .env files inspected or uploaded: NO (excluded for security)")
    return checks


def collect_apk_status(repo_root: Path, apk_verify_log: str) -> List[str]:
    lines: List[str] = []
    raw_apk = repo_root / "android" / "app" / "build" / "outputs" / "apk" / "debug" / "app-debug.apk"
    staged_apk = repo_root / "release-output" / "Vitecare-Android-Debug.apk"
    staged_zip = repo_root / "release-output" / "Vitecare-Android-Debug.zip"

    for label, path in (
        ("Gradle output APK (app-debug.apk)", raw_apk),
        ("Staged APK (Vitecare-Android-Debug.apk)", staged_apk),
        ("Staged ZIP (Vitecare-Android-Debug.zip)", staged_zip),
    ):
        if path.is_file():
            size = path.stat().st_size
            lines.append(f"- {label}: EXISTS ({size:,} bytes / {size / (1024 * 1024):.2f} MB)")
        else:
            lines.append(f"- {label}: NOT FOUND")

    if apk_verify_log.strip():
        summary_lines = [
            ln.strip()
            for ln in apk_verify_log.splitlines()
            if any(
                key in ln
                for key in (
                    "Verifies",
                    "Verified using",
                    "No errors detected",
                    "package: name=",
                    "sdkVersion:",
                    "targetSdkVersion:",
                    "application-label:",
                    "Error",
                    "ERROR",
                    "FAIL",
                )
            )
        ]
        if summary_lines:
            lines.append("APK verification summary:")
            for ln in summary_lines[:20]:
                lines.append(f"  {ln}")
    return lines


def detect_failure_explanation(
    failed_step: str,
    root_error: str,
    combined_logs: str,
    failed_tasks: List[str],
) -> List[str]:
    hints: List[str] = []
    haystack = f"{failed_step}\n{root_error}\n{combined_logs}".lower()

    if "eresolve" in haystack or "could not resolve dependency" in haystack or "peer dependency" in haystack:
        hints.append(
            "npm dependency resolution conflict detected (ERESOLVE / peer range mismatch). "
            "Check package.json and package-lock.json version alignment for the conflicting package."
        )
    if "no such property: builddir" in haystack or "could not find property 'builddir'" in haystack:
        hints.append(
            "Removed Gradle 9 API detected (rootProject.buildDir / project.buildDir). "
            "Use rootProject.layout.buildDirectory instead."
        )
    if "aaptoptions" in haystack and ("could not find method" in haystack or "deprecated" in haystack):
        hints.append(
            "AGP 9 DSL error with legacy aaptOptions block. Move ignoreAssetsPattern/noCompress into android { androidResources { ... } }."
        )
    if "failed to find package 'tools'" in haystack or "sdkmanager" in haystack and "failed to find package" in haystack:
        hints.append(
            "Android SDK package identifier was not found by sdkmanager. "
            "Avoid obsolete 'tools' and verify exact package names (for API 37 use 'platforms;android-37.0' and 'build-tools;37.0.0')."
        )
    if "failed to find target with hash string 'android-37'" in haystack:
        hints.append(
            "AGP expected SDK folder platforms/android-37 while sdkmanager installs platforms/android-37.0. "
            "Ensure the CI symlink $ANDROID_HOME/platforms/android-37 -> android-37.0 is present."
        )
    if "license" in haystack and "not accepted" in haystack:
        hints.append(
            "Android SDK licenses were not accepted before building. Ensure accept-android-sdk-licenses is enabled."
        )
    if "cannot find symbol" in haystack or "incompatible types" in haystack or "class, interface, enum, or record expected" in haystack:
        hints.append(
            "Java compilation error detected in Android source files. Inspect the exact file, line number, and symbol name in the Gradle output below."
        )
    if "resource" in haystack and ("not found" in haystack or "linking failed" in haystack) and "aapt" in haystack:
        hints.append(
            "Android resource linking (AAPT2) failed. Check XML syntax and missing @drawable/@mipmap/@color/@style references under android/app/src/main/res/."
        )
    if "google-services.json" in haystack and ("missing" in haystack or "no matching client" in haystack):
        hints.append(
            "Firebase Google Services configuration error. Verify android/app/google-services.json exists and contains a client matching com.vitecare.app."
        )
    if "could not resolve" in haystack or "could not find" in haystack:
        hints.append(
            "Gradle or Maven dependency resolution failed. Check repository availability, network connectivity, and exact artifact coordinates/versions."
        )
    if "capacitor cli requires nodejs" in haystack:
        hints.append(
            "Node.js version is below Capacitor CLI's required engine range. Ensure actions/setup-node installs Node.js 24.12.0 or newer."
        )
    if "outofmemoryerror" in haystack or "java heap space" in haystack:
        hints.append(
            "JVM ran out of memory during the Gradle build. Increase org.gradle.jvmargs -Xmx in android/gradle.properties."
        )
    if "no space left on device" in haystack:
        hints.append(
            "The GitHub Actions runner ran out of disk space. Clean temporary files or avoid downloading unused SDK/build artifacts."
        )
    if "unsupported class file major version" in haystack or "requires java" in haystack:
        hints.append(
            "Java / JDK version mismatch with Gradle or Android Gradle Plugin. Verify Temurin JDK 21 is active."
        )
    if "localhost" in haystack and "bundle" in failed_step.lower():
        hints.append(
            "Production bundle verification detected a localhost/127.0.0.1/10.0.2.2 URL inside dist/. Check VITE_API_BASE_URL and frontend API configuration."
        )
    if "apksigner" in haystack and ("failed" in haystack or "does not verify" in haystack):
        hints.append(
            "APK signature verification failed. Confirm Gradle completed assembling a signed debug APK without truncation."
        )
    if "npm test" in failed_step.lower() or "assertionerror" in haystack or "test failed" in haystack:
        hints.append(
            "Automated unit or backend test failed before Android compilation started. Check the failing test assertion in tests.log excerpt below."
        )

    if not hints:
        if failed_tasks:
            hints.append(
                f"Build failed in Gradle task(s): {', '.join(failed_tasks)}. Review the Root Error and Stack Trace sections below."
            )
        elif failed_step and failed_step != "None":
            hints.append(
                f"Build failed during workflow step '{failed_step}'. Review the First / Root Error and Step Log Excerpt sections below."
            )
        else:
            hints.append(
                "No known failure signature matched. Review the Raw Error & Stack Trace section below for the exact cause."
            )
    return hints


def extract_exception_blocks(text: str, max_lines: int = 180) -> List[str]:
    lines = text.splitlines()
    picked: List[str] = []
    markers = ("FAILURE: Build failed with an exception.", "* What went wrong:", "* Try:", "* Exception is:", "Caused by:")
    capture = False
    captured_after_marker = 0
    for ln in lines:
        if any(m in ln for m in markers):
            capture = True
            captured_after_marker = 0
            picked.append(ln)
            continue
        if capture:
            if ln.strip().startswith("BUILD FAILED") or ln.strip().startswith("Deprecated Gradle features"):
                picked.append(ln)
                capture = False
                continue
            picked.append(ln)
            captured_after_marker += 1
            if captured_after_marker >= 60:
                capture = False
        if len(picked) >= max_lines:
            picked.append("... [truncated] ...")
            break
    return picked


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate vitecare-build-diagnosis.txt")
    parser.add_argument("--output", default="vitecare-build-diagnosis.txt")
    parser.add_argument("--logs-dir", default=".build-logs")
    parser.add_argument("--repo-root", default=".")
    args = parser.parse_args()

    repo_root = Path(args.repo_root).resolve()
    logs_dir = Path(args.logs_dir).resolve()
    output_path = Path(args.output)

    now_utc = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    job_status_raw = os.environ.get("JOB_STATUS", "unknown").strip().lower()
    overall_status = "SUCCESS" if job_status_raw == "success" else ("FAILED" if job_status_raw in {"failure", "cancelled", "timed_out"} else job_status_raw.upper())

    commit_sha = os.environ.get("GITHUB_SHA", "unknown")
    ref_name = os.environ.get("GITHUB_REF_NAME", "unknown")
    event_name = os.environ.get("GITHUB_EVENT_NAME", "unknown")
    repo_name = os.environ.get("GITHUB_REPOSITORY", "unknown")
    server_url = os.environ.get("GITHUB_SERVER_URL", "https://github.com")
    run_id = os.environ.get("GITHUB_RUN_ID", "")
    run_attempt = os.environ.get("GITHUB_RUN_ATTEMPT", "")
    run_url = f"{server_url}/{repo_name}/actions/runs/{run_id}" if run_id and repo_name != "unknown" else "unavailable"

    step_outcomes = parse_step_outcomes(os.environ.get("STEP_OUTCOMES_JSON", ""))
    failed_step_id = ""
    failed_step_name = "None"
    failed_step_outcome = ""

    for step in step_outcomes:
        outcome = str(step.get("outcome", "")).lower()
        if outcome in {"failure", "cancelled", "timed_out"}:
            failed_step_id = str(step.get("id", ""))
            failed_step_name = str(step.get("name", failed_step_id or "Unknown step"))
            failed_step_outcome = outcome
            break

    # Fallback to marker file written by step trap if outcome JSON wasn't populated
    failed_step_file = logs_dir / "failed-step.txt"
    if failed_step_name == "None" and failed_step_file.is_file():
        marker = failed_step_file.read_text(encoding="utf-8", errors="replace").strip()
        if marker:
            failed_step_name = marker
            overall_status = "FAILED"

    if overall_status == "SUCCESS" and failed_step_name != "None":
        overall_status = "FAILED"

    # Load logs
    logs_by_file: Dict[str, str] = {}
    for fname, _label in ORDERED_LOGS:
        content = read_text_safe(logs_dir / fname)
        logs_by_file[fname] = redact(content)

    gradle_log = logs_by_file.get("gradle-build.log", "")
    apk_verify_log = logs_by_file.get("apk-verify.log", "")

    # Identify exact failed Gradle task(s)
    failed_tasks: List[str] = []
    for m in GRADLE_TASK_FAILED_RE.findall(gradle_log):
        if m not in failed_tasks:
            failed_tasks.append(m)
    for m in EXEC_FAILED_TASK_RE.findall(gradle_log):
        if m not in failed_tasks:
            failed_tasks.append(m)

    # Determine primary error log
    primary_log_file = STEP_TO_LOG.get(failed_step_id, "")
    if not primary_log_file or not logs_by_file.get(primary_log_file, "").strip():
        if failed_tasks or "BUILD FAILED" in gradle_log:
            primary_log_file = "gradle-build.log"
        else:
            for fname, _ in reversed(ORDERED_LOGS):
                if logs_by_file.get(fname, "").strip():
                    primary_log_file = fname
                    break

    primary_log_text = logs_by_file.get(primary_log_file, "") if primary_log_file else ""
    all_logs_combined = "\n".join(
        f"--- {fname} ---\n{txt}" for fname, txt in logs_by_file.items() if txt.strip()
    )

    # Find first / root error message
    root_error = "None detected"
    if overall_status != "SUCCESS":
        search_pool = primary_log_text if primary_log_text.strip() else all_logs_combined
        for ln in search_pool.splitlines():
            stripped = ln.strip()
            if not stripped:
                continue
            if ERROR_LINE_RE.search(stripped):
                root_error = stripped[:400]
                break
        if root_error == "None detected" and search_pool.strip():
            non_empty = [l.strip() for l in search_pool.splitlines() if l.strip()]
            if non_empty:
                root_error = non_empty[-1][:400]

    # Collect Caused by lines and exception details
    caused_by_lines: List[str] = []
    for ln in all_logs_combined.splitlines():
        if "Caused by:" in ln:
            stripped = ln.strip()
            if stripped not in caused_by_lines:
                caused_by_lines.append(stripped)

    dep_failures: List[str] = []
    for ln in all_logs_combined.splitlines():
        if DEP_FAILURE_RE.search(ln):
            stripped = ln.strip()
            if stripped and stripped not in dep_failures:
                dep_failures.append(stripped[:300])

    warnings_list: List[str] = []
    for fname, txt in logs_by_file.items():
        for ln in txt.splitlines():
            if WARNING_RE.search(ln):
                stripped = ln.strip()
                # Skip noisy Gradle summary footer duplicate lines if already captured
                if stripped and stripped not in warnings_list:
                    warnings_list.append(f"[{fname}] {stripped[:260]}")
            if len(warnings_list) >= 80:
                break
        if len(warnings_list) >= 80:
            break

    # Collect live environment / tool versions
    android_home = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT") or ""
    java_ver = run_cmd(["java", "-version"])
    javac_ver = run_cmd(["javac", "-version"])
    node_ver = run_cmd(["node", "-v"])
    npm_ver = run_cmd(["npm", "-v"])

    gradlew_path = repo_root / "android" / "gradlew"
    if gradlew_path.is_file() and os.access(gradlew_path, os.X_OK) and not java_ver.startswith("unavailable"):
        gradle_ver = run_cmd([str(gradlew_path), "--version", "--no-daemon"], cwd=repo_root / "android", timeout=30)
    else:
        gradle_ver = "unavailable (gradlew not executable or Java not set up)"

    sdk_installed = "unavailable (ANDROID_HOME not set)"
    if android_home and Path(android_home).is_dir():
        platforms_dir = Path(android_home) / "platforms"
        bt_dir = Path(android_home) / "build-tools"
        p_items = sorted(p.name for p in platforms_dir.iterdir()) if platforms_dir.is_dir() else []
        b_items = sorted(b.name for b in bt_dir.iterdir()) if bt_dir.is_dir() else []
        sdk_installed = (
            f"ANDROID_HOME={android_home}\n"
            f"Installed platforms: {', '.join(p_items) if p_items else 'none'}\n"
            f"Installed build-tools: {', '.join(b_items) if b_items else 'none'}"
        )
        sdkmanager_candidates = [
            Path(android_home) / "cmdline-tools" / "latest" / "bin" / "sdkmanager",
            Path(android_home) / "tools" / "bin" / "sdkmanager",
        ]
        for sm in sdkmanager_candidates:
            if sm.is_file():
                sm_out = run_cmd([str(sm), "--list_installed"], timeout=25)
                sdk_installed += f"\nsdkmanager --list_installed:\n{sm_out}"
                break

    # Build report text
    out: List[str] = []
    out.append("================================================================================")
    out.append("VITECARE 2.0 — ANDROID DEBUG APK BUILD DIAGNOSIS REPORT")
    out.append("================================================================================")
    out.append(f"Build Status      : {overall_status}")
    out.append(f"Timestamp (UTC)   : {now_utc}")
    out.append(f"Repository        : {repo_name}")
    out.append(f"Commit SHA        : {commit_sha}")
    out.append(f"Branch / Ref      : {ref_name}")
    out.append(f"Trigger Event     : {event_name}")
    out.append(f"Run ID / Attempt  : {run_id or 'unavailable'} / {run_attempt or 'unavailable'}")
    out.append(f"Run URL           : {run_url}")
    out.append(f"Failed Step       : {failed_step_name}" + (f" (id={failed_step_id}, outcome={failed_step_outcome})" if failed_step_id else ""))
    out.append(f"Failed Gradle Task: {', '.join(failed_tasks) if failed_tasks else 'None'}")
    out.append(f"First / Root Error: {root_error}")
    out.append("")

    if overall_status != "SUCCESS":
        out.append("--------------------------------------------------------------------------------")
        out.append("DETECTED FAILURE EXPLANATION & SUGGESTED NEXT STEP")
        out.append("--------------------------------------------------------------------------------")
        for hint in detect_failure_explanation(failed_step_name, root_error, all_logs_combined, failed_tasks):
            out.append(f"- {hint}")
        out.append("")

    out.append("--------------------------------------------------------------------------------")
    out.append("WORKFLOW STEP OUTCOMES")
    out.append("--------------------------------------------------------------------------------")
    if step_outcomes:
        for step in step_outcomes:
            sid = step.get("id", "?")
            sname = step.get("name", sid)
            soutcome = step.get("outcome", "unknown")
            out.append(f"- [{soutcome.upper():9}] {sname} ({sid})")
    else:
        out.append("- Step outcome metadata was not supplied.")
    out.append("")

    out.append("--------------------------------------------------------------------------------")
    out.append("COMPILATION & PACKAGING SUMMARY")
    out.append("--------------------------------------------------------------------------------")
    for fname, label in ORDERED_LOGS:
        txt = logs_by_file.get(fname, "")
        if not txt.strip():
            out.append(f"- {label}: no log captured (step skipped or did not run)")
        else:
            line_count = len(txt.splitlines())
            has_err = bool(re.search(r"(?i)(BUILD FAILED|FAILURE:|npm ERR!|npm error|ERESOLVE|error TS\d+|FAILED)", txt))
            out.append(f"- {label}: captured {line_count} lines (error markers: {'YES' if has_err else 'NO'})")
    out.append("")

    out.append("--------------------------------------------------------------------------------")
    out.append("APK GENERATION & VALIDATION STATUS")
    out.append("--------------------------------------------------------------------------------")
    out.extend(collect_apk_status(repo_root, apk_verify_log))
    out.append("")

    out.append("--------------------------------------------------------------------------------")
    out.append("ENVIRONMENT, TOOL & PROJECT VERSIONS")
    out.append("--------------------------------------------------------------------------------")
    out.append(f"Node.js : {node_ver}")
    out.append(f"npm     : {npm_ver}")
    out.append(f"Java    :\n{java_ver}")
    out.append(f"javac   : {javac_ver}")
    out.append(f"Gradle  :\n{gradle_ver}")
    out.append(f"Android SDK:\n{sdk_installed}")
    out.append("")
    out.extend(collect_project_versions(repo_root))
    out.append("")

    out.append("--------------------------------------------------------------------------------")
    out.append("NON-SECRET CONFIGURATION CHECKS")
    out.append("--------------------------------------------------------------------------------")
    out.extend(collect_config_checks(repo_root))
    out.append("")

    out.append("--------------------------------------------------------------------------------")
    out.append("CAUSED BY & EXCEPTION DETAILS")
    out.append("--------------------------------------------------------------------------------")
    if caused_by_lines:
        for ln in caused_by_lines[:40]:
            out.append(ln)
    else:
        out.append("No 'Caused by:' lines found in captured logs.")
    out.append("")

    out.append("--------------------------------------------------------------------------------")
    out.append("DEPENDENCY RESOLUTION / COMPATIBILITY FAILURES")
    out.append("--------------------------------------------------------------------------------")
    if dep_failures:
        for ln in dep_failures[:60]:
            out.append(f"- {ln}")
    else:
        out.append("No dependency resolution failure markers detected.")
    out.append("")

    out.append("--------------------------------------------------------------------------------")
    out.append("WARNINGS & DEPRECATIONS")
    out.append("--------------------------------------------------------------------------------")
    if warnings_list:
        for ln in warnings_list:
            out.append(f"- {ln}")
    else:
        out.append("No warnings or deprecation messages detected.")
    out.append("")

    out.append("--------------------------------------------------------------------------------")
    out.append("GRADLE EXCEPTION & STACK TRACE EXCERPT")
    out.append("--------------------------------------------------------------------------------")
    if gradle_log.strip():
        exc_blocks = extract_exception_blocks(gradle_log, max_lines=220)
        if exc_blocks:
            out.extend(exc_blocks)
        else:
            out.append("No Gradle exception block detected. Showing tail of gradle-build.log:")
            out.extend(gradle_log.splitlines()[-80:])
    else:
        out.append("gradle-build.log was not produced (build did not reach Gradle or log was empty).")
    out.append("")

    if primary_log_file and primary_log_file != "gradle-build.log" and primary_log_text.strip():
        out.append("--------------------------------------------------------------------------------")
        out.append(f"FAILED STEP LOG EXCERPT ({primary_log_file})")
        out.append("--------------------------------------------------------------------------------")
        tail_lines = primary_log_text.splitlines()[-120:]
        out.extend(tail_lines)
        out.append("")

    final_report = redact("\n".join(out).rstrip() + "\n")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(final_report, encoding="utf-8")
    print(f"Wrote build diagnosis report to {output_path} ({len(final_report.encode('utf-8'))} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
