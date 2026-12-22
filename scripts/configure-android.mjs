/**
 * Configures the generated Capacitor Android project for Nurpii Mobile:
 * - Custom futuristic notification chime (res/raw/nurpii_chime.wav)
 * - Monochrome status bar icon (res/drawable/ic_stat_nurpii.png) & large notif icon
 * - Obsidian-cyan Nurpii launcher icons across mipmap-* directories
 * - Android 11-16 permissions for Voice (RECORD_AUDIO + Speech queries), Camera, Notifications & Exact Alarms
 * - Obsidian edge-to-edge dark status bar & navigation bar theme
 * - Optional release signingConfig when ANDROID_KEYSTORE_PATH is provided
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const androidRes = path.join(rootDir, 'android', 'app', 'src', 'main', 'res');
const manifestPath = path.join(rootDir, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function copyNotificationResources() {
  const rawDir = path.join(androidRes, 'raw');
  const drawableDir = path.join(androidRes, 'drawable');
  await fs.mkdir(rawDir, { recursive: true });
  await fs.mkdir(drawableDir, { recursive: true });

  await fs.copyFile(
    path.join(rootDir, 'android-resources', 'nurpii_chime.wav'),
    path.join(rawDir, 'nurpii_chime.wav')
  );
  await fs.copyFile(
    path.join(rootDir, 'android-resources', 'ic_stat_nurpii.png'),
    path.join(drawableDir, 'ic_stat_nurpii.png')
  );
  await fs.copyFile(
    path.join(rootDir, 'icons', 'icon-192.png'),
    path.join(drawableDir, 'ic_nurpii_notif.png')
  );
  console.log('Copied nurpii_chime.wav, ic_stat_nurpii.png, and ic_nurpii_notif.png');
}

async function copyLauncherIcons() {
  const stdIcon = path.join(rootDir, 'icons', 'icon-512.png');
  const maskIcon = path.join(rootDir, 'icons', 'icon-maskable-512.png');

  const mipmapDirs = [
    'mipmap-mdpi',
    'mipmap-hdpi',
    'mipmap-xhdpi',
    'mipmap-xxhdpi',
    'mipmap-xxxhdpi'
  ];

  for (const dirName of mipmapDirs) {
    const dir = path.join(androidRes, dirName);
    if (!(await exists(dir))) continue;
    await fs.copyFile(stdIcon, path.join(dir, 'ic_launcher.png'));
    await fs.copyFile(stdIcon, path.join(dir, 'ic_launcher_round.png'));
    await fs.copyFile(maskIcon, path.join(dir, 'ic_launcher_foreground.png'));
  }

  const bgPath = path.join(androidRes, 'values', 'ic_launcher_background.xml');
  await fs.writeFile(
    bgPath,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#070B11</color>\n</resources>\n`,
    'utf8'
  );
  console.log('Updated Android launcher icons with Nurpii Core.');
}

async function patchAndroidManifest() {
  let xml = await fs.readFile(manifestPath, 'utf8');

  const requiredPermissions = [
    'android.permission.INTERNET',
    'android.permission.RECORD_AUDIO',
    'android.permission.MODIFY_AUDIO_SETTINGS',
    'android.permission.CAMERA',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.SCHEDULE_EXACT_ALARM',
    'android.permission.USE_EXACT_ALARM',
    'android.permission.RECEIVE_BOOT_COMPLETED',
    'android.permission.VIBRATE',
    'android.permission.WAKE_LOCK'
  ];

  const missingPerms = requiredPermissions.filter((p) => !xml.includes(p));
  if (missingPerms.length > 0) {
    const block = missingPerms
      .map((p) => `    <uses-permission android:name="${p}" />`)
      .join('\n');
    xml = xml.replace('</manifest>', `${block}\n</manifest>`);
  }

  const optionalFeatures = [
    '    <uses-feature android:name="android.hardware.camera" android:required="false" />',
    '    <uses-feature android:name="android.hardware.microphone" android:required="false" />'
  ];
  for (const feat of optionalFeatures) {
    if (!xml.includes(feat.trim())) {
      xml = xml.replace('</manifest>', `${feat}\n</manifest>`);
    }
  }

  // Required on Android 11+ so SpeechRecognition & TextToSpeech can discover Google Speech Services
  if (!xml.includes('android.speech.RecognitionService')) {
    const queriesBlock = `    <queries>
        <intent>
            <action android:name="android.speech.RecognitionService" />
        </intent>
        <intent>
            <action android:name="android.intent.action.TTS_SERVICE" />
        </intent>
    </queries>`;
    xml = xml.replace('</manifest>', `${queriesBlock}\n</manifest>`);
  }

  await fs.writeFile(manifestPath, xml, 'utf8');
  console.log('Patched AndroidManifest.xml with voice, camera, speech query & alarm permissions.');
}

async function patchStyles() {
  const stylesPath = path.join(androidRes, 'values', 'styles.xml');
  if (!(await exists(stylesPath))) return;

  const stylesXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme" parent="Theme.AppCompat.DayNight.DarkActionBar">
        <item name="colorPrimary">#22D3EE</item>
        <item name="colorPrimaryDark">#070B11</item>
        <item name="colorAccent">#22D3EE</item>
        <item name="android:statusBarColor">#070B11</item>
        <item name="android:windowLightStatusBar">false</item>
        <item name="android:navigationBarColor">#070B11</item>
    </style>

    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:windowBackground">#070B11</item>
        <item name="android:statusBarColor">#070B11</item>
        <item name="android:windowLightStatusBar">false</item>
        <item name="android:navigationBarColor">#070B11</item>
    </style>

    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="android:background">#070B11</item>
    </style>
</resources>
`;
  await fs.writeFile(stylesPath, stylesXml, 'utf8');
  console.log('Patched values/styles.xml for obsidian dark status bar.');
}

async function patchBuildGradle() {
  const gradlePath = path.join(rootDir, 'android', 'app', 'build.gradle');
  if (!(await exists(gradlePath))) return;
  let gradle = await fs.readFile(gradlePath, 'utf8');
  gradle = gradle.replace(/versionCode\s+\d+/, 'versionCode 3');
  gradle = gradle.replace(/versionName\s+"[^"]+"/, 'versionName "1.2.0"');

  if (!gradle.includes('signingConfigs')) {
    const signingAndBuildTypes = `    signingConfigs {
        release {
            def ksPath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (ksPath != null && new File(ksPath).exists()) {
                storeFile file(ksPath)
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_KEY_PASSWORD")
                storeType "PKCS12"
            }
        }
    }
    buildTypes {
        release {
            signingConfig signingConfigs.release`;
    gradle = gradle.replace(/    buildTypes \{\s*\r?\n\s*release \{/, signingAndBuildTypes);
  }

  await fs.writeFile(gradlePath, gradle, 'utf8');
  console.log('Updated android/app/build.gradle with v1.0.0 and optional release signingConfig.');
}

async function main() {
  await copyNotificationResources();
  await copyLauncherIcons();
  await patchAndroidManifest();
  await patchStyles();
  await patchBuildGradle();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
