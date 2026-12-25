#!/bin/sh
# One small development APK. Existing SDK and JDK only; no Gradle/network/NDK.
set -eu
cd "$(dirname "$0")"
origin=${FREQ_ORIGIN:-http://localhost:8000}
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-"$HOME/Library/Android/sdk"}}
bt="$sdk/build-tools/36.0.0"
jar="$sdk/platforms/android-36/android.jar"
java_home=${JAVA_HOME:-$(/usr/libexec/java_home -v 17)}
export JAVA_HOME="$java_home"
export PATH="$JAVA_HOME/bin:$PATH"
for tool in aapt2 d8 zipalign apksigner; do
  test -x "$bt/$tool" || { echo "Installed Android Build Tools 36.0.0 required"; exit 3; }
done
test -f "$jar"
# Create temporary intermediates only; package, class output and signing
# metadata never touch user app data or install onto a device.
work=$(mktemp -d "${TMPDIR:-/tmp}/freq-android-build.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/res/xml" "$work/res/drawable-nodpi" "$work/res/values" "$work/res/values-v31" "$work/res/mipmap-anydpi-v26" "$work/res/mipmap-nodpi" "$work/generated" "$work/classes" "$work/dex"
mkdir -p build
test ! -L build && test ! -L build/FREQ-debug.apk && test ! -L build/freq-debug.keystore
python3 - "$origin" "$work" <<'PY'
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET
import sys
origin=sys.argv[1]
u=urlsplit(origin)
try: port=u.port
except ValueError: raise SystemExit("Invalid origin port")
if not u.hostname or u.username is not None or u.password is not None or u.query or u.fragment or u.path not in ("","/") or not (u.scheme=="https" or u.scheme=="http" and u.hostname in ("localhost","127.0.0.1")):
    raise SystemExit("Use a trusted HTTPS origin or localhost development origin, no LAN HTTP")
p=Path(sys.argv[2])
a="http://schemas.android.com/apk/res/android"
ET.register_namespace("android",a)
def at(k): return "{"+a+"}"+k
m=ET.Element("manifest",{"package":"fm.freq.family.hybrid.dev"})
ET.SubElement(m,"uses-sdk",{at("minSdkVersion"):"26",at("targetSdkVersion"):"36"})
for permission in ("android.permission.INTERNET","android.permission.RECORD_AUDIO"):
    ET.SubElement(m,"uses-permission",{at("name"):permission})
ET.SubElement(m,"uses-feature",{at("name"):"android.hardware.microphone",at("required"):"false"})
app=ET.SubElement(m,"application",{
    at("label"):"FREQ.",at("theme"):"@style/FREQTheme",
    at("icon"):"@mipmap/freq_launcher",at("allowBackup"):"false",at("fullBackupContent"):"false",
    at("usesCleartextTraffic"):"false",at("networkSecurityConfig"):"@xml/network_security_config",
    at("enableOnBackInvokedCallback"):"false",
})
ET.SubElement(app,"meta-data",{at("name"):"fm.freq.ORIGIN",at("value"):origin})
activity=ET.SubElement(app,"activity",{at("name"):".FREQHostActivity",at("exported"):"true",
    at("configChanges"):"orientation|screenSize|keyboardHidden",at("windowSoftInputMode"):"adjustResize"})
fil=ET.SubElement(activity,"intent-filter")
ET.SubElement(fil,"action",{at("name"):"android.intent.action.MAIN"})
ET.SubElement(fil,"category",{at("name"):"android.intent.category.LAUNCHER"})
ET.ElementTree(m).write(p/"AndroidManifest.xml",encoding="utf-8",xml_declaration=True)
network=ET.Element("network-security-config")
cfg=ET.SubElement(network,"base-config",{"cleartextTrafficPermitted":"false"})
anchors=ET.SubElement(cfg,"trust-anchors");ET.SubElement(anchors,"certificates",{"src":"system"})
if u.scheme=="http":
    local=ET.SubElement(network,"domain-config",{"cleartextTrafficPermitted":"true"})
    ET.SubElement(local,"domain",{"includeSubdomains":"false"}).text=u.hostname
ET.ElementTree(network).write(p/"res/xml/network_security_config.xml",encoding="utf-8",xml_declaration=True)
PY
# Original vector-based mark, standard adaptive launcher mask and native
# black splash; no external artwork.
xcrun swiftc -O ../scripts/make-brand-icon.swift -o "$work/icon"
"$work/icon" "$work/res/mipmap-nodpi/freq_launcher.png" 192
"$work/icon" "$work/res/drawable-nodpi/freq_icon_fg.png" 432 foreground
cat > "$work/res/mipmap-anydpi-v26/freq_launcher.xml" <<'XML'
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <background android:drawable="@color/freq_background"/>
  <foreground android:drawable="@drawable/freq_icon_fg"/>
</adaptive-icon>
XML
cat > "$work/res/values/theme.xml" <<'XML'
<resources>
  <color name="freq_background">#000000</color>
  <style name="FREQTheme" parent="@android:style/Theme.Material.NoActionBar">
    <item name="android:windowBackground">@color/freq_background</item>
    <item name="android:statusBarColor">@color/freq_background</item>
    <item name="android:navigationBarColor">@color/freq_background</item>
    <item name="android:windowLightStatusBar">false</item>
  </style>
</resources>
XML
cat > "$work/res/values-v31/theme.xml" <<'XML'
<resources>
  <style name="FREQTheme" parent="@android:style/Theme.Material.NoActionBar">
    <item name="android:windowBackground">@color/freq_background</item>
    <item name="android:statusBarColor">@color/freq_background</item>
    <item name="android:navigationBarColor">@color/freq_background</item>
    <item name="android:windowLightStatusBar">false</item>
    <item name="android:windowSplashScreenBackground">@color/freq_background</item>
    <item name="android:windowSplashScreenAnimatedIcon">@mipmap/freq_launcher</item>
  </style>
</resources>
XML
# Pure Java security logic regression independent of Android runtime.
javac -d "$work/classes" TrustedOrigin.java TrustedOriginTest.java
java -cp "$work/classes" fm.freq.family.hybrid.dev.TrustedOriginTest
# APK: aapt2 + javac + d8 + zipalign + apksigner; no third-party dependencies.
"$bt/aapt2" compile --dir "$work/res" -o "$work/res.zip"
"$bt/aapt2" link --manifest "$work/AndroidManifest.xml" -I "$jar" --java "$work/generated" \
  --min-sdk-version 26 --target-sdk-version 36 --version-code 2 --version-name 0.2.0 \
  --debug-mode -o "$work/base.apk" "$work/res.zip"
mkdir -p "$work/app-classes"
javac -source 8 -target 8 -classpath "$jar" -d "$work/app-classes" \
  TrustedOrigin.java FREQHostActivity.java "$work/generated/fm/freq/family/hybrid/dev/R.java"
jar cf "$work/classes.jar" -C "$work/app-classes" .
"$bt/d8" --lib "$jar" --min-api 26 --output "$work/dex" "$work/classes.jar"
(cd "$work/dex" && zip -q "$work/base.apk" classes.dex)
"$bt/zipalign" -f -p 4 "$work/base.apk" "$work/aligned.apk"
if [ ! -f build/freq-debug.keystore ]; then
    # Public, development-only keystore password; not a production signing key.
    umask 077
    keytool -genkeypair -keystore build/freq-debug.keystore -storepass android -keypass android \
      -alias androiddebugkey -dname "CN=FREQ Development,O=FREQ,C=IN" -keyalg RSA -keysize 2048 -validity 10000 >/dev/null 2>&1
fi
"$bt/apksigner" sign --ks build/freq-debug.keystore --ks-pass pass:android --key-pass pass:android \
  --ks-key-alias androiddebugkey --out "$work/FREQ-debug.apk" "$work/aligned.apk"
"$bt/apksigner" verify --verbose "$work/FREQ-debug.apk"
"$bt/zipalign" -c -p 4 "$work/FREQ-debug.apk"
mv "$work/FREQ-debug.apk" build/FREQ-debug.apk
echo "Build verified: $PWD/build/FREQ-debug.apk"
stat -f '%z bytes' build/FREQ-debug.apk
"$bt/aapt2" dump badging build/FREQ-debug.apk | grep -E '^package:|^sdkVersion:|^targetSdkVersion:|^uses-permission:|^launchable-activity:'
