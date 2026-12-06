window.MG = window.MG || {};

MG.Updater = (function () {
    const C = MG.CONSTANTS;
    const URL_STORAGE_KEY = 'monsif_mario_update_url';

    let swRegistration = null;
    let swUpdateWaiting = false;
    let lastRemoteInfo = null;
    let onUpdateDetectedCallback = null;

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
            return localStorage.getItem(URL_STORAGE_KEY) || 'version.json';
        } catch (e) {
            return 'version.json';
        }
    }

    function setSavedManifestUrl(url) {
        try {
            const clean = (url || '').trim() || 'version.json';
            localStorage.setItem(URL_STORAGE_KEY, clean);
            return clean;
        } catch (e) {
            return 'version.json';
        }
    }

    function init(onUpdateAvailable) {
        onUpdateDetectedCallback = onUpdateAvailable || null;

        if (typeof location !== 'undefined' && (location.protocol === 'http:' || location.protocol === 'https:') && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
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
            }).catch(() => {
                // Service worker registration optional
            });

            navigator.serviceWorker.addEventListener('controllerchange', () => {
                if (typeof location !== 'undefined' && location.reload) {
                    location.reload();
                }
            });
        }
    }

    async function checkForUpdates(customUrl) {
        const targetUrl = setSavedManifestUrl(customUrl || getSavedManifestUrl());
        const isFileProtocol = typeof location !== 'undefined' && location.protocol === 'file:';
        const isRelative = !/^https?:\/\//i.test(targetUrl);

        if (isFileProtocol && isRelative) {
            return {
                status: 'local-file',
                currentVersion: getCurrentVersion(),
                remote: null,
                message: 'تعمل اللعبة حالياً كملف محلي (file://). للتحقق التلقائي من التحديثات، شغّل اللعبة عبر خادم ويب أو أدخل رابط version.json البعيد أدناه.'
            };
        }

        if (typeof fetch !== 'function') {
            return {
                status: 'error',
                currentVersion: getCurrentVersion(),
                remote: null,
                message: 'المتصفح الحالي لا يدعم التحقق عبر الشبكة.'
            };
        }

        try {
            const sep = targetUrl.includes('?') ? '&' : '?';
            const res = await fetch(`${targetUrl}${sep}t=${Date.now()}`, { cache: 'no-store' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            lastRemoteInfo = data;

            const cmp = compareVersions(data.version, getCurrentVersion());
            const buildNewer = data.build && Number(data.build) > getCurrentBuild();

            if (cmp > 0 || buildNewer || swUpdateWaiting) {
                if (onUpdateDetectedCallback) onUpdateDetectedCallback({ source: 'manifest', remote: data });
                return {
                    status: 'update-available',
                    currentVersion: getCurrentVersion(),
                    remote: data,
                    message: `يتوفر إصدار جديد (${data.version}) جاهز للتثبيت!`
                };
            }

            return {
                status: 'up-to-date',
                currentVersion: getCurrentVersion(),
                remote: data,
                message: `أنت تستخدم أحدث إصدار (${getCurrentVersion()}).`
            };
        } catch (err) {
            return {
                status: 'error',
                currentVersion: getCurrentVersion(),
                remote: null,
                message: `تعذر الاتصال بخادم التحديثات: ${err.message}`
            };
        }
    }

    async function applyUpdate() {
        if (swRegistration && swRegistration.waiting) {
            swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
            return { action: 'sw-reload' };
        }

        if (lastRemoteInfo && lastRemoteInfo.downloadUrl) {
            window.open(lastRemoteInfo.downloadUrl, '_blank', 'noopener');
            return { action: 'download-url' };
        }

        if (typeof caches !== 'undefined' && caches.keys) {
            const keys = await caches.keys();
            await Promise.all(keys.map(k => caches.delete(k)));
        }

        if (swRegistration && swRegistration.update) {
            await swRegistration.update().catch(() => {});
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
