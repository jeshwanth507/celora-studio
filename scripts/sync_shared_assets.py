#!/usr/bin/env python3
"""Single-source sync for shared Web -> Mobile & Windows Desktop assets (prevents drift).

Usage:
  python scripts/sync_shared_assets.py          # Copy canonical web assets into mobile/www/ and desktop/www/
  python scripts/sync_shared_assets.py --check  # Fail with exit code 1 if any copy has drifted
"""
import argparse
import filecmp
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

SHARED_PAIRS = [
    # --- Web -> Android Mobile (Capacitor) ---
    ("assets/static/js/celora-pro-engine.js", "mobile/www/celora-pro-engine.js"),
    ("assets/static/css/celora-motion.css", "mobile/www/celora-motion.css"),
    ("assets/static/js/celora-lottie.js", "mobile/www/celora-lottie.js"),
    ("assets/static/js/vendor/lottie_light.min.js", "mobile/www/vendor/lottie_light.min.js"),
    ("assets/static/lottie/celora-processing.json", "mobile/www/lottie/celora-processing.json"),
    ("assets/static/js/celora-motion.js", "mobile/www/celora-motion.js"),
    ("assets/static/js/celora-shared-fx.js", "mobile/www/celora-shared-fx.js"),
    ("assets/static/css/celora-shared-fx.css", "mobile/www/celora-shared-fx.css"),
    ("assets/static/js/celora-ui-kit.js", "mobile/www/celora-ui-kit.js"),
    ("assets/static/fonts/ClashDisplay-Variable.woff2", "mobile/www/fonts/ClashDisplay-Variable.woff2"),
    ("assets/static/fonts/GeneralSans-Variable.woff2", "mobile/www/fonts/GeneralSans-Variable.woff2"),
    ("assets/static/fonts/JetBrainsMono-Variable.woff2", "mobile/www/fonts/JetBrainsMono-Variable.woff2"),
    ("assets/static/favicon.svg", "mobile/www/icon.svg"),
    ("assets/static/icon-512.png", "mobile/www/icon-512.png"),
    ("assets/static/css/celora-micro.css", "mobile/www/celora-micro.css"),
    ("assets/static/js/celora-micro.js", "mobile/www/celora-micro.js"),
    ("assets/static/css/celora-ivory-lime.css", "mobile/www/celora-ivory-lime.css"),
    ("assets/static/css/celora-text-studio.css", "mobile/www/celora-text-studio.css"),
    ("assets/static/js/celora-text-studio.js", "mobile/www/celora-text-studio.js"),

    # --- Web -> Windows Desktop (Tauri v2, 100% offline Darkroom + Text Studio) ---
    ("assets/static/css/celora-theme.css", "desktop/www/css/celora-theme.css"),
    ("assets/static/css/celora-studio.css", "desktop/www/css/celora-studio.css"),
    ("assets/static/css/celora-motion.css", "desktop/www/css/celora-motion.css"),
    ("assets/static/css/celora-shared-fx.css", "desktop/www/css/celora-shared-fx.css"),
    ("assets/static/css/celora-micro.css", "desktop/www/css/celora-micro.css"),
    ("assets/static/css/celora-ivory-lime.css", "desktop/www/css/celora-ivory-lime.css"),
    ("assets/static/css/celora-text-studio.css", "desktop/www/css/celora-text-studio.css"),
    ("assets/static/js/celora-ui-kit.js", "desktop/www/js/celora-ui-kit.js"),
    ("assets/static/js/celora-text-studio.js", "desktop/www/js/celora-text-studio.js"),
    ("assets/static/js/celora-pro-engine.js", "desktop/www/js/celora-pro-engine.js"),
    ("assets/static/js/celora-motion.js", "desktop/www/js/celora-motion.js"),
    ("assets/static/js/vendor/lottie_light.min.js", "desktop/www/js/vendor/lottie_light.min.js"),
    ("assets/static/js/celora-lottie.js", "desktop/www/js/celora-lottie.js"),
    ("assets/static/js/celora-studio-app.js", "desktop/www/js/celora-studio-app.js"),
    ("assets/static/js/celora-shared-fx.js", "desktop/www/js/celora-shared-fx.js"),
    ("assets/static/js/celora-theme.js", "desktop/www/js/celora-theme.js"),
    ("assets/static/js/celora-micro.js", "desktop/www/js/celora-micro.js"),
    ("assets/static/lottie/celora-processing.json", "desktop/www/lottie/celora-processing.json"),
    ("assets/static/fonts/ClashDisplay-Variable.woff2", "desktop/www/fonts/ClashDisplay-Variable.woff2"),
    ("assets/static/fonts/GeneralSans-Variable.woff2", "desktop/www/fonts/GeneralSans-Variable.woff2"),
    ("assets/static/fonts/JetBrainsMono-Variable.woff2", "desktop/www/fonts/JetBrainsMono-Variable.woff2"),
    ("assets/static/favicon.png", "desktop/www/favicon.png"),
    ("assets/static/favicon.svg", "desktop/www/favicon.svg"),
    ("assets/static/icon-512.png", "desktop/www/icon-512.png"),
]


def main() -> int:
    parser = argparse.ArgumentParser(description="Sync or verify shared Celora Web/Mobile/Desktop assets.")
    parser.add_argument("--check", action="store_true", help="Check parity without modifying files.")
    args = parser.parse_args()

    drifted = []
    for src_rel, dst_rel in SHARED_PAIRS:
        src = ROOT / src_rel
        dst = ROOT / dst_rel
        if not src.is_file():
            print(f"MISSING SOURCE: {src_rel}", file=sys.stderr)
            return 2
        if args.check:
            if not dst.is_file() or not filecmp.cmp(src, dst, shallow=False):
                drifted.append((src_rel, dst_rel))
        else:
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
            print(f"SYNCED: {src_rel} -> {dst_rel}")

    if args.check:
        if drifted:
            for s, d in drifted:
                print(f"DRIFT DETECTED: {d} differs from {s}", file=sys.stderr)
            print("Run `python scripts/sync_shared_assets.py` to resync.", file=sys.stderr)
            return 1
        print(f"OK: All {len(SHARED_PAIRS)} shared Web/Mobile/Desktop assets are in sync.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
