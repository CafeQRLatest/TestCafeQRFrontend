package com.cafeqr.app.printing;

import android.content.Context;
import com.getcapacitor.JSObject;

public interface PrinterTransport {
  boolean supports(String connectionType);
  void print(Context ctx, byte[] data, JSObject target) throws Exception;
}
