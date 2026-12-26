package club.yunyu.yiqu;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.net.wifi.WifiManager;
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

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Executors;

/** 原生能力：内置局域网大厅、局域网自动发现、多镜像升级安装、屏幕常亮 */
@CapacitorPlugin(name = "YiqiNative")
public class YiqiNativePlugin extends Plugin {

    /* ── 内置局域网大厅：每台设备自己就是棋社主机，同一 Wi-Fi 下自动互联，无需电脑 ── */
    private static final Object LAN_LOCK = new Object();
    private static LanServer sLanServer;
    private static WifiManager.MulticastLock sMulticastLock;

    @PluginMethod
    public void startLanServer(PluginCall call) {
        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                LanServer s = ensureLanServer();
                JSObject ret = lanInfoJson(s);
                runOnUi(() -> call.resolve(ret));
            } catch (Exception e) {
                runOnUi(() -> call.reject(e.getMessage() == null ? e.toString() : e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void getLanInfo(PluginCall call) {
        startLanServer(call);
    }

    /* 同网段最近活跃的其它设备（原生发现线程每 1.5 秒广播一次探测并缓存应答），供前端选举大厅主机 */
    @PluginMethod
    public void getPeers(PluginCall call) {
        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                ensureLanServer();
                LanServer s = sLanServer;
                JSONArray raw = s != null ? s.getPeers() : new JSONArray();
                JSArray peers = new JSArray();
                for (int i = 0; i < raw.length(); i++) peers.put(raw.getJSONObject(i));
                JSObject ret = new JSObject();
                ret.put("peers", peers);
                runOnUi(() -> call.resolve(ret));
            } catch (Exception e) {
                runOnUi(() -> call.reject(e.getMessage() == null ? e.toString() : e.getMessage()));
            }
        });
    }

