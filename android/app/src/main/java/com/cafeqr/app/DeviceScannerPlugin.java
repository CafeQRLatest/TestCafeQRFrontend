package com.cafeqr.app;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@CapacitorPlugin(name = "DeviceScanner")
public class DeviceScannerPlugin extends Plugin {

  private static final UUID SPP_UUID =
      UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

  private static final class ScannerPreset {
    final String id;
    final String label;
    final String action;
    final String extra;

    ScannerPreset(String id, String label, String action, String extra) {
      this.id = id;
      this.label = label;
      this.action = action;
      this.extra = extra;
    }
  }

  private static final Map<String, ScannerPreset> PRESETS;
  static {
    Map<String, ScannerPreset> map = new LinkedHashMap<>();
    map.put("ZEBRA", new ScannerPreset("ZEBRA", "Zebra DataWedge",
        "com.cafeqr.scanner.ACTION_SCAN", "com.symbol.datawedge.data_string"));
    map.put("HONEYWELL", new ScannerPreset("HONEYWELL", "Honeywell Scan Intent",
        "com.honeywell.decode.intent.action.EDIT_DATA", "data"));
    map.put("NEWLAND", new ScannerPreset("NEWLAND", "Newland Scan Intent",
        "nlscan.action.SCANNER_RESULT", "SCAN_BARCODE1"));
    map.put("UROVO", new ScannerPreset("UROVO", "Urovo / iData Decode",
        "android.intent.ACTION_DECODE_DATA", "barcode_string"));
    map.put("SUNMI", new ScannerPreset("SUNMI", "Sunmi Hardware Scanner",
        "com.sunmi.scanner.ACTION_DATA_CODE_RECEIVED", "data"));
    map.put("IMIN", new ScannerPreset("IMIN", "iMin Hardware Scanner",
        "com.imin.scanner.api.ACTION_SCANNER_DATA", "decode_data_str"));
    PRESETS = Collections.unmodifiableMap(map);
  }

  private static final List<String> FALLBACK_EXTRAS = Arrays.asList(
      "data",
      "com.symbol.datawedge.data_string",
      "SCAN_BARCODE1",
      "barcode_string",
      "decode_data_str"
  );

  private static final List<String> SYMBOLOGY_EXTRAS = Arrays.asList(
      "com.symbol.datawedge.label_type",
      "symbology",
      "codeType",
      "aimId"
  );

  private final Object intentLock = new Object();
  private BroadcastReceiver intentReceiver = null;

  // Strictly isolated from DevicePrinterPlugin.BT_LOCK and DevicePrinterPlugin.socketCache
  private final Object btScannerLock = new Object();
  private volatile boolean btScannerRunning = false;
  private BluetoothSocket btScannerSocket = null;
  private Thread btScannerThread = null;

  @PluginMethod()
  public void getPresets(PluginCall call) {
    JSArray arr = new JSArray();
    for (ScannerPreset p : PRESETS.values()) {
      JSObject item = new JSObject();
      item.put("id", p.id);
      item.put("label", p.label);
      item.put("action", p.action);
      item.put("extra", p.extra);
      arr.put(item);
    }
    JSObject out = new JSObject();
    out.put("presets", arr);
    call.resolve(out);
  }

