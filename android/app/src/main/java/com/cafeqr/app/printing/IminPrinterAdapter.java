package com.cafeqr.app.printing;

import android.content.Context;
import com.getcapacitor.JSObject;

import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;

/**
 * iMin built-in printer adapter using reflection against com.imin.printerlib.IminPrintUtils.
 */
public class IminPrinterAdapter implements PrinterTransport {

  @Override
  public boolean supports(String connectionType) {
    return "IMIN_INTERNAL".equalsIgnoreCase(connectionType);
  }

  @Override
  public void print(Context ctx, byte[] data, JSObject target) throws Exception {
    if (data == null || data.length == 0) {
      throw new IllegalArgumentException("Print data is empty");
    }

    Class<?> utilsClass;
    try {
      utilsClass = Class.forName("com.imin.printerlib.IminPrintUtils");
    } catch (ClassNotFoundException e) {
      throw new IllegalStateException(
          "iMin printer SDK (com.imin.printerlib.IminPrintUtils) is not bundled in android/app/libs/");
    }

    Method getInstance = utilsClass.getMethod("getInstance", Context.class);
    Object instance = getInstance.invoke(null, ctx);
    if (instance == null) {
      throw new IllegalStateException("IminPrintUtils.getInstance(ctx) returned null");
    }

    try {
      Method initPrinter = utilsClass.getMethod("initPrinter",
          Class.forName("com.imin.printerlib.IminPrintUtils$PrintConnectType"));
      Object[] enumConstants = initPrinter.getParameterTypes()[0].getEnumConstants();
      if (enumConstants != null && enumConstants.length > 0) {
        initPrinter.invoke(instance, enumConstants[0]);
      }
    } catch (Throwable ignored) {}

    try {
      Method sendRaw = utilsClass.getMethod("sendRAWData", byte[].class);
      sendRaw.invoke(instance, (Object) data);
      return;
    } catch (NoSuchMethodException ignored) {}

    try {
      Method printText = utilsClass.getMethod("printText", String.class);
      printText.invoke(instance, new String(data, StandardCharsets.UTF_8));
      return;
    } catch (NoSuchMethodException e) {
      throw new IllegalStateException("iMin SDK does not expose sendRAWData(byte[]) or printText(String)");
    }
  }
}
