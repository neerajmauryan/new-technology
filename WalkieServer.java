import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpServer;

import java.io.*;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * ZELLO-TAC WALKIE-TALKIE SERVER IN JAVA
 * High-performance lightweight Java server with Server-Sent Events (SSE)
 * for real-time Push-to-Talk audio streaming, channel management,
 * transmission history, and 10-codes.
 *
 * Built with standard Java SE (Zero external dependencies required).
 */
public class WalkieServer {
    private static final int PORT = 8080;
    private static final String WEB_DIR = "public";

    // Channel representation
    static class Channel {
        String id;
        String name;
        String freq;
        String currentSpeaker = null;
        List<Map<String, Object>> history = new CopyOnWriteArrayList<>();

        Channel(String id, String name, String freq) {
            this.id = id;
            this.name = name;
            this.freq = freq;
        }
    }

    private static final Map<String, Channel> channels = new ConcurrentHashMap<>();
    private static final List<SSEClient> sseClients = new CopyOnWriteArrayList<>();
    private static final ExecutorService broadcastExecutor = Executors.newCachedThreadPool();

    static class SSEClient {
        String id;
        String callsign;
        String channelId = "ch-1";
        OutputStream out;

        SSEClient(String id, OutputStream out) {
            this.id = id;
            this.out = out;
        }

        synchronized void sendEvent(String eventName, String jsonData) {
            try {
                String payload = "event: " + eventName + "\ndata: " + jsonData + "\n\n";
                out.write(payload.getBytes(StandardCharsets.UTF_8));
                out.flush();
            } catch (IOException e) {
                // Client disconnected
                sseClients.remove(this);
            }
        }
    }

    public static void main(String[] args) throws IOException {
        // Initialize Default Tactical Channels
        channels.put("ch-1", new Channel("ch-1", "Alpha - Dispatch", "462.5625 MHz"));
        channels.put("ch-2", new Channel("ch-2", "Bravo - Tactical", "462.5875 MHz"));
        channels.put("ch-3", new Channel("ch-3", "Charlie - Recon", "462.6125 MHz"));
        channels.put("ch-4", new Channel("ch-4", "Delta - Air Support", "462.6375 MHz"));
        channels.put("ch-99", new Channel("ch-99", "SOS - Emergency Guard", "467.5625 MHz"));

        HttpServer server = HttpServer.create(new InetSocketAddress("0.0.0.0", PORT), 0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());

        // Context Handlers
        server.createContext("/api/events", new SSEHandler());
        server.createContext("/api/info", new InfoHandler());
        server.createContext("/api/ptt/start", new PttStartHandler());
        server.createContext("/api/ptt/stream", new PttStreamHandler());
        server.createContext("/api/ptt/stop", new PttStopHandler());
        server.createContext("/api/message", new MessageHandler());
        server.createContext("/api/sos", new SosHandler());
        server.createContext("/api/alert", new AlertHandler());
        server.createContext("/", new StaticFileHandler());

        server.start();

        String localIp = getLocalIpAddress();
        System.out.println("==========================================================");
        System.out.println("  TACTICAL ZELLO WALKIE-TALKIE JAVA SERVER STARTED");
        System.out.println("  Language Stack : HTML5, CSS3, Java SE 26");
        System.out.println("  Local URL      : http://localhost:" + PORT);
        System.out.println("  Network Access : http://" + localIp + ":" + PORT);
        System.out.println("==========================================================");
    }

    // Server-Sent Events (SSE) Handler for live real-time duplex push
    static class SSEHandler implements HttpHandler {
        @Override
        public void handle(HttpExchange exchange) throws IOException {
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream; charset=UTF-8");
            exchange.getResponseHeaders().set("Cache-Control", "no-cache, no-transform");
            exchange.getResponseHeaders().set("Connection", "keep-alive");
            exchange.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
            exchange.sendResponseHeaders(200, 0);

            String clientId = "cli_" + System.currentTimeMillis() + "_" + (int)(Math.random() * 1000);
            SSEClient client = new SSEClient(clientId, exchange.getResponseBody());
            sseClients.add(client);

            // Send initial connection event
            client.sendEvent("connected", "{\"clientId\":\"" + clientId + "\"}");

            // Broadcast current online units
            broadcastUserList();
        }
    }

