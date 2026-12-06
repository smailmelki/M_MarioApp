window.MG = window.MG || {};

MG.Updater = (function () {
    const C = MG.CONSTANTS;
    const URL_STORAGE_KEY = 'monsif_mario_update_url';

    let swRegistration = null;
    let swUpdateWaiting = false;
    let lastRemoteInfo = null;
    let onUpdateDetectedCallback = null;

    function getDefaultManifestUrl() {
        return C.GITHUB_REPO
            ? `https://api.github.com/repos/${C.GITHUB_REPO}/releases/latest`
            : 'version.json';
    }

    function isNativeAndroid() {
        return !!(
            typeof window !== 'undefined' &&
            window.Capacitor &&
            typeof window.Capacitor.isNativePlatform === 'function' &&
            window.Capacitor.isNativePlatform()
        );
    }

    function getCurrentVersion() {
        return C.APP_VERSION || '1.0.0';
    }

    function getCurrentBuild() {
        return C.APP_BUILD || 100;
    }

    function compareVersions(v1, v2) {
        const p1 = String(v1 || '0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
        const p2 = String(v2 || '0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
        const len = Math.max(p1.length, p2.length);
        for (let i = 0; i < len; i++) {
            const a = p1[i] || 0;
            const b = p2[i] || 0;
            if (a > b) return 1;
            if (a < b) return -1;
        }
        return 0;
    }

    function getSavedManifestUrl() {
        try {
            return localStorage.getItem(URL_STORAGE_KEY) || getDefaultManifestUrl();
        } catch (e) {
            return getDefaultManifestUrl();
        }
    }

    function setSavedManifestUrl(url) {
        try {
            const clean = (url || '').trim() || getDefaultManifestUrl();
            localStorage.setItem(URL_STORAGE_KEY, clean);
            return clean;
        } catch (e) {
            return getDefaultManifestUrl();
        }
    }

    function parseRemotePayload(data) {
        // GitHub Releases API format
        if (data && typeof data.tag_name === 'string') {
            const cleanVer = data.tag_name.replace(/^v/i, '');
            const apkAsset = Array.isArray(data.assets)
                ? data.assets.find(a => a && typeof a.name === 'string' && a.name.toLowerCase().endsWith('.apk'))
                : null;
            const notes = (data.body || '')
                .split(/\r?\n/)
                .map(line => line.replace(/^[-*•\s]+/, '').trim())
                .filter(Boolean);

            return {
                version: cleanVer,
                build: 0,
                releaseDate: data.published_at ? data.published_at.slice(0, 10) : '—',
                changelog: notes.length ? notes : [`إصدار جديد ${cleanVer} متاح على GitHub Releases`],
                apkUrl: apkAsset ? apkAsset.browser_download_url : '',
                downloadUrl: (apkAsset && apkAsset.browser_download_url) || data.html_url || ''
            };
        }

        // Standard version.json format
        return {
            version: String(data.version || '0.0.0').replace(/^v/i, ''),
            build: Number(data.build) || 0,
            releaseDate: data.releaseDate || '—',
            changelog: Array.isArray(data.changelog) ? data.changelog : [],
            apkUrl: data.apkUrl || '',
            downloadUrl: data.downloadUrl || ''
        };
    }

    function init(onUpdateAvailable) {
        onUpdateDetectedCallback = onUpdateAvailable || null;

        if (!isNativeAndroid() && typeof location !== 'undefined' && (location.protocol === 'http:' || location.protocol === 'https:') && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
            navigator.serviceWorker.register('sw.js').then((reg) => {
                swRegistration = reg;
                if (reg.waiting) {
                    swUpdateWaiting = true;
                    if (onUpdateDetectedCallback) onUpdateDetectedCallback({ source: 'sw' });
                }
                reg.addEventListener('updatefound', () => {
                    const nw = reg.installing;
                    if (!nw) return;
                    nw.addEventListener('statechange', () => {
                        if (nw.state === 'installed' && navigator.serviceWorker.controller) {
                            swUpdateWaiting = true;
                            if (onUpdateDetectedCallback) onUpdateDetectedCallback({ source: 'sw' });
                        }
                    });
                });
            }).catch(() => {});

            navigator.serviceWorker.addEventListener('controllerchange', () => {
                if (typeof location !== 'undefined' && location.reload) {
                    location.reload();
                }
            });
        }

        // Silent background check on launch when running as Android APK or web
        if (typeof fetch === 'function' && (isNativeAndroid() || (typeof location !== 'undefined' && location.protocol !== 'file:'))) {
            checkForUpdates().catch(() => {});
        }
    }

    async function checkForUpdates(customUrl) {
        const targetUrl = setSavedManifestUrl(customUrl || getSavedManifestUrl());
        const isFileProtocol = typeof location !== 'undefined' && location.protocol === 'file:';
        const isRelative = !/^https?:\/\//i.test(targetUrl);

        if (isFileProtocol && isRelative && !isNativeAndroid()) {
            return {
                status: 'local-file',
                currentVersion: getCurrentVersion(),
                remote: null,
                message: 'تعمل اللعبة حالياً كملف محلي (file://). للتحقق من التحديثات أدخل رابط GitHub Releases أو version.json.'
            };
        }

        if (typeof fetch !== 'function') {
            return {
                status: 'error',
                currentVersion: getCurrentVersion(),
                remote: null,
                message: 'البيئة الحالية لا تدعم التحقق عبر الشبكة.'
            };
        }

        try {
            const isGithubApi = targetUrl.includes('api.github.com');
            const fetchUrl = isGithubApi ? targetUrl : `${targetUrl}${targetUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;
            const res = await fetch(fetchUrl, {
                cache: 'no-store',
                headers: isGithubApi ? { Accept: 'application/vnd.github+json' } : undefined
            });
            if (res.status === 404 && isGithubApi) {
                return {
                    status: 'up-to-date',
                    currentVersion: getCurrentVersion(),
                    remote: null,
                    message: `لا توجد إصدارات منشورة بعد على GitHub Releases. الإصدار الحالي (${getCurrentVersion()}).`
                };
            }
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const raw = await res.json();
            const parsed = parseRemotePayload(raw);
            lastRemoteInfo = parsed;

            const cmp = compareVersions(parsed.version, getCurrentVersion());
            const buildNewer = parsed.build > 0 && parsed.build > getCurrentBuild();

            if (cmp > 0 || buildNewer || swUpdateWaiting) {
                if (onUpdateDetectedCallback) onUpdateDetectedCallback({ source: 'manifest', remote: parsed });
                return {
                    status: 'update-available',
                    currentVersion: getCurrentVersion(),
                    remote: parsed,
                    message: `يتوفر إصدار جديد (${parsed.version}) جاهز للتنزيل والتثبيت!`
                };
            }

            return {
                status: 'up-to-date',
                currentVersion: getCurrentVersion(),
                remote: parsed,
                message: `أنت تستخدم أحدث إصدار (${getCurrentVersion()}).`
            };
        } catch (err) {
            return {
                status: 'error',
                currentVersion: getCurrentVersion(),
                remote: null,
                message: `تعذر التحقق من التحديثات: ${err.message}`
            };
        }
    }

    async function applyUpdate(onProgress) {
        // 1. Native Android APK in-app download & install
        const apkUrl = lastRemoteInfo && (lastRemoteInfo.apkUrl || (lastRemoteInfo.downloadUrl && lastRemoteInfo.downloadUrl.endsWith('.apk') ? lastRemoteInfo.downloadUrl : ''));
        if (isNativeAndroid() && apkUrl) {
            const apkPlugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ApkUpdater;
            if (apkPlugin && typeof apkPlugin.downloadAndInstall === 'function') {
                let listenerHandle = null;
                if (typeof apkPlugin.addListener === 'function' && typeof onProgress === 'function') {
                    listenerHandle = await apkPlugin.addListener('downloadProgress', (ev) => {
                        onProgress(ev && typeof ev.percent === 'number' ? ev.percent : 0);
                    });
                }
                try {
                    const result = await apkPlugin.downloadAndInstall({ url: apkUrl });
                    if (result && result.needsPermission) {
                        return { action: 'needs-permission' };
                    }
                    return { action: 'android-installer' };
                } finally {
                    if (listenerHandle && typeof listenerHandle.remove === 'function') {
                        listenerHandle.remove();
                    }
                }
            }
            window.open(apkUrl, '_system');
            return { action: 'download-url' };
        }

        // 2. Service Worker PWA update
        if (swRegistration && swRegistration.waiting) {
            swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
            return { action: 'sw-reload' };
        }

        // 3. Direct release/APK download URL on web
        if (lastRemoteInfo && lastRemoteInfo.downloadUrl) {
            window.open(lastRemoteInfo.downloadUrl, '_blank', 'noopener');
            return { action: 'download-url' };
        }

        // 4. Cache clear & reload fallback
        if (typeof caches !== 'undefined' && caches.keys) {
            const keys = await caches.keys();
            await Promise.all(keys.map(k => caches.delete(k)));
        }
        if (typeof location !== 'undefined' && location.reload) {
            location.reload();
        }
        return { action: 'reload' };
    }

    function exportBackup() {
        const payload = {
            app: 'Super Mario Classic - Monsif',
            exportedAt: new Date().toISOString(),
            version: getCurrentVersion(),
            saveData: MG.Storage.get()
        };
        return JSON.stringify(payload, null, 2);
    }

    function importBackup(jsonText) {
        const parsed = JSON.parse(jsonText);
        const data = parsed && parsed.saveData ? parsed.saveData : parsed;
        if (!data || typeof data !== 'object' || typeof data.unlockedWorld !== 'number') {
            throw new Error('ملف النسخة الاحتياطية غير صالح');
        }
        localStorage.setItem('monsif_mario_classic_save_v1', JSON.stringify(data));
        return true;
    }

    return {
        init,
        isNativeAndroid,
        getCurrentVersion,
        getCurrentBuild,
        compareVersions,
        getSavedManifestUrl,
        setSavedManifestUrl,
        checkForUpdates,
        applyUpdate,
        exportBackup,
        importBackup
    };
})();
