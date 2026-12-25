#!/bin/sh
# Creates a development simulator host, not an App Store binary. Does not install.
set -eu
cd "$(dirname "$0")"
origin=${FREQ_ORIGIN:-http://127.0.0.1:8000}
out=${1:-"$PWD/build/FREQ.app"}
python3 - "$origin" "$out" <<'PY'
import sys,urllib.parse,pathlib,plistlib
u=urllib.parse.urlsplit(sys.argv[1])
if not u.hostname or u.username or u.password or u.path not in ("","/") or u.query or u.fragment or not (u.scheme=="https" or u.scheme=="http" and u.hostname in ("127.0.0.1","localhost","::1")):
    raise SystemExit("Expected HTTPS origin or loopback simulator development origin")
p=pathlib.Path(sys.argv[2])
if p.exists() and (not p.is_dir() or p.is_symlink()): raise SystemExit("Unsafe output location")
p.mkdir(parents=True,exist_ok=True)
# A distinct development identifier and sandbox; never installs over another app.
with (p/"Info.plist").open("wb") as f:
    plistlib.dump({
      "CFBundleDevelopmentRegion":"en","CFBundleExecutable":"FREQ","CFBundleIdentifier":"fm.freq.family.hybrid.dev",
      "CFBundleDisplayName":"FREQ.","CFBundleName":"FREQ","CFBundlePackageType":"APPL",
      "CFBundleShortVersionString":"0.2.0","CFBundleVersion":"2","MinimumOSVersion":"18.0",
      "LSRequiresIPhoneOS":True,"UIDeviceFamily":[1,2],
      "UILaunchScreen":{},"UIUserInterfaceStyle":"Dark","UIViewControllerBasedStatusBarAppearance":True,
      "CFBundleIconFile":"AppIcon60x60",
      "CFBundleIcons":{"CFBundlePrimaryIcon":{"CFBundleIconFiles":["AppIcon60x60"],"UIPrerenderedIcon":True}},
      "CFBundleIcons~ipad":{"CFBundlePrimaryIcon":{"CFBundleIconFiles":["AppIcon60x60","AppIcon76x76","AppIcon83.5x83.5"],"UIPrerenderedIcon":True}},
      "UISupportedInterfaceOrientations":["UIInterfaceOrientationPortrait","UIInterfaceOrientationLandscapeLeft","UIInterfaceOrientationLandscapeRight"],
      "UISupportedInterfaceOrientations~ipad":["UIInterfaceOrientationPortrait","UIInterfaceOrientationPortraitUpsideDown","UIInterfaceOrientationLandscapeLeft","UIInterfaceOrientationLandscapeRight"],
      "NSMicrophoneUsageDescription":"Record a voice drop or private reply only when you tap Record.",
      "FREQOrigin":sys.argv[1],"NSAppTransportSecurity":{"NSAllowsLocalNetworking":True},
      "CFBundleSupportedPlatforms":["iPhoneSimulator"],
    },f,fmt=plistlib.FMT_XML)
PY
# Generate exact original mark at native output sizes, no raster scaling.
icon_tool=$(mktemp -d "${TMPDIR:-/tmp}/freq-icon-build.XXXXXXXX")
trap 'rm -rf "$icon_tool"' EXIT
xcrun swiftc -O ../scripts/make-brand-icon.swift -o "$icon_tool/icon"
"$icon_tool/icon" "$out/AppIcon60x60@2x.png" 120
"$icon_tool/icon" "$out/AppIcon60x60@3x.png" 180
"$icon_tool/icon" "$out/AppIcon76x76@2x.png" 152
"$icon_tool/icon" "$out/AppIcon83.5x83.5@2x.png" 167
"$icon_tool/icon" "$out/AppIcon1024.png" 1024
sdk=$(xcrun --sdk iphonesimulator --show-sdk-path)
arch=$(uname -m)
xcrun --sdk iphonesimulator swiftc -parse-as-library -O -target "$arch-apple-ios18.0-simulator" -sdk "$sdk" FREQHost.swift -framework UIKit -framework WebKit -o "$out/FREQ"
codesign --force --sign - "$out"
echo "Compiled simulator app: $out"