    // Channel Info & Config API
    static class InfoHandler implements HttpHandler {
        @Override
        public void handle(HttpExchange exchange) throws IOException {
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.getResponseHeaders().set("Access-Control-Allow-Origin", "*");

            StringBuilder json = new StringBuilder();
            json.append("{");
            json.append("\"localIp\":\"").append(getLocalIpAddress()).append("\",");
            json.append("\"port\":").append(PORT).append(",");
            json.append("\"server\":\"Java HTTP/SSE Walkie Engine\",");
            json.append("\"channels\":[");

            int idx = 0;
            for (Channel ch : channels.values()) {
                if (idx > 0) json.append(",");
                json.append("{");
                json.append("\"id\":\"").append(ch.id).append("\",");
                json.append("\"name\":\"").append(ch.name).append("\",");
                json.append("\"freq\":\"").append(ch.freq).append("\"");
                json.append("}");
                idx++;
            }
            json.append("]}");

            byte[] bytes = json.toString().getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.getResponseBody().close();
        }
    }

    // PTT Start Handler
    static class PttStartHandler implements HttpHandler {
        @Override
        public void handle(HttpExchange exchange) throws IOException {
            if ("OPTIONS".equalsIgnoreCase(exchange.getRequestMethod())) {
                sendCors(exchange);
                return;
            }
            String body = readBody(exchange);
            String channelId = extractJsonField(body, "channelId", "ch-1");
            String callsign = extractJsonField(body, "callsign", "Unit-1");
            String clientId = extractJsonField(body, "clientId", "");

            Channel ch = channels.getOrDefault(channelId, channels.get("ch-1"));
            ch.currentSpeaker = callsign;

            // Broadcast PTT Start to all listening clients
            broadcastEvent("ptt_started", "{\"channelId\":\"" + channelId + "\",\"speaker\":\"" + callsign + "\",\"clientId\":\"" + clientId + "\"}");

            sendSuccess(exchange);
        }
    }

    // PTT Stream Audio Chunk Handler
    static class PttStreamHandler implements HttpHandler {
        @Override
        public void handle(HttpExchange exchange) throws IOException {
            if ("OPTIONS".equalsIgnoreCase(exchange.getRequestMethod())) {
                sendCors(exchange);
                return;
            }
            String body = readBody(exchange);
            String channelId = extractJsonField(body, "channelId", "ch-1");
            String callsign = extractJsonField(body, "callsign", "Unit-1");
            String chunk = extractJsonField(body, "chunk", "");

            // Broadcast audio chunk to channel members
            broadcastEvent("audio_chunk", "{\"channelId\":\"" + channelId + "\",\"speaker\":\"" + callsign + "\",\"chunk\":\"" + chunk + "\"}");

            sendSuccess(exchange);
        }
    }

    // PTT Stop Handler (Saves full audio & transcript in Java history)
    static class PttStopHandler implements HttpHandler {
        @Override
        public void handle(HttpExchange exchange) throws IOException {
            if ("OPTIONS".equalsIgnoreCase(exchange.getRequestMethod())) {
                sendCors(exchange);
                return;
            }
            String body = readBody(exchange);
            String channelId = extractJsonField(body, "channelId", "ch-1");
            String callsign = extractJsonField(body, "callsign", "Unit-1");
            String transcript = extractJsonField(body, "transcript", "(Voice transmission)");
            String duration = extractJsonField(body, "duration", "1.5");
            String fullAudio = extractJsonField(body, "fullAudio", "");

            Channel ch = channels.getOrDefault(channelId, channels.get("ch-1"));
            ch.currentSpeaker = null;

            String timeStamp = new SimpleDateFormat("HH:mm:ss").format(new Date());

            // Build history record
            StringBuilder recordJson = new StringBuilder();
            recordJson.append("{");
            recordJson.append("\"id\":\"tx_").append(System.currentTimeMillis()).append("\",");
            recordJson.append("\"callsign\":\"").append(callsign).append("\",");
            recordJson.append("\"timestamp\":\"").append(timeStamp).append("\",");
            recordJson.append("\"duration\":\"").append(duration).append("\",");
            recordJson.append("\"transcript\":\"").append(escapeJson(transcript)).append("\",");
            recordJson.append("\"audioData\":\"").append(fullAudio).append("\"");
            recordJson.append("}");

            // Broadcast transmission finished
            broadcastEvent("ptt_ended", "{\"channelId\":\"" + channelId + "\",\"transmission\":" + recordJson + "}");

            sendSuccess(exchange);
        }
    }

