package com.monsif.mario;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "ApkUpdater")
public class ApkUpdaterPlugin extends Plugin {

    private static final String PACKAGE_ID = "com.monsif.mario";
    private static final long MAX_APK_SIZE = 200L * 1024L * 1024L;
    private static final int MAX_REDIRECTS = 6;

    private final ExecutorService executor =
            Executors.newSingleThreadExecutor();

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String apkUrl = call.getString("url");

        if (apkUrl == null || apkUrl.trim().isEmpty()) {
            call.reject("Missing APK URL");
            return;
        }

        try {
            validateHttpsUrl(new URI(apkUrl.trim()));
        } catch (Exception e) {
            call.reject("Invalid or insecure APK URL");
            return;
        }

        Context context = getContext();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !context.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent intent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + context.getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);

                JSObject result = new JSObject();
                result.put("needsPermission", true);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Cannot open installation permission settings", e);
            }
            return;
        }

        executor.execute(() -> {
            File apkFile = null;
            HttpURLConnection connection = null;

            try {
                File updateDir = new File(context.getCacheDir(), "apk_updates");

                if (!updateDir.exists() && !updateDir.mkdirs()) {
                    throw new Exception("Cannot create update directory");
                }

                apkFile = new File(updateDir, "update.apk");
                if (apkFile.exists() && !apkFile.delete()) {
                    throw new Exception("Cannot remove previous APK");
                }

                URI currentUri = new URI(apkUrl.trim());

                for (int redirects = 0; ; redirects++) {
                    validateHttpsUrl(currentUri);

                    URL url = currentUri.toURL();
                    connection = (HttpURLConnection) url.openConnection();
                    connection.setInstanceFollowRedirects(false);
                    connection.setConnectTimeout(15000);
                    connection.setReadTimeout(30000);
                    connection.setRequestProperty(
                            "User-Agent", "SuperMarioClassic-Android"
                    );

                    int status = connection.getResponseCode();

                    if (status == 301 || status == 302 || status == 303
                            || status == 307 || status == 308) {

                        if (redirects >= MAX_REDIRECTS) {
                            throw new Exception("Too many redirects");
                        }

                        String location = connection.getHeaderField("Location");
                        connection.disconnect();
                        connection = null;

                        if (location == null || location.trim().isEmpty()) {
                            throw new Exception("Redirect without Location");
                        }

                        currentUri = currentUri.resolve(location);
                        continue;
                    }

                    if (status < 200 || status >= 300) {
                        throw new Exception("HTTP error " + status);
                    }

                    break;
                }

                long contentLength = connection.getContentLengthLong();

                if (contentLength > MAX_APK_SIZE) {
                    throw new Exception("APK exceeds maximum allowed size");
                }

                try (InputStream input = new BufferedInputStream(
                            connection.getInputStream());
                     FileOutputStream output = new FileOutputStream(apkFile)) {

                    byte[] buffer = new byte[8192];
                    long downloaded = 0;
                    int lastPercent = -1;
                    int count;

                    while ((count = input.read(buffer)) != -1) {
                        downloaded += count;

                        if (downloaded > MAX_APK_SIZE) {
                            throw new Exception("APK exceeds maximum allowed size");
                        }

                        output.write(buffer, 0, count);

                        if (contentLength > 0) {
                            int percent = (int) (
                                    downloaded * 100 / contentLength
                            );

                            if (percent != lastPercent) {
                                lastPercent = percent;
                                JSObject progress = new JSObject();
                                progress.put("percent", percent);
                                notifyListeners("downloadProgress", progress);
                            }
                        }
                    }

                    output.flush();
                }

                if (!apkFile.isFile() || apkFile.length() < 4) {
                    throw new Exception("Downloaded APK is empty or incomplete");
                }

                verifyApk(context, apkFile);

                Uri apkUri = FileProvider.getUriForFile(
                        context,
                        context.getPackageName() + ".fileprovider",
                        apkFile
                );

                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(
                        apkUri,
                        "application/vnd.android.package-archive"
                );
                installIntent.addFlags(
                        Intent.FLAG_GRANT_READ_URI_PERMISSION
                                | Intent.FLAG_ACTIVITY_NEW_TASK
                );

                context.startActivity(installIntent);

                JSObject result = new JSObject();
                result.put("started", true);
                call.resolve(result);

            } catch (Exception e) {
                if (apkFile != null && apkFile.exists()) {
                    // Remove incomplete or invalid downloads.
                    apkFile.delete();
                }

                call.reject("APK update failed: " + e.getMessage(), e);

            } finally {
                if (connection != null) {
                    connection.disconnect();
                }
            }
        });
    }

    private void validateHttpsUrl(URI uri) throws Exception {
        if (uri == null
                || !"https".equalsIgnoreCase(uri.getScheme())
                || uri.getHost() == null
                || uri.getUserInfo() != null) {
            throw new Exception("Only valid HTTPS URLs are allowed");
        }
    }

    private void verifyApk(Context context, File apkFile) throws Exception {
        PackageManager pm = context.getPackageManager();

        PackageInfo archiveInfo = pm.getPackageArchiveInfo(
                apkFile.getAbsolutePath(),
                0
        );

        if (archiveInfo == null || archiveInfo.applicationInfo == null) {
            throw new Exception("Downloaded file is not a valid APK");
        }

        if (!PACKAGE_ID.equals(archiveInfo.packageName)) {
            throw new Exception("APK package ID does not match this application");
        }

        PackageInfo installedInfo = pm.getPackageInfo(
                context.getPackageName(),
                0
        );

        long installedVersion;
        long downloadedVersion;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            installedVersion = installedInfo.getLongVersionCode();
            downloadedVersion = archiveInfo.getLongVersionCode();
        } else {
            installedVersion = installedInfo.versionCode;
            downloadedVersion = archiveInfo.versionCode;
        }

        if (downloadedVersion <= installedVersion) {
            throw new Exception(
                    "Downloaded APK is not newer than the installed version"
            );
        }
    }
}
