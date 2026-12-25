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
      "CFBundleShortVersionString":"0.1.0","CFBundleVersion":"1","MinimumOSVersion":"18.0",
      "LSRequiresIPhoneOS":True,"UIDeviceFamily":[1,2],
      "UILaunchScreen":{},"UIViewControllerBasedStatusBarAppearance":True,
      "UISupportedInterfaceOrientations":["UIInterfaceOrientationPortrait","UIInterfaceOrientationLandscapeLeft","UIInterfaceOrientationLandscapeRight"],
      "UISupportedInterfaceOrientations~ipad":["UIInterfaceOrientationPortrait","UIInterfaceOrientationPortraitUpsideDown","UIInterfaceOrientationLandscapeLeft","UIInterfaceOrientationLandscapeRight"],
      "NSMicrophoneUsageDescription":"Record a voice drop or private reply only when you tap Record.",
      "FREQOrigin":sys.argv[1],"NSAppTransportSecurity":{"NSAllowsLocalNetworking":True},
      "CFBundleSupportedPlatforms":["iPhoneSimulator"],
    },f,fmt=plistlib.FMT_XML)
PY
sdk=$(xcrun --sdk iphonesimulator --show-sdk-path)
arch=$(uname -m)
xcrun --sdk iphonesimulator swiftc -parse-as-library -O -target "$arch-apple-ios18.0-simulator" -sdk "$sdk" FREQHost.swift -framework UIKit -framework WebKit -o "$out/FREQ"
codesign --force --sign - "$out"
echo "Compiled simulator app: $out"