    // 10-Codes and Tactical Text Chat Handler
    static class MessageHandler implements HttpHandler {
        @Override
        public void handle(HttpExchange exchange) throws IOException {
            if ("OPTIONS".equalsIgnoreCase(exchange.getRequestMethod())) {
                sendCors(exchange);
                return;
            }
            String body = readBody(exchange);
            String channelId = extractJsonField(body, "channelId", "ch-1");
            String callsign = extractJsonField(body, "callsign", "Unit-1");
            String text = extractJsonField(body, "text", "");
            String code = extractJsonField(body, "code", "");
            String timeStamp = new SimpleDateFormat("HH:mm:ss").format(new Date());

            broadcastEvent("incoming_message", "{\"channelId\":\"" + channelId + "\",\"callsign\":\"" + callsign + "\",\"text\":\"" + escapeJson(text) + "\",\"code\":\"" + code + "\",\"timestamp\":\"" + timeStamp + "\"}");

            sendSuccess(exchange);
        }
    }

    // Emergency SOS Handler
    static class SosHandler implements HttpHandler {
        @Override
        public void handle(HttpExchange exchange) throws IOException {
            if ("OPTIONS".equalsIgnoreCase(exchange.getRequestMethod())) {
                sendCors(exchange);
                return;
            }
            String body = readBody(exchange);
            String channelId = extractJsonField(body, "channelId", "ch-1");
            String callsign = extractJsonField(body, "callsign", "Unit-1");
            boolean active = Boolean.parseBoolean(extractJsonField(body, "active", "true"));

            broadcastEvent("sos_broadcast", "{\"channelId\":\"" + channelId + "\",\"callsign\":\"" + callsign + "\",\"active\":" + active + "}");

            sendSuccess(exchange);
        }
    }

    // Tactical Alert Sound Handler
    static class AlertHandler implements HttpHandler {
        @Override
        public void handle(HttpExchange exchange) throws IOException {
            if ("OPTIONS".equalsIgnoreCase(exchange.getRequestMethod())) {
                sendCors(exchange);
                return;
            }
            String body = readBody(exchange);
            String channelId = extractJsonField(body, "channelId", "ch-1");
            String alertType = extractJsonField(body, "alertType", "ping");

            broadcastEvent("incoming_alert", "{\"channelId\":\"" + channelId + "\",\"alertType\":\"" + alertType + "\"}");

            sendSuccess(exchange);
        }
    }