  @PluginMethod()
  public void startIntentListener(PluginCall call) {
    String presetKey = call.getString("preset", "");
    ScannerPreset preset = presetKey != null
        ? PRESETS.get(presetKey.trim().toUpperCase(Locale.ROOT))
        : null;

    List<String> actions = new ArrayList<>();
    JSArray actionsArr = call.getArray("actions");
    if (actionsArr != null) {
      for (int i = 0; i < actionsArr.length(); i++) {
        String act = actionsArr.optString(i, "").trim();
        if (!act.isEmpty() && !"null".equalsIgnoreCase(act)) {
          actions.add(act);
        }
      }
    }
    if (actions.isEmpty() && preset != null) {
      actions.add(preset.action);
    }
    if (actions.isEmpty()) {
      call.reject("Intent action or valid preset is required");
      return;
    }

    Set<String> extras = new LinkedHashSet<>();
    JSArray extrasArr = call.getArray("dataExtras");
    if (extrasArr != null) {
      for (int i = 0; i < extrasArr.length(); i++) {
        String key = extrasArr.optString(i, "").trim();
        if (!key.isEmpty() && !"null".equalsIgnoreCase(key)) {
          extras.add(key);
        }
      }
    }
    if (preset != null) {
      extras.add(preset.extra);
    }
    extras.addAll(FALLBACK_EXTRAS);
    final List<String> resolvedExtras = new ArrayList<>(extras);

    synchronized (intentLock) {
      unregisterIntentReceiverLocked();

      BroadcastReceiver receiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
          if (intent == null) return;
          String code = extractCode(intent, resolvedExtras);
          if (code == null || code.isEmpty()) return;

          String symbology = extractSymbology(intent);
          JSObject payload = new JSObject();
          payload.put("code", code);
          payload.put("symbology", symbology);
          payload.put("source", "intent");
          payload.put("action", intent.getAction() != null ? intent.getAction() : "");
          notifyListeners("hardwareScan", payload);
        }
      };

