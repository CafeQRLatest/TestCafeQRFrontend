package com.cafeqr.app.printing;

import android.content.Context;
import com.getcapacitor.JSObject;

import java.util.Arrays;
import java.util.List;

/**
 * Delegates vendor SDK / internal POS printer transports.
 */
public class VendorSdkRegistry implements PrinterTransport {

  private final List<PrinterTransport> adapters = Arrays.asList(
      new SunmiPrinterAdapter(),
      new IminPrinterAdapter(),
      new EpsonEposAdapter(),
      new StarPrntAdapter(),
      new PaxAdapter(),
      new CloverAdapter()
  );

  @Override
  public boolean supports(String connectionType) {
    for (PrinterTransport adapter : adapters) {
      if (adapter.supports(connectionType)) return true;
    }
    return false;
  }

  @Override
  public void print(Context ctx, byte[] data, JSObject target) throws Exception {
    String connectionType = target != null ? target.optString("connectionType", "") : "";
    for (PrinterTransport adapter : adapters) {
      if (adapter.supports(connectionType)) {
        adapter.print(ctx, data, target);
        return;
      }
    }
    throw new UnsupportedOperationException("No vendor SDK adapter for " + connectionType);
  }
}