    private LanServer ensureLanServer() throws Exception {
        synchronized (LAN_LOCK) {
            if (sLanServer != null) return sLanServer;
            Context ctx = getContext().getApplicationContext();
            SharedPreferences sp = ctx.getSharedPreferences("yiqi_lan", Context.MODE_PRIVATE);
            String did = sp.getString("device_id", "");
            if (did == null || did.length() < 8) {
                did = LanServer.randomHex(8);
                sp.edit().putString("device_id", did).apply();
            }
            String name = resolveDeviceName(ctx);
            Exception last = null;
            for (int p = LanServer.DEFAULT_PORT; p <= LanServer.DEFAULT_PORT + 10; p++) {
                try {
                    LanServer s = new LanServer(p, LanServer.DEFAULT_DISCOVERY_PORT, name, did);
                    s.startAndWait(1800);
                    sLanServer = s;
                    break;
                } catch (Exception e) {
                    last = e;
                }
            }
            if (sLanServer == null) throw last != null ? last : new Exception("内置大厅启动失败");
            try {
                WifiManager wm = (WifiManager) ctx.getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    sMulticastLock = wm.createMulticastLock("yunyu-yiqu-lan");
                    sMulticastLock.setReferenceCounted(false);
                    sMulticastLock.acquire();
                }
            } catch (Exception ignored) {}
            return sLanServer;
        }
    }

    private static String resolveDeviceName(Context ctx) {
        String name = null;
        try {
            if (Build.VERSION.SDK_INT >= 25) {
                name = Settings.Global.getString(ctx.getContentResolver(), Settings.Global.DEVICE_NAME);
            }
        } catch (Exception ignored) {}
        if (name == null || name.trim().isEmpty()) name = Build.MODEL;
        if (name == null || name.trim().isEmpty()) name = "Android";
        return name.trim();
    }

    private JSObject lanInfoJson(LanServer s) {
        JSObject o = new JSObject();
        o.put("port", s.getPort());
        o.put("discoveryPort", s.getDiscoveryPort());
        o.put("deviceId", s.getDeviceId());
        o.put("name", s.getDeviceName());
        List<String> ips = LanServer.lanAddresses();
        o.put("lanIp", ips.isEmpty() ? "127.0.0.1" : ips.get(0));
        o.put("running", true);
        return o;
    }

    @PluginMethod
    public void getVersion(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager()
                    .getPackageInfo(getContext().getPackageName(), 0);
            String v = info.versionName;
            long code = Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
            JSObject ret = new JSObject();
            ret.put("version", v == null ? "1.0.0" : v);
            ret.put("code", code);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("获取版本失败", e);
        }
    }

    /* 局域网自动发现：向 UDP 3001 广播探测包，收集中继服务的应答
     * 同一 Wi-Fi 下无需手动填写服务器地址 */
    @PluginMethod
    public void discoverServer(PluginCall call) {
        int timeoutMs = Math.max(600, Math.min(6000, call.getInt("timeoutMs", 2000)));
        int udpPort = call.getInt("port", 3001);
        Executors.newSingleThreadExecutor().execute(() -> {
            List<JSObject> servers = new ArrayList<>();
            DatagramSocket socket = null;
            WifiManager.MulticastLock lock = null;
            try {
                WifiManager wm = (WifiManager) getContext().getApplicationContext()
                        .getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    lock = wm.createMulticastLock("yunyu-discovery");
                    lock.setReferenceCounted(false);
                    lock.acquire();
                }
            } catch (Exception ignored) {}
            try {
                socket = new DatagramSocket();
                socket.setBroadcast(true);
                byte[] probe = "YUNYU_YIQU_DISCOVER".getBytes(StandardCharsets.UTF_8);
                Set<String> targets = new LinkedHashSet<>();
                targets.add("255.255.255.255");
                targets.add("127.0.0.1");
                try {
                    Enumeration<NetworkInterface> ifs = NetworkInterface.getNetworkInterfaces();
                    while (ifs != null && ifs.hasMoreElements()) {
                        NetworkInterface nif = ifs.nextElement();
                        if (!nif.isUp() || nif.isLoopback()) continue;
                        for (InterfaceAddress ia : nif.getInterfaceAddresses()) {
                            InetAddress b = ia.getBroadcast();
                            if (b instanceof Inet4Address) targets.add(b.getHostAddress());
                            InetAddress addr = ia.getAddress();
                            if (addr instanceof Inet4Address) {
                                String h = addr.getHostAddress();
                                int idx = h.lastIndexOf('.');
                                if (idx > 0) targets.add(h.substring(0, idx) + ".255");
                            }
                        }
                    }
                } catch (Exception ignored) {}
                for (String t : targets) {
                    try {
                        InetAddress dst = InetAddress.getByName(t);
                        socket.send(new DatagramPacket(probe, probe.length, dst, udpPort));
                    } catch (Exception ignored) {}
                }
                long deadline = System.currentTimeMillis() + timeoutMs;
                Set<String> seen = new LinkedHashSet<>();
                byte[] buf = new byte[2048];
                while (System.currentTimeMillis() < deadline && servers.size() < 4) {
                    int remain = (int) Math.max(80, deadline - System.currentTimeMillis());
                    socket.setSoTimeout(Math.min(remain, 400));
                    DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                    try {
                        socket.receive(pkt);
                    } catch (SocketTimeoutException te) {
                        continue;
                    }
                    try {
                        String text = new String(pkt.getData(), pkt.getOffset(), pkt.getLength(), StandardCharsets.UTF_8);
                        JSONObject obj = new JSONObject(text);
                        if (!"yunyu-yiqu".equals(obj.optString("app"))) continue;
                        String host = pkt.getAddress().getHostAddress();
                        int port = obj.optInt("port", 3000);
                        if (!seen.add(host + ":" + port)) continue;
                        JSObject s = new JSObject();
                        s.put("host", host);
                        s.put("port", port);
                        s.put("name", obj.optString("name", ""));
                        servers.add(s);
                    } catch (Exception ignored) {}
                }
            } catch (Exception ignored) {
            } finally {
                if (socket != null) { try { socket.close(); } catch (Exception ignored) {} }
                if (lock != null) { try { lock.release(); } catch (Exception ignored) {} }
            }
            JSArray arr = new JSArray();
            for (JSObject s : servers) arr.put(s);
            JSObject ret = new JSObject();
            ret.put("servers", arr);
            runOnUi(() -> call.resolve(ret));
        });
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
                    } catch (InstallBlockedException e) {
                        /* 安装被系统限制（未授权「安装未知应用」）：换镜像重新下载解决不了问题，
                         * 立即返回并让用户授权后走 installCached 续装（安装包已在缓存且校验通过） */
                        String msg = "INSTALL_BLOCKED::" + e.getMessage();
                        runOnUi(() -> call.reject(msg));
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

    /* 续装缓存安装包：downloadAndInstall 校验通过后 APK 留在 cache/yiqi-update.apk，
     * 用户在系统设置授权「安装未知应用」后，无需重新下载直接调起安装 */
    @PluginMethod
    public void installCached(PluginCall call) {
        Context ctx = getContext();
        File apk = new File(ctx.getCacheDir(), "yiqi-update.apk");
        if (!apk.exists() || apk.length() < 1024) {
            call.reject("缓存安装包不存在或已失效，请重新下载");
            return;
        }
        try {
            install(apk);
            call.resolve();
        } catch (InstallBlockedException e) {
            call.reject("INSTALL_BLOCKED::" + e.getMessage());
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
        }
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
            long lastNotify = 0;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                md.update(buf, 0, n);
                total += n;
                /* 下载进度推给 JS（节流 300ms），驱动升级面板进度条 */
                long now = System.currentTimeMillis();
                if (expectedSize > 0 && now - lastNotify > 300) {
                    JSObject d = new JSObject();
                    d.put("percent", (int) Math.min(99, total * 100 / expectedSize));
                    notifyListeners("downloadProgress", d);
                    lastNotify = now;
                }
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
            throw new InstallBlockedException("系统未允许本应用安装应用：已打开授权设置页，请开启「允许安装未知应用」后返回，点击「继续安装」");
        }
        Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(intent);
    }

    /* 系统限制安装（Android 8+ 默认不允许 App 自装 APK）与下载失败分开处理 */
    private static class InstallBlockedException extends Exception {
        InstallBlockedException(String msg) { super(msg); }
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