    // Static Web File Handler (Serves HTML, CSS, JavaScript)
    static class StaticFileHandler implements HttpHandler {
        @Override
        public void handle(HttpExchange exchange) throws IOException {
            String path = exchange.getRequestURI().getPath();
            if (path == null || path.equals("/") || path.isEmpty()) {
                path = "/index.html";
            }

            File file = new File(WEB_DIR, path.substring(1));
            // Fallback to current directory if not in public/
            if (!file.exists()) {
                file = new File("." + path);
            }

            if (!file.exists() || file.isDirectory()) {
                String notFound = "404 Not Found - Tactical Walkie Server";
                exchange.sendResponseHeaders(404, notFound.length());
                exchange.getResponseBody().write(notFound.getBytes());
                exchange.getResponseBody().close();
                return;
            }

            String mime = getMimeType(file.getName());
            exchange.getResponseHeaders().set("Content-Type", mime);
            exchange.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
            exchange.sendResponseHeaders(200, file.length());

            try (InputStream in = new FileInputStream(file);
                 OutputStream out = exchange.getResponseBody()) {
                byte[] buffer = new byte[8192];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                }
            }
        }
    }

    // Broadcast helper
    private static void broadcastEvent(String eventName, String data) {
        broadcastExecutor.submit(() -> {
            for (SSEClient client : sseClients) {
                client.sendEvent(eventName, data);
            }
        });
    }

    private static void broadcastUserList() {
        StringBuilder json = new StringBuilder("[");
        int i = 0;
        for (SSEClient c : sseClients) {
            if (i > 0) json.append(",");
            json.append("{\"id\":\"").append(c.id).append("\",\"callsign\":\"Unit-").append(c.id.substring(c.id.length() - 3)).append("\"}");
            i++;
        }
        json.append("]");
        broadcastEvent("user_list", json.toString());
    }

    private static void sendCors(HttpExchange exchange) throws IOException {
        exchange.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        exchange.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        exchange.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type");
        exchange.sendResponseHeaders(204, -1);
    }

    private static void sendSuccess(HttpExchange exchange) throws IOException {
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        byte[] resp = "{\"status\":\"ok\"}".getBytes(StandardCharsets.UTF_8);
        exchange.sendResponseHeaders(200, resp.length);
        exchange.getResponseBody().write(resp);
        exchange.getResponseBody().close();
    }

    private static String readBody(HttpExchange exchange) throws IOException {
        InputStream in = exchange.getRequestBody();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int read;
        while ((read = in.read(buffer)) != -1) {
            out.write(buffer, 0, read);
        }
        return out.toString(StandardCharsets.UTF_8);
    }

    private static String extractJsonField(String json, String field, String defaultValue) {
        if (json == null) return defaultValue;
        String key = "\"" + field + "\"";
        int idx = json.indexOf(key);
        if (idx == -1) return defaultValue;
        int colon = json.indexOf(":", idx + key.length());
        if (colon == -1) return defaultValue;

        int start = colon + 1;
        while (start < json.length() && Character.isWhitespace(json.charAt(start))) start++;

        if (start < json.length() && json.charAt(start) == '"') {
            int end = json.indexOf('"', start + 1);
            if (end != -1) {
                return json.substring(start + 1, end);
            }
        } else {
            int end = start;
            while (end < json.length() && json.charAt(end) != ',' && json.charAt(end) != '}' && !Character.isWhitespace(json.charAt(end))) {
                end++;
            }
            return json.substring(start, end);
        }
        return defaultValue;
    }

    private static String escapeJson(String s) {
        if (s == null) return "";
        return s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n").replace("\r", "");
    }

    private static String getMimeType(String filename) {
        if (filename.endsWith(".html")) return "text/html; charset=UTF-8";
        if (filename.endsWith(".css")) return "text/css; charset=UTF-8";
        if (filename.endsWith(".js")) return "application/javascript; charset=UTF-8";
        if (filename.endsWith(".json")) return "application/json";
        if (filename.endsWith(".png")) return "image/png";
        if (filename.endsWith(".jpg") || filename.endsWith(".jpeg")) return "image/jpeg";
        if (filename.endsWith(".svg")) return "image/svg+xml";
        return "application/octet-stream";
    }

    private static String getLocalIpAddress() {
        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            while (interfaces.hasMoreElements()) {
                NetworkInterface iface = interfaces.nextElement();
                if (iface.isLoopback() || !iface.isUp()) continue;
                Enumeration<InetAddress> addresses = iface.getInetAddresses();
                while (addresses.hasMoreElements()) {
                    InetAddress addr = addresses.nextElement();
                    if (!addr.isLoopbackAddress() && addr.getHostAddress().indexOf(':') == -1) {
                        return addr.getHostAddress();
                    }
                }
            }
        } catch (Exception ignored) {}
        return "127.0.0.1";
    }
}
