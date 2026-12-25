import club.yunyu.yiqu.LanServer;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpServer;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;

/**
 * 测试用：在桌面 JVM 上启动 APK 内置大厅 LanServer，并暴露 /peers 便于 Node 脚本断言发现缓存。
 * 用法：java LanServerMain <wsPort> <discoveryPort> <controlPort> <deviceId> <deviceName>
 */
public class LanServerMain {
    public static void main(String[] args) throws Exception {
        int wsPort = Integer.parseInt(args[0]);
        int discoveryPort = Integer.parseInt(args[1]);
        int controlPort = Integer.parseInt(args[2]);
        String deviceId = args[3];
        String name = args[4];

        LanServer server = new LanServer(wsPort, discoveryPort, name, deviceId);
        server.startAndWait(5000);

        HttpServer http = HttpServer.create(new InetSocketAddress("127.0.0.1", controlPort), 0);
        http.createContext("/peers", new HttpHandler() {
            @Override
            public void handle(HttpExchange ex) {
                byte[] body = server.getPeers().toString().getBytes(StandardCharsets.UTF_8);
                try {
                    ex.getResponseHeaders().add("Content-Type", "application/json; charset=utf-8");
                    ex.sendResponseHeaders(200, body.length);
                    OutputStream os = ex.getResponseBody();
                    os.write(body);
                    os.close();
                } catch (Exception ignored) {}
            }
        });
        http.createContext("/shutdown", new HttpHandler() {
            @Override
            public void handle(HttpExchange ex) {
                try {
                    byte[] body = "bye".getBytes(StandardCharsets.UTF_8);
                    ex.sendResponseHeaders(200, body.length);
                    ex.getResponseBody().write(body);
                    ex.getResponseBody().close();
                } catch (Exception ignored) {}
                server.shutdown();
                http.stop(0);
                System.exit(0);
            }
        });
        http.start();
        System.out.println("READY " + server.getPort() + " " + server.getDeviceId());
        System.out.flush();
        Thread.sleep(Long.MAX_VALUE);
    }
}
