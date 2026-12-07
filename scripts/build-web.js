const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'www');

const copyItems = [
    'index.html',
    'version.json',
    'sw.js',
    'assets',
    'css',
    'js'
];

function rmDir(dir) {
    if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

function copyRecursive(src, dest) {
    const stat = fs.statSync(src);
    if (stat.isDirectory()) {
        fs.mkdirSync(dest, { recursive: true });
        for (const entry of fs.readdirSync(src)) {
            copyRecursive(path.join(src, entry), path.join(dest, entry));
        }
    } else {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(src, dest);
    }
}

// 1. Build clean www/ bundle for Capacitor APK
rmDir(outDir);
fs.mkdirSync(outDir, { recursive: true });
for (const item of copyItems) {
    const src = path.join(root, item);
    if (fs.existsSync(src)) {
        copyRecursive(src, path.join(outDir, item));
    }
}

// 2. Sync versionName & versionCode into android/app/build.gradle if present
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const verJson = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
const versionName = verJson.version || pkg.version || '1.1.0';
const versionCode = Number(verJson.build) || 110;

const gradlePath = path.join(root, 'android', 'app', 'build.gradle');
if (fs.existsSync(gradlePath)) {
    let gradle = fs.readFileSync(gradlePath, 'utf8');
    gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
    gradle = gradle.replace(/versionName\s+"[^"]+"/, `versionName "${versionName}"`);
    fs.writeFileSync(gradlePath, gradle, 'utf8');
    console.log(`Synced Android version: ${versionName} (build ${versionCode})`);
}

console.log(`Built www/ bundle successfully (${copyItems.length} entries).`);
