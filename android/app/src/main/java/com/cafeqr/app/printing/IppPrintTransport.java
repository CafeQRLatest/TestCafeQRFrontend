package com.cafeqr.app.printing;

import android.content.Context;

import com.getcapacitor.JSObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Minimal IPP/2.0 Print-Job transport over HTTP/HTTPS using HttpURLConnection.
 */
public class IppPrintTransport implements PrinterTransport {

  @Override
  public boolean supports(String connectionType) {
    return "IPP".equalsIgnoreCase(connectionType);
  }

  private static String optStr(JSObject target, String key) {
    if (target == null || !target.has(key) || target.isNull(key)) return null;
    String s = target.optString(key, "").trim();
    return (s.isEmpty() || "null".equalsIgnoreCase(s)) ? null : s;
  }

  private static void writeIppAttr(ByteArrayOutputStream out, int tag, String name, String value) {
    byte[] nameBytes = name.getBytes(StandardCharsets.UTF_8);
    byte[] valBytes = value.getBytes(StandardCharsets.UTF_8);
    out.write(tag);
    out.write((nameBytes.length >> 8) & 0xFF);
    out.write(nameBytes.length & 0xFF);
    out.write(nameBytes, 0, nameBytes.length);
    out.write((valBytes.length >> 8) & 0xFF);
    out.write(valBytes.length & 0xFF);
    out.write(valBytes, 0, valBytes.length);
  }

  @Override
  public void print(Context ctx, byte[] data, JSObject target) throws Exception {
    if (data == null || data.length == 0) {
      throw new IllegalArgumentException("Print data is empty");
    }

    String explicitUrl = optStr(target, "ippUrl");
    String httpUrl;
    String printerUri;

    if (explicitUrl != null) {
      printerUri = explicitUrl;
      if (explicitUrl.startsWith("ipp://")) {
        httpUrl = "http://" + explicitUrl.substring("ipp://".length());
      } else if (explicitUrl.startsWith("ipps://")) {
        httpUrl = "https://" + explicitUrl.substring("ipps://".length());
      } else {
        httpUrl = explicitUrl;
      }
    } else {
      String host = optStr(target, "host");
      if (host == null) host = optStr(target, "ip");
      if (host == null) {
        throw new IllegalArgumentException("IPP printer host or ippUrl is required");
      }
      int port = target != null && target.has("port") && !target.isNull("port")
          ? target.optInt("port", 631)
          : 631;
      if (port <= 0) port = 631;
      String path = optStr(target, "ippPath");
      if (path == null) path = "/ipp/print";
      if (!path.startsWith("/")) path = "/" + path;
      httpUrl = "http://" + host + ":" + port + path;
      printerUri = "ipp://" + host + ":" + port + path;
    }

    ByteArrayOutputStream packet = new ByteArrayOutputStream(256 + data.length);
    // IPP/2.0 Print-Job (0x0002), request-id = 1
    packet.write(0x02);
    packet.write(0x00);
    packet.write(0x00);
    packet.write(0x02);
    packet.write(0x00);
    packet.write(0x00);
    packet.write(0x00);
    packet.write(0x01);
    // Operation attributes group (0x01)
    packet.write(0x01);
    writeIppAttr(packet, 0x47, "attributes-charset", "utf-8");
    writeIppAttr(packet, 0x48, "attributes-natural-language", "en");
    writeIppAttr(packet, 0x45, "printer-uri", printerUri);
    // End of attributes tag (0x03)
    packet.write(0x03);
    packet.write(data, 0, data.length);

    byte[] payload = packet.toByteArray();

    HttpURLConnection conn = null;
    try {
      conn = (HttpURLConnection) new URL(httpUrl).openConnection();
      conn.setRequestMethod("POST");
      conn.setDoOutput(true);
      conn.setDoInput(true);
      conn.setConnectTimeout(5000);
      conn.setReadTimeout(10000);
      conn.setRequestProperty("Content-Type", "application/ipp");
      conn.setFixedLengthStreamingMode(payload.length);

      try (OutputStream os = conn.getOutputStream()) {
        os.write(payload);
        os.flush();
      }

      int httpStatus = conn.getResponseCode();
      InputStream respStream = (httpStatus >= 200 && httpStatus < 300)
          ? conn.getInputStream()
          : conn.getErrorStream();
      byte[] respBuf = new byte[64];
      int read = 0;
      if (respStream != null) {
        try (InputStream is = respStream) {
          read = is.read(respBuf);
        }
      }

      if (httpStatus < 200 || httpStatus >= 300) {
        throw new IllegalStateException("IPP HTTP error " + httpStatus + " from " + httpUrl);
      }

      if (read >= 4) {
        int ippStatus = ((respBuf[2] & 0xFF) << 8) | (respBuf[3] & 0xFF);
        if (ippStatus >= 0x0400) {
          throw new IllegalStateException(
              "IPP printer rejected Print-Job (status=0x" + Integer.toHexString(ippStatus) + ")");
        }
      }
    } finally {
      if (conn != null) {
        conn.disconnect();
      }
    }
  }
}
