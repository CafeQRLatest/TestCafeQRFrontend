package com.cafeqr.app.printing;

import android.content.Context;
import com.getcapacitor.JSObject;

import java.lang.reflect.Method;

/**
 * StarPRNT StarIO reflection adapter (drop-in StarIOPort3.1.jar in android/app/libs/).
 */
public class StarPrntAdapter implements PrinterTransport {

  @Override
  public boolean supports(String connectionType) {
    return "STAR_PRNT".equalsIgnoreCase(connectionType);
  }

  @Override
  public void print(Context ctx, byte[] data, JSObject target) throws Exception {
    if (data == null || data.length == 0) {
      throw new IllegalArgumentException("Print data is empty");
    }

    Class<?> portCls;
    try {
      portCls = Class.forName("com.starmicronics.stario.StarIOPort");
    } catch (ClassNotFoundException e) {
      throw new IllegalStateException(
          "StarPRNT SDK JAR not bundled. Drop StarIOPort3.1.jar into android/app/libs/ to enable STAR_PRNT.");
    }

    String portName = target != null ? target.optString("starPortName", "").trim() : "";
    if (portName.isEmpty() || "null".equalsIgnoreCase(portName)) {
      String host = target != null ? target.optString("host", "").trim() : "";
      if (!host.isEmpty() && !"null".equalsIgnoreCase(host)) {
        portName = "TCP:" + host;
      } else {
        String bt = target != null ? target.optString("btAddress", "").trim() : "";
        if (!bt.isEmpty() && !"null".equalsIgnoreCase(bt)) {
          portName = "BT:" + bt;
        }
      }
    }
    if (portName.isEmpty()) {
      throw new IllegalArgumentException("StarPRNT portName (TCP:<ip> or BT:<mac>) is required");
    }

    Method getPort = portCls.getMethod("getPort", String.class, String.class, int.class, Context.class);
    Object port = getPort.invoke(null, portName, "", 5000, ctx);
    if (port == null) {
      throw new IllegalStateException("StarIOPort.getPort returned null for " + portName);
    }
    try {
      Method writePort = portCls.getMethod("writePort", byte[].class, int.class, int.class);
      writePort.invoke(port, data, 0, data.length);
    } finally {
      try {
        Method releasePort = portCls.getMethod("releasePort", portCls);
        releasePort.invoke(null, port);
      } catch (Exception ignored) {}
    }
  }
}
