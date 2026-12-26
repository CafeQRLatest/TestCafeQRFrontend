package com.cafeqr.app.printing;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.os.IBinder;
import android.os.Parcel;

import com.getcapacitor.JSObject;

import java.lang.reflect.Method;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Sunmi built-in thermal printer adapter.
 * Binds both woyou.aidlservice.jiuiv5 and com.sunmi.peripheral.printer packages
 * using raw IBinder.transact (or bundled Stub reflection if present).
 */
public class SunmiPrinterAdapter implements PrinterTransport {

  private static final String PKG_WOYOU = "woyou.aidlservice.jiuiv5";
  private static final String ACTION_WOYOU = "woyou.aidlservice.jiuiv5.IWoyouService";
  private static final String PKG_PERIPHERAL = "com.sunmi.peripheral.printer";
  private static final String ACTION_INNER = "com.sunmi.peripheral.printer.InnerPrinterService";

  @Override
  public boolean supports(String connectionType) {
    return "SUNMI_INTERNAL".equalsIgnoreCase(connectionType);
  }

  @Override
  public void print(Context ctx, byte[] data, JSObject target) throws Exception {
    if (data == null || data.length == 0) {
      throw new IllegalArgumentException("Print data is empty");
    }

    String[][] candidates = new String[][]{
        { PKG_WOYOU, ACTION_WOYOU },
        { PKG_PERIPHERAL, ACTION_INNER },
        { PKG_PERIPHERAL, ACTION_WOYOU }
    };

    Exception lastError = null;
    for (String[] cand : candidates) {
      try {
        if (tryBindAndSend(ctx, cand[0], cand[1], data)) {
          return;
        }
      } catch (Exception e) {
        lastError = e;
      }
    }

    throw new IllegalStateException(
        "Sunmi built-in printer service unavailable on this device"
            + (lastError != null ? ": " + lastError.getMessage() : ""));
  }

  private boolean tryBindAndSend(Context ctx, String pkg, String action, byte[] data) throws Exception {
    final CountDownLatch latch = new CountDownLatch(1);
    final AtomicReference<IBinder> binderRef = new AtomicReference<>(null);

    ServiceConnection conn = new ServiceConnection() {
      @Override
      public void onServiceConnected(ComponentName name, IBinder service) {
        binderRef.set(service);
        latch.countDown();
      }

      @Override
      public void onServiceDisconnected(ComponentName name) {
        binderRef.set(null);
      }
    };

    Intent intent = new Intent(action);
    intent.setPackage(pkg);
    boolean bound = false;
    try {
      bound = ctx.bindService(intent, conn, Context.BIND_AUTO_CREATE);
      if (!bound) return false;

      if (!latch.await(3000, TimeUnit.MILLISECONDS)) {
        return false;
      }

      IBinder binder = binderRef.get();
      if (binder == null) {
        return false;
      }

      if (tryReflectSendRaw(binder, data)) {
        return true;
      }

      String descriptor = binder.getInterfaceDescriptor();
      if (descriptor == null || descriptor.trim().isEmpty()) {
        descriptor = ACTION_WOYOU;
      }

      int txSendRaw = descriptor.contains("SunmiPrinterService")
          ? (IBinder.FIRST_CALL_TRANSACTION + 11)
          : (IBinder.FIRST_CALL_TRANSACTION + 10);

      Parcel dataParcel = Parcel.obtain();
      Parcel replyParcel = Parcel.obtain();
      try {
        dataParcel.writeInterfaceToken(descriptor);
        dataParcel.writeByteArray(data);
        dataParcel.writeStrongBinder(null);
        boolean ok = binder.transact(txSendRaw, dataParcel, replyParcel, 0);
        if (!ok) {
          throw new IllegalStateException("Sunmi IBinder transact returned false for " + descriptor);
        }
        replyParcel.readException();
        return true;
      } finally {
        replyParcel.recycle();
        dataParcel.recycle();
      }
    } finally {
      if (bound) {
        try { ctx.unbindService(conn); } catch (Exception ignored) {}
      }
    }
  }

  private boolean tryReflectSendRaw(IBinder binder, byte[] data) {
    String[] stubClasses = new String[]{
        "woyou.aidlservice.jiuiv5.IWoyouService$Stub",
        "com.sunmi.peripheral.printer.SunmiPrinterService$Stub"
    };
    for (String clsName : stubClasses) {
      try {
        Class<?> stubCls = Class.forName(clsName);
        Method asIntf = stubCls.getMethod("asInterface", IBinder.class);
        Object iface = asIntf.invoke(null, binder);
        if (iface == null) continue;
        for (Method m : iface.getClass().getMethods()) {
          if ("sendRAWData".equals(m.getName()) && m.getParameterTypes().length == 2) {
            m.invoke(iface, data, null);
            return true;
          }
        }
      } catch (Throwable ignored) {}
    }
    return false;
  }
}
