package com.cafeqr.app.printing;

import android.content.Context;
import com.getcapacitor.JSObject;

import java.lang.reflect.Constructor;
import java.lang.reflect.Method;

/**
 * Epson ePOS SDK reflection adapter (drop-in ePOS2.jar / AAR in android/app/libs/).
 */
public class EpsonEposAdapter implements PrinterTransport {

  @Override
  public boolean supports(String connectionType) {
    return "EPSON_EPOS".equalsIgnoreCase(connectionType);
  }

  @Override
  public void print(Context ctx, byte[] data, JSObject target) throws Exception {
    if (data == null || data.length == 0) {
      throw new IllegalArgumentException("Print data is empty");
    }

    Class<?> printerCls;
    try {
      printerCls = Class.forName("com.epson.epos2.printer.Printer");
    } catch (ClassNotFoundException e) {
      throw new IllegalStateException(
          "Epson ePOS SDK AAR/JAR not bundled. Drop ePOS2.jar into android/app/libs/ to enable EPSON_EPOS.");
    }

    String targetStr = target != null ? target.optString("epsonTarget", "").trim() : "";
    if (targetStr.isEmpty() || "null".equalsIgnoreCase(targetStr)) {
      String host = target != null ? target.optString("host", "").trim() : "";
      if (!host.isEmpty() && !"null".equalsIgnoreCase(host)) {
        targetStr = "TCP:" + host;
      } else {
        String bt = target != null ? target.optString("btAddress", "").trim() : "";
        if (!bt.isEmpty() && !"null".equalsIgnoreCase(bt)) {
          targetStr = "BT:" + bt;
        }
      }
    }
    if (targetStr.isEmpty()) {
      throw new IllegalArgumentException("Epson ePOS target (TCP:<ip> or BT:<mac>) is required");
    }

    int series = target != null ? target.optInt("epsonSeries", 0) : 0;
    int modelLang = target != null ? target.optInt("epsonLang", 0) : 0;
    Constructor<?> ctor = printerCls.getConstructor(int.class, int.class, Context.class);
    Object printer = ctor.newInstance(series, modelLang, ctx);
    try {
      Method connect = printerCls.getMethod("connect", String.class, int.class);
      connect.invoke(printer, targetStr, 5000);
      Method addCommand = printerCls.getMethod("addCommand", byte[].class);
      addCommand.invoke(printer, (Object) data);
      Method sendData = printerCls.getMethod("sendData", int.class);
      sendData.invoke(printer, 5000);
    } finally {
      try {
        printerCls.getMethod("disconnect").invoke(printer);
      } catch (Exception ignored) {}
      try {
        printerCls.getMethod("clearCommandBuffer").invoke(printer);
      } catch (Exception ignored) {}
    }
  }
}
