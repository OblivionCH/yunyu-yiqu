package club.yunyu.yiqu;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.view.WindowManager;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.Executors;

/** 原生升级与安装：多镜像自动切换 + SHA-256 校验 + 系统安装 */
@CapacitorPlugin(name = "YiqiNative")
public class YiqiNativePlugin extends Plugin {

    @PluginMethod
    public void getVersion(PluginCall call) {
        try {
            String v = getContext().getPackageManager()
                    .getPackageInfo(getContext().getPackageName(), 0).versionName;
            JSObject ret = new JSObject();
            ret.put("version", v == null ? "1.0.0" : v);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("获取版本失败", e);
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        JSArray urls = call.getArray("urls");
        String sha256 = call.getString("sha256");
        long expectedSize = call.getLong("size", 0L);
        if (urls == null || urls.length() == 0 || sha256 == null || sha256.isEmpty()) {
            call.reject("缺少镜像地址或 SHA-256 校验值");
            return;
        }
        Executors.newSingleThreadExecutor().execute(() -> {
            String lastError = "所有镜像均下载失败";
            try {
                for (int i = 0; i < urls.length(); i++) {
                    String url = urls.getString(i);
                    try {
                        File apk = download(url, sha256, expectedSize);
                        install(apk);
                        runOnUi(() -> call.resolve());
                        return;
                    } catch (Exception e) {
                        lastError = e.getMessage() == null ? e.toString() : e.getMessage();
                    }
                }
                String err = lastError;
                runOnUi(() -> call.reject(err));
            } catch (Exception e) {
                runOnUi(() -> call.reject(e.getMessage() == null ? e.toString() : e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void keepAwake(PluginCall call) {
        runOnUi(() -> {
            getBridge().getActivity().getWindow()
                    .addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    @PluginMethod
    public void allowSleep(PluginCall call) {
        runOnUi(() -> {
            getBridge().getActivity().getWindow()
                    .clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    @PluginMethod
    public void openUnknownSources(PluginCall call) {
        runOnUi(() -> {
            if (Build.VERSION.SDK_INT >= 26) {
                Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName()));
                getContext().startActivity(intent);
            }
            call.resolve();
        });
    }

    private File download(String url, String sha256, long expectedSize) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(20000);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestMethod("GET");
        int code = conn.getResponseCode();
        if (code != 200) throw new Exception("HTTP " + code + " · " + url);
        Context ctx = getContext();
        File tmp = new File(ctx.getCacheDir(), "yiqi-update.apk");
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        long total = 0;
        try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(tmp)) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                md.update(buf, 0, n);
                total += n;
            }
        } finally {
            conn.disconnect();
        }
        String hash = hex(md.digest());
        if (!hash.equalsIgnoreCase(sha256)) {
            tmp.delete();
            throw new Exception("SHA-256 校验失败 · " + url);
        }
        if (expectedSize > 0 && total != expectedSize) {
            tmp.delete();
            throw new Exception("文件大小不符 · " + url);
        }
        return tmp;
    }

    private void install(File apk) throws Exception {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= 26 && !ctx.getPackageManager().canRequestPackageInstalls()) {
            Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            throw new Exception("请先在系统设置中允许本应用安装未知来源应用，再点击更新");
        }
        Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(intent);
    }

    private static String hex(byte[] data) {
        StringBuilder sb = new StringBuilder(data.length * 2);
        for (byte b : data) sb.append(String.format("%02x", b & 0xff));
        return sb.toString();
    }

    private void runOnUi(Runnable r) {
        getBridge().getActivity().runOnUiThread(r);
    }
}
