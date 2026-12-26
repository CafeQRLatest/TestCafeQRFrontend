package com.cafeqr.app.printing;

import android.content.Context;
import com.getcapacitor.JSObject;

import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;

/**
 * PAX POS terminal built-in printer reflection adapter (drop-in NeptuneLiteApi JAR in android/app/libs/).
 */
public class PaxAdapter implements PrinterTransport {

  @Override
  public boolean supports(String connectionType) {
    return "PAX_INTERNAL".equalsIgnoreCase(connectionType);
  }

  @Override
  public void print(Context ctx, byte[] data, JSObject target) throws Exception {
    if (data == null || data.length == 0) {
      throw new IllegalArgumentException("Print data is empty");
    }

    Class<?> neptuneCls;
    try {
      Class.forName("com.pax.dal.IDAL");
      neptuneCls = Class.forName("com.pax.neptune.api.NeptuneUser");
    } catch (ClassNotFoundException e) {
      throw new IllegalStateException(
          "PAX Neptune SDK JAR not bundled. Drop NeptuneLiteApi JAR into android/app/libs/ to enable PAX_INTERNAL.");
    }

    Method getInstance = neptuneCls.getMethod("getInstance");
    Object user = getInstance.invoke(null);
    Object dal = neptuneCls.getMethod("getDal", Context.class).invoke(user, ctx);
    Object printer = dal.getClass().getMethod("getPrinter").invoke(dal);
    printer.getClass().getMethod("init").invoke(printer);
    printer.getClass().getMethod("printStr", String.class, String.class)
        .invoke(printer, new String(data, StandardCharsets.UTF_8), null);
    printer.getClass().getMethod("start").invoke(printer);
  }
}