      IntentFilter filter = new IntentFilter();
      for (String act : actions) {
        filter.addAction(act);
      }

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        getContext().registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED);
      } else {
        getContext().registerReceiver(receiver, filter);
      }
      intentReceiver = receiver;
    }

    JSObject out = new JSObject();
    out.put("listening", true);
    JSArray activeActions = new JSArray();
    for (String act : actions) activeActions.put(act);
    out.put("actions", activeActions);
    call.resolve(out);
  }

  @PluginMethod()
  public void stopIntentListener(PluginCall call) {
    synchronized (intentLock) {
      unregisterIntentReceiverLocked();
    }
    JSObject out = new JSObject();
    out.put("stopped", true);
    call.resolve(out);
  }

  @PluginMethod()
  public void connectBtScanner(PluginCall call) {
    String rawAddress = call.getString("address");
    if (rawAddress == null || rawAddress.trim().isEmpty()) {
      call.reject("Bluetooth scanner address is required");
      return;
    }
    final String normalizedAddress = rawAddress.trim().toUpperCase(Locale.ROOT);

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_CONNECT)
          != PackageManager.PERMISSION_GRANTED) {
        call.reject("BLUETOOTH_CONNECT permission not granted");
        return;
      }
    }

    BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
    if (adapter == null || !adapter.isEnabled()) {
      call.reject("Bluetooth adapter is disabled or unavailable");
      return;
    }

    getBridge().execute(() -> {
      try {
        stopBtScannerInternal();

        try { adapter.cancelDiscovery(); } catch (Exception ignored) {}
        BluetoothDevice device = adapter.getRemoteDevice(normalizedAddress);
        BluetoothSocket socket;
        try {
          socket = device.createInsecureRfcommSocketToServiceRecord(SPP_UUID);
        } catch (Exception e) {
          socket = device.createRfcommSocketToServiceRecord(SPP_UUID);
        }
        socket.connect();

        synchronized (btScannerLock) {
          btScannerSocket = socket;
          btScannerRunning = true;
          final BluetoothSocket activeSocket = socket;
          btScannerThread = new Thread(() -> runBtReaderLoop(activeSocket), "CafeQR-BT-Scanner");
          btScannerThread.setDaemon(true);
          btScannerThread.start();
        }

        JSObject out = new JSObject();
        out.put("connected", true);
        out.put("address", normalizedAddress);
        call.resolve(out);
      } catch (Exception e) {
        stopBtScannerInternal();
        call.reject(e.getMessage() != null ? e.getMessage() : "BT_SCANNER_CONNECT_FAILED", e);
      }
    });
  }

  @PluginMethod()
  public void disconnectBtScanner(PluginCall call) {
    stopBtScannerInternal();
    JSObject out = new JSObject();
    out.put("disconnected", true);
    call.resolve(out);
  }

  @Override
  protected void handleOnDestroy() {
    synchronized (intentLock) {
      unregisterIntentReceiverLocked();
    }
    stopBtScannerInternal();
    super.handleOnDestroy();
  }

  private void unregisterIntentReceiverLocked() {
    if (intentReceiver != null) {
      try {
        getContext().unregisterReceiver(intentReceiver);
      } catch (Exception ignored) {}
      intentReceiver = null;
    }
  }

  private void stopBtScannerInternal() {
    Thread threadToJoin;
    synchronized (btScannerLock) {
      btScannerRunning = false;
      if (btScannerSocket != null) {
        try { btScannerSocket.close(); } catch (Exception ignored) {}
        btScannerSocket = null;
      }
      threadToJoin = btScannerThread;
      btScannerThread = null;
    }
    if (threadToJoin != null && threadToJoin != Thread.currentThread()) {
      threadToJoin.interrupt();
      try { threadToJoin.join(300); } catch (InterruptedException ignored) {}
    }
  }

  private void runBtReaderLoop(BluetoothSocket socket) {
    ByteArrayOutputStream lineBuf = new ByteArrayOutputStream(128);
    long lastByteAt = 0L;
    byte[] tmp = new byte[256];

    try {
      InputStream is = socket.getInputStream();
      while (btScannerRunning && socket.isConnected()) {
        int avail = is.available();
        if (avail > 0) {
          int read = is.read(tmp, 0, Math.min(tmp.length, avail));
          if (read < 0) break;
          if (read > 0) {
            lastByteAt = System.currentTimeMillis();
            for (int i = 0; i < read; i++) {
              byte b = tmp[i];
              if (b == '\r' || b == '\n') {
                flushBtBuffer(lineBuf);
              } else {
                lineBuf.write(b);
              }
            }
          }
        } else {
          if (lineBuf.size() > 0 && (System.currentTimeMillis() - lastByteAt) >= 50L) {
            flushBtBuffer(lineBuf);
          }
          try {
            Thread.sleep(15L);
          } catch (InterruptedException e) {
            break;
          }
        }
      }
    } catch (Exception ignored) {
    } finally {
      flushBtBuffer(lineBuf);
      synchronized (btScannerLock) {
        if (btScannerSocket == socket) {
          btScannerRunning = false;
          try { socket.close(); } catch (Exception ignored) {}
          btScannerSocket = null;
        }
      }
    }
  }

  private void flushBtBuffer(ByteArrayOutputStream buf) {
    if (buf.size() == 0) return;
    String code = new String(buf.toByteArray(), StandardCharsets.UTF_8).trim();
    buf.reset();
    if (code.isEmpty()) return;

    JSObject payload = new JSObject();
    payload.put("code", code);
    payload.put("symbology", "");
    payload.put("source", "bt-spp");
    notifyListeners("hardwareScan", payload);
  }

  private static String extractCode(Intent intent, List<String> extras) {
    for (String key : extras) {
      try {
        String str = intent.getStringExtra(key);
        if (str != null) {
          String trimmed = str.trim();
          if (!trimmed.isEmpty()) return trimmed;
        }
        byte[] raw = intent.getByteArrayExtra(key);
        if (raw != null && raw.length > 0) {
          String decoded = new String(raw, StandardCharsets.UTF_8).trim();
          if (!decoded.isEmpty()) return decoded;
        }
      } catch (Exception ignored) {}
    }
    return null;
  }

  private static String extractSymbology(Intent intent) {
    for (String key : SYMBOLOGY_EXTRAS) {
      try {
        String val = intent.getStringExtra(key);
        if (val != null && !val.trim().isEmpty()) {
          return val.trim();
        }
      } catch (Exception ignored) {}
    }
    return "";
  }
}
