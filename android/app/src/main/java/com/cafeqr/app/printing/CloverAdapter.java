package com.cafeqr.app.printing;

import android.content.Context;
import com.getcapacitor.JSObject;

import java.lang.reflect.Constructor;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;

/**
 * Clover POS built-in printer reflection adapter (drop-in clover-android-sdk AAR/JAR in android/app/libs/).
 */
public class CloverAdapter implements PrinterTransport {

  @Override
  public boolean supports(String connectionType) {
    return "CLOVER_INTERNAL".equalsIgnoreCase(connectionType);
  }

  @Override
  public void print(Context ctx, byte[] data, JSObject target) throws Exception {
    if (data == null || data.length == 0) {
      throw new IllegalArgumentException("Print data is empty");
    }

    Class<?> connectorCls;
    Class<?> textPrintJobCls;
    try {
      connectorCls = Class.forName("com.clover.sdk.v1.printer.PrinterConnector");
      textPrintJobCls = Class.forName("com.clover.sdk.v1.printer.job.TextPrintJob$Builder");
    } catch (ClassNotFoundException e) {
      throw new IllegalStateException(
          "Clover Android SDK not bundled. Drop clover-android-sdk AAR/JAR into android/app/libs/ to enable CLOVER_INTERNAL.");
    }

    Class<?> accountCls = Class.forName("com.clover.sdk.util.CloverAccount");
    Object account = accountCls.getMethod("getAccount", Context.class).invoke(null, ctx);
    Constructor<?> ctor = connectorCls.getConstructor(Context.class, Class.forName("android.accounts.Account"),
        Class.forName("com.clover.sdk.v1.ServiceConnector$OnServiceConnectedListener"));
    Object connector = ctor.newInstance(ctx, account, null);
    try {
      Object builder = textPrintJobCls.getConstructor().newInstance();
      textPrintJobCls.getMethod("text", String.class).invoke(builder, new String(data, StandardCharsets.UTF_8));
      Object job = textPrintJobCls.getMethod("build").invoke(builder);
      Method printMethod = job.getClass().getMethod("print", Context.class, Class.forName("android.accounts.Account"));
      printMethod.invoke(job, ctx, account);
    } finally {
      try {
        connectorCls.getMethod("disconnect").invoke(connector);
      } catch (Exception ignored) {}
    }
  }
}
