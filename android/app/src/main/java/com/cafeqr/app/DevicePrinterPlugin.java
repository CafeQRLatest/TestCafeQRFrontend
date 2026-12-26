//android/app/src/main/java/com/cafeqr/app/DevicePrinterPlugin.java

package com.cafeqr.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.hardware.usb.*;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import com.cafeqr.app.printing.BlePrinterTransport;
import com.cafeqr.app.printing.IppPrintTransport;
import com.cafeqr.app.printing.LanDiscoveryHelper;
import com.cafeqr.app.printing.PrinterTransport;
import com.cafeqr.app.printing.UsbSerialTransport;
import com.cafeqr.app.printing.VendorSdkRegistry;
import com.getcapacitor.JSArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "DevicePrinter")
public class DevicePrinterPlugin extends Plugin {

  private static final int REQ_BT = 901;
  private static final UUID SPP_UUID =
      UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
  private static final Object BT_LOCK = new Object();
  private String pendingPermCallbackId = null;

  private final List<PrinterTransport> transports = Arrays.asList(
      new UsbSerialTransport(),
      new BlePrinterTransport(),
      new IppPrintTransport(),
      new VendorSdkRegistry()
  );

  private static int getPendingIntentFlagsStatic(boolean mutable) {
    int flags = PendingIntent.FLAG_UPDATE_CURRENT;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      return flags | (mutable ? PendingIntent.FLAG_MUTABLE : PendingIntent.FLAG_IMMUTABLE);
    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !mutable) {
      return flags | PendingIntent.FLAG_IMMUTABLE;
    }
    return flags;
  }

  private int getPendingIntentFlags(boolean mutable) {
    return getPendingIntentFlagsStatic(mutable);
  }

  private boolean hasBluetoothConnectPermission() {
    return Build.VERSION.SDK_INT < Build.VERSION_CODES.S
        || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_CONNECT)
            == PackageManager.PERMISSION_GRANTED;
  }

  private boolean hasBluetoothScanPermission() {
    return Build.VERSION.SDK_INT < Build.VERSION_CODES.S
        || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_SCAN)
            == PackageManager.PERMISSION_GRANTED;
  }

  private String safeDeviceName(BluetoothDevice device) {
    try {
      String name = device != null ? device.getName() : null;
      return (name == null || name.trim().isEmpty()) ? "Unknown" : name;
    } catch (SecurityException ignored) {
      return "Unknown";
    }
  }

  private int safeBondState(BluetoothDevice device) {
    try {
      return device != null ? device.getBondState() : BluetoothDevice.BOND_NONE;
    } catch (SecurityException ignored) {
      return BluetoothDevice.BOND_NONE;
    }
  }

  private void resolveSavedCall(String callbackId, JSObject out) {
    new Handler(Looper.getMainLooper()).post(() -> {
      PluginCall saved = bridge.getSavedCall(callbackId);
      if (saved == null) return;
      saved.resolve(out);
      bridge.releaseCall(saved);
    });
  }

  private void rejectSavedCall(String callbackId, String message, Exception error) {
    new Handler(Looper.getMainLooper()).post(() -> {
      PluginCall saved = bridge.getSavedCall(callbackId);
      if (saved == null) return;
      if (error != null) saved.reject(message, error);
      else saved.reject(message);
      bridge.releaseCall(saved);
    });
  }

  // Ask runtime permissions (Android 12+ uses BLUETOOTH_CONNECT/SCAN)
  @PluginMethod()
  public void ensurePermissions(PluginCall call) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      boolean connectOk = hasBluetoothConnectPermission();
      boolean scanOk = hasBluetoothScanPermission();
      if (!connectOk || !scanOk) {
        Activity activity = getActivity();
        if (activity == null) {
          call.reject("Activity unavailable");
          return;
        }
        bridge.saveCall(call);
        pendingPermCallbackId = call.getCallbackId();
        ArrayList<String> missing = new ArrayList<>();
        if (!connectOk) missing.add(Manifest.permission.BLUETOOTH_CONNECT);
        if (!scanOk) missing.add(Manifest.permission.BLUETOOTH_SCAN);
        ActivityCompat.requestPermissions(
          activity,
          missing.toArray(new String[0]),
          REQ_BT
        );
        return;
      }
    }
    call.resolve();
  }

  @Override
  public void handleRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
    super.handleRequestPermissionsResult(requestCode, permissions, grantResults);
    if (requestCode != REQ_BT) return;

    PluginCall saved = null;
    if (pendingPermCallbackId != null) {
      saved = bridge.getSavedCall(pendingPermCallbackId);
      pendingPermCallbackId = null;
    }
    if (saved == null) return;

    if (hasBluetoothConnectPermission()) saved.resolve();
    else saved.reject("Bluetooth connect permission denied");
  }

  @PluginMethod()
  public void printUsbRaw(PluginCall call) {
    try {
      String b64 = call.getString("base64");
      if (b64 == null) { call.reject("base64 required"); return; }
      byte[] data = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
      UsbManager mgr = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
      for (UsbDevice dev : mgr.getDeviceList().values()) {
        for (int i=0;i<dev.getInterfaceCount();i++) {
          UsbInterface intf = dev.getInterface(i);
          for (int j=0;j<intf.getEndpointCount();j++) {
            UsbEndpoint ep = intf.getEndpoint(j);
            if (ep.getDirection() == UsbConstants.USB_DIR_OUT) {
              PendingIntent pi = PendingIntent.getBroadcast(getContext(), 0, new Intent("USB_PERMISSION"), getPendingIntentFlags(true));
              if (!mgr.hasPermission(dev)) { mgr.requestPermission(dev, pi); }
              UsbDeviceConnection conn = mgr.openDevice(dev);
              conn.claimInterface(intf, true);
              conn.bulkTransfer(ep, data, data.length, 5000);
              conn.close();
              call.resolve();
              return;
            }
          }
        }
      }
      call.reject("No USB OUT endpoint");
    } catch (Exception e) { call.reject(e.getMessage()); }
  }

  @PluginMethod()
  public void printSunmiText(PluginCall call) {
    try {
      String text = call.getString("text", "");
      // SunmiPrinterService via AIDL; bind and print
      // ... bind service and send text with line feeds + cut
      call.resolve();
    } catch (Exception e) { call.reject(e.getMessage()); }
  }

  // One-time picker dialog: short discovery, list bonded + found, return {name,address}
  @PluginMethod()
  public void pickPrinter(PluginCall call) {
    if (!hasBluetoothConnectPermission()) {
      call.reject("Bluetooth connect permission not granted");
      return;
    }

    Activity activity = getActivity();
    if (activity == null) {
      call.reject("Activity unavailable");
      return;
    }

    activity.runOnUiThread(() -> {
      BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
      if (adapter == null) {
        call.reject("Bluetooth not supported");
        return;
      }

      try {
        if (!adapter.isEnabled()) {
          call.reject("Bluetooth disabled");
          return;
        }
      } catch (SecurityException e) {
        call.reject("Bluetooth connect permission not granted");
        return;
      }

      ArrayList<BluetoothDevice> devices = new ArrayList<>();
      ArrayList<String> labels = new ArrayList<>();

      try {
        Set<BluetoothDevice> bonded = adapter.getBondedDevices();
        if (bonded != null) {
          for (BluetoothDevice d : bonded) {
            devices.add(d);
            labels.add("Paired \u2022 " + safeDeviceName(d) + " (" + d.getAddress() + ")");
          }
        }
      } catch (Exception ignored) {}

      android.widget.ArrayAdapter<String> arrayAdapter =
          new android.widget.ArrayAdapter<>(activity, android.R.layout.select_dialog_item, labels);

      final BroadcastReceiver[] receiverRef = new BroadcastReceiver[1];
      final boolean[] receiverRegistered = new boolean[]{ false };

      Runnable cleanup = () -> {
        try { adapter.cancelDiscovery(); } catch (Exception ignored) {}
        if (receiverRegistered[0] && receiverRef[0] != null) {
          try { getContext().unregisterReceiver(receiverRef[0]); } catch (Exception ignored) {}
          receiverRegistered[0] = false;
        }
      };

      AlertDialog.Builder builder = new AlertDialog.Builder(activity);
      builder.setTitle("Select printer");
      builder.setAdapter(arrayAdapter, (dialog, which) -> {
        if (devices.isEmpty()) {
          cleanup.run();
          call.reject("No devices");
          return;
        }
        int idx = Math.max(0, Math.min(which, devices.size() - 1));
        BluetoothDevice chosen = devices.get(idx);
        JSObject out = new JSObject();
        out.put("name", safeDeviceName(chosen));
        out.put("address", chosen.getAddress());
        out.put("paired", safeBondState(chosen) == BluetoothDevice.BOND_BONDED);
        out.put("bondState", safeBondState(chosen));
        cleanup.run();
        call.resolve(out);
      });
      builder.setOnCancelListener(d -> {
        cleanup.run();
        call.reject("Picker cancelled");
      });
      AlertDialog dialog = builder.show();
      dialog.setOnDismissListener(d -> cleanup.run());

      if (!hasBluetoothScanPermission()) {
        return;
      }

      BroadcastReceiver receiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context ctx, Intent intent) {
          String action = intent.getAction();
          if (BluetoothDevice.ACTION_FOUND.equals(action)) {
            BluetoothDevice d = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
            if (d == null) return;
            for (BluetoothDevice existing : devices) {
              if (existing.getAddress().equals(d.getAddress())) return;
            }
            devices.add(d);
            String prefix = safeBondState(d) == BluetoothDevice.BOND_BONDED ? "Paired \u2022 " : "Available \u2022 ";
            labels.add(prefix + safeDeviceName(d) + " (" + d.getAddress() + ")");
            arrayAdapter.notifyDataSetChanged();
          } else if (BluetoothAdapter.ACTION_DISCOVERY_FINISHED.equals(action)) {
            cleanup.run();
          }
        }
      };

      receiverRef[0] = receiver;
      try {
        IntentFilter filter = new IntentFilter();
        filter.addAction(BluetoothDevice.ACTION_FOUND);
        filter.addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          getContext().registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
          getContext().registerReceiver(receiver, filter);
        }
        receiverRegistered[0] = true;
        try { adapter.cancelDiscovery(); } catch (Exception ignored) {}
        adapter.startDiscovery();
      } catch (Exception ignored) {
        cleanup.run();
      }
    });
  }

  // Optional: trigger system pairing (PIN often 0000/1234 on POS printers)
  @PluginMethod()
  public void pairDevice(PluginCall call) {
    String addr = call.getString("address");
    if (addr == null || addr.isEmpty()) { call.reject("address required"); return; }
    if (!hasBluetoothConnectPermission()) { call.reject("Bluetooth connect permission not granted"); return; }
    BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
    if (adapter == null) { call.reject("bluetooth unavailable"); return; }
    try {
      if (!adapter.isEnabled()) { call.reject("bluetooth disabled"); return; }
    } catch (SecurityException e) {
      call.reject("Bluetooth connect permission not granted");
      return;
    }

    try {
      BluetoothDevice d = adapter.getRemoteDevice(addr);
      if (safeBondState(d) == BluetoothDevice.BOND_BONDED) {
        JSObject out = new JSObject();
        out.put("started", false);
        out.put("paired", true);
        out.put("bondState", BluetoothDevice.BOND_BONDED);
        call.resolve(out);
        return;
      }

      bridge.saveCall(call);
      final String callbackId = call.getCallbackId();
      getBridge().execute(() -> {
        try {
          try { adapter.cancelDiscovery(); } catch (Exception ignored) {}

          boolean started = d.createBond();
          if (!started && safeBondState(d) == BluetoothDevice.BOND_NONE) {
            rejectSavedCall(callbackId, "Bluetooth pairing could not be started", null);
            return;
          }

          long deadline = System.currentTimeMillis() + 20000L;
          while (System.currentTimeMillis() < deadline) {
            int state = safeBondState(d);
            if (state == BluetoothDevice.BOND_BONDED) {
              try { Thread.sleep(400L); } catch (InterruptedException ignored) {}
              JSObject out = new JSObject();
              out.put("started", started);
              out.put("paired", true);
              out.put("bondState", state);
              resolveSavedCall(callbackId, out);
              return;
            }
            try { Thread.sleep(400L); } catch (InterruptedException ignored) {}
          }

          rejectSavedCall(callbackId, "Bluetooth pairing timed out. Pair the printer in Android settings and try again.", null);
        } catch (Exception e) {
          rejectSavedCall(callbackId, e.getMessage() != null ? e.getMessage() : "PAIR_FAILED", e);
        }
      });
    } catch (Exception e) { call.reject(e.getMessage()); }
  }

  // List currently bonded devices (debug/diagnostics)
  @PluginMethod()
  public void listBonded(PluginCall call) {
    if (!hasBluetoothConnectPermission()) { call.reject("Bluetooth connect permission not granted"); return; }
    BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
    JSObject out = new JSObject();
    try {
      if (adapter != null && adapter.isEnabled()) {
        Set<BluetoothDevice> bonded = adapter.getBondedDevices();
        int i = 0;
        for (BluetoothDevice d : bonded) {
          JSObject o = new JSObject();
          o.put("name", safeDeviceName(d));
          o.put("address", d.getAddress());
          out.put(String.valueOf(i++), o);
        }
      }
      call.resolve(out);
    } catch (Exception e) { call.reject(e.getMessage()); }
  }

  // Print raw ESC/POS (runs on a worker thread)
  @PluginMethod()
  public void printRaw(PluginCall call) {
    final String base64 = call.getString("base64");
    final String btAddress = call.getString("address");
    final String nameContains = call.getString("nameContains");

    if (base64 == null) { call.reject("base64 required"); return; }

    getBridge().execute(() -> {
      try {
        final byte[] data = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
        final boolean okUsb = tryUsb(getContext(), data);
        final boolean okBt = !okUsb && tryBluetooth(getContext(), data, btAddress, nameContains);

        final JSObject out = new JSObject();
        out.put("via", okUsb ? "usb" : (okBt ? "bt" : "none"));

        if (okUsb || okBt) call.resolve(out);
        else call.reject("No USB/Bluetooth path");
      } catch (Exception e) {
        call.reject(e.getMessage() != null ? e.getMessage() : "PRINT_FAILED", e);
      }
    });
  }

  @PluginMethod()
  public void printTcpRaw(PluginCall call) {
    final String base64 = call.getString("base64");
    final String host = call.getString("host");
    final Integer port = call.getInt("port", 9100);

    if (base64 == null) { call.reject("base64 required"); return; }
    if (host == null || host.trim().isEmpty()) { call.reject("host required"); return; }

    getBridge().execute(() -> {
      java.net.Socket socket = null;
      java.io.OutputStream os = null;
      try {
        final byte[] data = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
        socket = new java.net.Socket();
        socket.connect(new java.net.InetSocketAddress(host, port), 5000);
        socket.setSoTimeout(5000);

        os = socket.getOutputStream();

        // ESC/POS initialize
        os.write(new byte[]{ 0x1b, '@' });
        os.flush();

        // Chunked write (keeps old printers happy)
        final int CHUNK = 512;
        int offset = 0;
        while (offset < data.length) {
          int len = Math.min(CHUNK, data.length - offset);
          os.write(data, offset, len);
          os.flush();
          offset += len;
          try { Thread.sleep(5); } catch (InterruptedException ignored) {}
        }

        // Feed
        os.write(new byte[]{ 0x0a, 0x0a });
        os.flush();

        final JSObject out = new JSObject();
        out.put("via", "tcp");
        out.put("host", host);
        out.put("port", port);

        call.resolve(out);
      } catch (Exception e) {
        call.reject(e.getMessage() != null ? e.getMessage() : "TCP_PRINT_FAILED", e);
      } finally {
        try { if (os != null) os.close(); } catch (Exception ignored) {}
        try { if (socket != null) socket.close(); } catch (Exception ignored) {}
      }
    });
  }

  public static boolean requestUsbPermissionSync(Context ctx, UsbManager mgr, UsbDevice dev) {
    if (ctx == null || mgr == null || dev == null) return false;
    if (mgr.hasPermission(dev)) return true;
    final String action = ctx.getPackageName() + ".USB_PERMISSION";
    final CountDownLatch latch = new CountDownLatch(1);
    final boolean[] granted = new boolean[]{ false };
    final int targetDeviceId = dev.getDeviceId();
    BroadcastReceiver receiver = new BroadcastReceiver() {
      @Override
      public void onReceive(Context context, Intent intent) {
        if (!action.equals(intent.getAction())) return;
        UsbDevice extra = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
        if (extra == null || extra.getDeviceId() == targetDeviceId) {
          granted[0] = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
              || mgr.hasPermission(dev);
          latch.countDown();
        }
      }
    };
    IntentFilter filter = new IntentFilter(action);
    boolean registered = false;
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        ctx.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
      } else {
        ctx.registerReceiver(receiver, filter);
      }
      registered = true;
      Intent permIntent = new Intent(action);
      permIntent.setPackage(ctx.getPackageName());
      PendingIntent pi = PendingIntent.getBroadcast(
          ctx, targetDeviceId, permIntent, getPendingIntentFlagsStatic(true));
      mgr.requestPermission(dev, pi);
      latch.await(15, TimeUnit.SECONDS);
    } catch (Exception ignored) {
    } finally {
      if (registered) {
        try { ctx.unregisterReceiver(receiver); } catch (Exception ignored) {}
      }
    }
    return granted[0] || mgr.hasPermission(dev);
  }

  private boolean requestUsbPermissionAndWait(Context ctx, UsbManager mgr, UsbDevice dev) {
    return requestUsbPermissionSync(ctx, mgr, dev);
  }

  private UsbInterface findUsbOutInterface(UsbDevice dev, int requiredClass, boolean bulkOnly) {
    for (int i = 0; i < dev.getInterfaceCount(); i++) {
      UsbInterface cand = dev.getInterface(i);
      if (requiredClass >= 0 && cand.getInterfaceClass() != requiredClass) continue;
      for (int a = 0; a < cand.getEndpointCount(); a++) {
        UsbEndpoint ep = cand.getEndpoint(a);
        if (ep.getDirection() == UsbConstants.USB_DIR_OUT
            && (!bulkOnly || ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK)) {
          return cand;
        }
      }
    }
    return null;
  }

  private boolean tryUsb(Context ctx, byte[] data) throws Exception {
    UsbManager mgr = (UsbManager) ctx.getSystemService(Context.USB_SERVICE);
    if (mgr == null || data == null) return false;
    java.util.Collection<UsbDevice> devices = mgr.getDeviceList().values();
    if (devices.isEmpty()) return false;

    // Pass 1: standard USB Printer Class (7) with bulk OUT endpoint (fallback any OUT).
    // Pass 2: vendor-specific (0xFF) bulk OUT only (skips HID scanners/keyboards, hubs, storage).
    UsbDevice chosenDev = null;
    UsbInterface chosenIface = null;
    for (UsbDevice dev : devices) {
      UsbInterface iface = findUsbOutInterface(dev, UsbConstants.USB_CLASS_PRINTER, true);
      if (iface == null) iface = findUsbOutInterface(dev, UsbConstants.USB_CLASS_PRINTER, false);
      if (iface != null) {
        chosenDev = dev;
        chosenIface = iface;
        break;
      }
    }
    if (chosenDev == null) {
      for (UsbDevice dev : devices) {
        UsbInterface iface = findUsbOutInterface(dev, UsbConstants.USB_CLASS_VENDOR_SPEC, true);
        if (iface != null) {
          chosenDev = dev;
          chosenIface = iface;
          break;
        }
      }
    }
    if (chosenDev == null || chosenIface == null) return false;

    if (!requestUsbPermissionAndWait(ctx, mgr, chosenDev)) return false;

    UsbDeviceConnection conn = mgr.openDevice(chosenDev);
    if (conn == null) return false;
    if (!conn.claimInterface(chosenIface, true)) {
      conn.close();
      return false;
    }
    try {
      UsbEndpoint out = null;
      for (int a = 0; a < chosenIface.getEndpointCount(); a++) {
        UsbEndpoint ep = chosenIface.getEndpoint(a);
        if (ep.getDirection() == UsbConstants.USB_DIR_OUT
            && ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK) {
          out = ep;
          break;
        }
      }
      if (out == null) {
        for (int a = 0; a < chosenIface.getEndpointCount(); a++) {
          UsbEndpoint ep = chosenIface.getEndpoint(a);
          if (ep.getDirection() == UsbConstants.USB_DIR_OUT) {
            out = ep;
            break;
          }
        }
      }
      if (out == null) return false;

      // Chunked bulk transfer stays under the 16 KB Android kernel USB buffer limit.
      final int CHUNK = 4096;
      int offset = 0;
      while (offset < data.length) {
        int len = Math.min(CHUNK, data.length - offset);
        int sent = conn.bulkTransfer(out, data, offset, len, 5000);
        if (sent <= 0) return false;
        offset += sent;
      }
      return true;
    } finally {
      try { conn.releaseInterface(chosenIface); } catch (Exception ignored) {}
      try { conn.close(); } catch (Exception ignored) {}
    }
  }

  // Helper to prefer printer-like bonded devices
  private BluetoothDevice findPrinterLike(Set<BluetoothDevice> bonded) {
    if (bonded == null || bonded.isEmpty()) return null;
    BluetoothDevice fallback = null;
    for (BluetoothDevice d : bonded) {
      if (d == null) continue;
      String n = d.getName() == null ? "" : d.getName();
      String lower = n.toLowerCase();
      if (lower.contains("printer") || lower.contains("pos") || lower.contains("simu") || lower.contains("i9100")) {
        return d;
      }
      if (fallback == null) {
        fallback = d;
      }
    }
    return fallback;
  }

  private boolean tryBluetooth(Context ctx, byte[] data, String targetAddress, String nameContains) throws Exception {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      if (ctx.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
        throw new SecurityException("BLUETOOTH_CONNECT not granted");
      }
    }
    BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
    if (adapter == null || !adapter.isEnabled()) return false;

    try { adapter.cancelDiscovery(); } catch (Exception ignored) {}

    Set<BluetoothDevice> bonded = adapter.getBondedDevices();
    if (bonded == null || bonded.isEmpty()) return false;

    // 1) Exact address
    BluetoothDevice chosen = null;
    if (targetAddress != null && !targetAddress.isEmpty()) {
      for (BluetoothDevice d : bonded) {
        if (d.getAddress() != null && d.getAddress().equalsIgnoreCase(targetAddress)) {
          chosen = d;
          break;
        }
      }
      if (chosen == null) return false;
      return connectAndWrite(chosen, data);
    }

    // 2) Name hint, then printer-like fallback
    if (nameContains != null && !nameContains.isEmpty()) {
      for (BluetoothDevice d : bonded) {
        String n = d.getName() == null ? "" : d.getName();
        if (n.toLowerCase().contains(nameContains.toLowerCase())) {
          chosen = d;
          break;
        }
      }
      if (chosen != null) {
        return connectAndWrite(chosen, data);
      }

      BluetoothDevice printerLike = findPrinterLike(bonded);
      if (printerLike != null) {
        return connectAndWrite(printerLike, data);
      }
      return false;
    }

    // 3) No explicit hint - prefer printer-like, else first bonded
    BluetoothDevice printerLike = findPrinterLike(bonded);
    if (printerLike != null) {
      return connectAndWrite(printerLike, data);
    }

    BluetoothDevice[] arr = bonded.toArray(new BluetoothDevice[0]);
    if (arr.length == 0) return false;
    return connectAndWrite(arr[0], data);
  }

  private static final java.util.concurrent.ConcurrentHashMap<String, BluetoothSocket> socketCache = new java.util.concurrent.ConcurrentHashMap<>();

  private boolean createAndWriteSpp(BluetoothDevice dev, byte[] data, int chunk, int sleepBetween, int sleepBeforeClose) throws Exception {
    try { BluetoothAdapter.getDefaultAdapter().cancelDiscovery(); } catch (Exception ignored) {}
    BluetoothSocket sock;
    try {
      sock = dev.createInsecureRfcommSocketToServiceRecord(SPP_UUID);
    } catch (Exception e) {
      sock = dev.createRfcommSocketToServiceRecord(SPP_UUID);
    }
    sock.connect();
    OutputStream os = sock.getOutputStream();

    os.write(new byte[]{ 0x1b, '@' });  // ESC @
    os.flush();
    try { Thread.sleep(80); } catch (InterruptedException ignored) {}

    int offset = 0;
    while (offset < data.length) {
      int len = Math.min(chunk, data.length - offset);
      os.write(data, offset, len);
      os.flush();
      offset += len;
      try { Thread.sleep(sleepBetween); } catch (InterruptedException ignored) {}
    }

    os.write(new byte[]{ 0x0a, 0x0a });
    os.flush();
    try { Thread.sleep(sleepBeforeClose); } catch (InterruptedException ignored) {}

    os.close();
    sock.close();
    return true;
  }

  private boolean connectAndWrite(BluetoothDevice dev, byte[] data) {
    synchronized (BT_LOCK) {
      BluetoothSocket sock = null;
      final boolean slow = data != null && data.length > 8 * 1024;

      final int CHUNK = slow ? 128 : 256;
      final int SLEEP_BETWEEN = slow ? 35 : 15;
      final int SLEEP_BEFORE_CLOSE = slow ? 900 : 350;
      String addr = dev != null ? dev.getAddress() : null;

      try {
        if (safeBondState(dev) != BluetoothDevice.BOND_BONDED) return false;

        BluetoothSocket cached = addr != null ? socketCache.get(addr) : null;

        // PERPETUAL KEEP-ALIVE CACHE (Multi-Device)
        if (cached != null && cached.isConnected()) {
          sock = cached;
        } else {
          // Clean up dead socket if it exists
          if (cached != null) {
            try { cached.close(); } catch (Exception ignored) {}
            if (addr != null) socketCache.remove(addr);
          }

          try { BluetoothAdapter.getDefaultAdapter().cancelDiscovery(); } catch (Exception ignored) {}

          try {
            sock = dev.createInsecureRfcommSocketToServiceRecord(SPP_UUID);
          } catch (Exception e) {
            sock = dev.createRfcommSocketToServiceRecord(SPP_UUID);
          }
          sock.connect();
          if (addr != null) socketCache.put(addr, sock);
        }

        OutputStream os = sock.getOutputStream();

        // HARD RESET BEFORE EACH JOB
        os.write(new byte[]{ 0x1b, '@' });  // ESC @
        os.flush();
        try { Thread.sleep(80); } catch (InterruptedException ignored) {}

        // CHUNKED WRITE
        int offset = 0;
        while (offset < data.length) {
          int len = Math.min(CHUNK, data.length - offset);
          os.write(data, offset, len);
          os.flush();
          offset += len;
          try { Thread.sleep(SLEEP_BETWEEN); } catch (InterruptedException ignored) {}
        }

        os.write(new byte[]{ 0x0a, 0x0a });
        os.flush();
        try { Thread.sleep(SLEEP_BEFORE_CLOSE); } catch (InterruptedException ignored) {}
        
        return true;

      } catch (Exception ex) {
        // IF IT FAILS, CLEAR THE CACHE FOR THIS SPECIFIC DEVICE AND RETRY WITH FRESH SPP SOCKET
        if (addr != null) {
          BluetoothSocket dead = socketCache.remove(addr);
          if (dead != null) {
            try { dead.close(); } catch (Exception ignored) {}
          }
        }

        // Fresh retry using standard SPP socket
        try {
          return createAndWriteSpp(dev, data, CHUNK, SLEEP_BETWEEN, SLEEP_BEFORE_CLOSE);
        } catch (Exception sppEx) {
          // Fallback reflection socket (channel 1)
          try {
            BluetoothSocket alt = (BluetoothSocket) dev.getClass()
              .getMethod("createRfcommSocket", int.class).invoke(dev, 1);
            alt.connect();
            OutputStream os = alt.getOutputStream();

            os.write(new byte[]{ 0x1b, '@' });
            os.flush();
            try { Thread.sleep(80); } catch (InterruptedException ignored) {}

            int offset = 0;
            while (offset < data.length) {
              int len = Math.min(CHUNK, data.length - offset);
              os.write(data, offset, len);
              os.flush();
              offset += len;
              try { Thread.sleep(SLEEP_BETWEEN); } catch (InterruptedException ignored) {}
            }

            os.write(new byte[]{ 0x0a, 0x0a });
            os.flush();
            try { Thread.sleep(SLEEP_BEFORE_CLOSE); } catch (InterruptedException ignored) {}

            os.close();
            alt.close();
            return true;
          } catch (Exception ignored) {
            return false;
          }
        }
      }
    }
  }

  private static String safeUsbSerial(UsbManager mgr, UsbDevice dev) {
    if (dev == null) return null;
    try {
      if (mgr == null || mgr.hasPermission(dev)) {
        String s = dev.getSerialNumber();
        return (s != null && !s.trim().isEmpty()) ? s.trim() : null;
      }
    } catch (Exception ignored) {}
    return null;
  }

  private static String safeUsbManufacturer(UsbDevice dev) {
    try {
      String m = dev != null ? dev.getManufacturerName() : null;
      return (m != null && !m.trim().isEmpty()) ? m.trim() : null;
    } catch (Exception ignored) {
      return null;
    }
  }

  private static String safeUsbProduct(UsbDevice dev) {
    try {
      String p = dev != null ? dev.getProductName() : null;
      return (p != null && !p.trim().isEmpty()) ? p.trim() : null;
    } catch (Exception ignored) {
      return null;
    }
  }

  private static boolean isKnownSerialBridgeVid(int vid) {
    return vid == 0x1A86 || vid == 0x10C4 || vid == 0x0403 || vid == 0x067B;
  }

  private int classifyUsbPrinterInterface(UsbDevice dev, boolean includeSerial) {
    if (dev == null) return -1;
    if (findUsbOutInterface(dev, UsbConstants.USB_CLASS_PRINTER, true) != null
        || findUsbOutInterface(dev, UsbConstants.USB_CLASS_PRINTER, false) != null) {
      return UsbConstants.USB_CLASS_PRINTER;
    }
    if (findUsbOutInterface(dev, UsbConstants.USB_CLASS_VENDOR_SPEC, true) != null) {
      return UsbConstants.USB_CLASS_VENDOR_SPEC;
    }
    if (includeSerial) {
      for (int i = 0; i < dev.getInterfaceCount(); i++) {
        UsbInterface intf = dev.getInterface(i);
        int cls = intf.getInterfaceClass();
        if (cls == UsbConstants.USB_CLASS_COMM || cls == UsbConstants.USB_CLASS_CDC_DATA) {
          return cls;
        }
      }
      if (isKnownSerialBridgeVid(dev.getVendorId()) && findUsbOutInterface(dev, -1, true) != null) {
        return dev.getInterfaceCount() > 0 ? dev.getInterface(0).getInterfaceClass() : UsbConstants.USB_CLASS_VENDOR_SPEC;
      }
    }
    return -1;
  }

  private UsbDevice findUsbDeviceByTarget(UsbManager mgr, int vendorId, int productId, String serialNumber) {
    if (mgr == null) return null;
    java.util.Collection<UsbDevice> devices = mgr.getDeviceList().values();
    if (serialNumber != null && !serialNumber.trim().isEmpty()) {
      String wantSerial = serialNumber.trim();
      for (UsbDevice dev : devices) {
        if (vendorId > 0 && dev.getVendorId() != vendorId) continue;
        if (productId > 0 && dev.getProductId() != productId) continue;
        String actual = safeUsbSerial(mgr, dev);
        if (actual != null && wantSerial.equals(actual)) {
          return dev;
        }
      }
    }
    for (UsbDevice dev : devices) {
      if (dev.getVendorId() == vendorId && dev.getProductId() == productId) {
        return dev;
      }
    }
    return null;
  }

  @PluginMethod()
  public void listUsbPrinters(PluginCall call) {
    boolean includeSerial = Boolean.TRUE.equals(call.getBoolean("includeSerial", false));
    UsbManager mgr = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
    JSArray devicesArr = new JSArray();
    if (mgr != null) {
      for (UsbDevice dev : mgr.getDeviceList().values()) {
        int ifaceClass = classifyUsbPrinterInterface(dev, includeSerial);
        if (ifaceClass < 0) continue;

        JSObject entry = new JSObject();
        entry.put("vendorId", dev.getVendorId());
        entry.put("productId", dev.getProductId());
        String serial = safeUsbSerial(mgr, dev);
        entry.put("serialNumber", serial != null ? serial : JSONObject.NULL);
        String mfg = safeUsbManufacturer(dev);
        entry.put("manufacturerName", mfg != null ? mfg : JSONObject.NULL);
        String prod = safeUsbProduct(dev);
        entry.put("productName", prod != null ? prod : JSONObject.NULL);
        entry.put("deviceName", dev.getDeviceName());
        entry.put("interfaceClass", ifaceClass);
        entry.put("hasPermission", mgr.hasPermission(dev));
        devicesArr.put(entry);
      }
    }
    JSObject out = new JSObject();
    out.put("devices", devicesArr);
    call.resolve(out);
  }

  @PluginMethod()
  public void requestUsbPermission(PluginCall call) {
    Integer vendorId = call.getInt("vendorId");
    Integer productId = call.getInt("productId");
    String serialNumber = call.getString("serialNumber");
    if (vendorId == null || vendorId <= 0 || productId == null || productId <= 0) {
      call.reject("vendorId and productId are required");
      return;
    }

    UsbManager mgr = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
    if (mgr == null) {
      call.reject("USB service unavailable");
      return;
    }

    UsbDevice dev = findUsbDeviceByTarget(mgr, vendorId, productId, serialNumber);
    if (dev == null) {
      call.reject("Matching USB printer not attached");
      return;
    }

    getBridge().execute(() -> {
      boolean granted = requestUsbPermissionSync(getContext(), mgr, dev);
      JSObject out = new JSObject();
      out.put("granted", granted);
      out.put("vendorId", dev.getVendorId());
      out.put("productId", dev.getProductId());
      String serial = safeUsbSerial(mgr, dev);
      out.put("serialNumber", serial != null ? serial : JSONObject.NULL);
      call.resolve(out);
    });
  }

  @PluginMethod()
  public void printUsbPinned(PluginCall call) {
    final String base64 = call.getString("base64");
    final Integer vendorId = call.getInt("vendorId");
    final Integer productId = call.getInt("productId");
    final String serialNumber = call.getString("serialNumber");

    if (base64 == null || base64.isEmpty()) {
      call.reject("base64 required");
      return;
    }
    if (vendorId == null || vendorId <= 0 || productId == null || productId <= 0) {
      call.reject("vendorId and productId are required");
      return;
    }

    getBridge().execute(() -> {
      try {
        byte[] data = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
        UsbManager mgr = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        if (mgr == null) {
          call.reject("USB service unavailable");
          return;
        }

        UsbDevice dev = findUsbDeviceByTarget(mgr, vendorId, productId, serialNumber);
        if (dev == null) {
          call.reject("Pinned USB printer not attached (VID=" + vendorId + ", PID=" + productId + ")");
          return;
        }

        UsbInterface iface = findUsbOutInterface(dev, UsbConstants.USB_CLASS_PRINTER, true);
        if (iface == null) iface = findUsbOutInterface(dev, UsbConstants.USB_CLASS_PRINTER, false);
        if (iface == null) iface = findUsbOutInterface(dev, UsbConstants.USB_CLASS_VENDOR_SPEC, true);
        if (iface == null) {
          call.reject("No compatible USB printer OUT interface found");
          return;
        }

        if (!requestUsbPermissionSync(getContext(), mgr, dev)) {
          call.reject("USB permission denied");
          return;
        }

        UsbDeviceConnection conn = mgr.openDevice(dev);
        if (conn == null) {
          call.reject("Failed to open USB printer");
          return;
        }
        if (!conn.claimInterface(iface, true)) {
          conn.close();
          call.reject("Failed to claim USB printer interface");
          return;
        }

        try {
          UsbEndpoint out = null;
          for (int a = 0; a < iface.getEndpointCount(); a++) {
            UsbEndpoint ep = iface.getEndpoint(a);
            if (ep.getDirection() == UsbConstants.USB_DIR_OUT
                && ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK) {
              out = ep;
              break;
            }
          }
          if (out == null) {
            for (int a = 0; a < iface.getEndpointCount(); a++) {
              UsbEndpoint ep = iface.getEndpoint(a);
              if (ep.getDirection() == UsbConstants.USB_DIR_OUT) {
                out = ep;
                break;
              }
            }
          }
          if (out == null) {
            call.reject("No USB OUT endpoint found");
            return;
          }

          final int CHUNK = 4096;
          int offset = 0;
          while (offset < data.length) {
            int len = Math.min(CHUNK, data.length - offset);
            int sent = conn.bulkTransfer(out, data, offset, len, 5000);
            if (sent <= 0) {
              call.reject("USB bulkTransfer failed at offset " + offset);
              return;
            }
            offset += sent;
          }

          JSObject res = new JSObject();
          res.put("via", "usb-pinned");
          res.put("vendorId", dev.getVendorId());
          res.put("productId", dev.getProductId());
          String serial = safeUsbSerial(mgr, dev);
          res.put("serialNumber", serial != null ? serial : JSONObject.NULL);
          call.resolve(res);
        } finally {
          try { conn.releaseInterface(iface); } catch (Exception ignored) {}
          try { conn.close(); } catch (Exception ignored) {}
        }
      } catch (Exception e) {
        call.reject(e.getMessage() != null ? e.getMessage() : "USB_PINNED_PRINT_FAILED", e);
      }
    });
  }

  private static JSObject buildEscPosStatusResult(int b1, int b2, int b4) {
    int safeB2 = b2 >= 0 ? b2 : 0;
    int safeB4 = b4 >= 0 ? b4 : 0;
    JSObject out = new JSObject();
    out.put("online", (b1 & 0x08) == 0);
    out.put("coverOpen", (safeB2 & 0x04) != 0);
    out.put("error", (safeB2 & 0x60) != 0);
    out.put("paperLow", (safeB4 & 0x0C) != 0);
    out.put("paperOut", (safeB4 & 0x60) != 0);
    JSArray raw = new JSArray();
    raw.put(b1 & 0xFF);
    raw.put(safeB2 & 0xFF);
    raw.put(safeB4 & 0xFF);
    out.put("raw", raw);
    return out;
  }

  private static int readStreamByteWithDeadline(InputStream in, long deadlineMs) throws Exception {
    while (System.currentTimeMillis() < deadlineMs) {
      int avail = in.available();
      if (avail > 0) {
        return in.read();
      }
      try {
        Thread.sleep(15L);
      } catch (InterruptedException e) {
        break;
      }
    }
    return -1;
  }

  private int[] queryStreamStatus(OutputStream os, InputStream in, long overallDeadlineMs) throws Exception {
    byte[][] cmds = new byte[][]{
        new byte[]{ 0x10, 0x04, 0x01 },
        new byte[]{ 0x10, 0x04, 0x02 },
        new byte[]{ 0x10, 0x04, 0x04 }
    };
    int[] vals = new int[]{ -1, -1, -1 };
    for (int i = 0; i < cmds.length; i++) {
      long rem = overallDeadlineMs - System.currentTimeMillis();
      if (rem <= 0) break;
      os.write(cmds[i]);
      os.flush();
      long perStepDeadline = Math.min(overallDeadlineMs, System.currentTimeMillis() + 450L);
      vals[i] = readStreamByteWithDeadline(in, perStepDeadline);
    }
    return vals;
  }

  @PluginMethod()
  public void queryPrinterStatus(PluginCall call) {
    final String connType = call.getString("connectionType", "");
    final Integer vendorId = call.getInt("vendorId");
    final Integer productId = call.getInt("productId");
    final String serialNumber = call.getString("serialNumber");
    final String host = call.getString("host");
    final int port = call.getInt("port", 9100);
    final String address = call.getString("address");

    getBridge().execute(() -> {
      long overallDeadline = System.currentTimeMillis() + 1200L;
      try {
        boolean wantsNet = "NETWORK".equalsIgnoreCase(connType)
            || (host != null && !host.trim().isEmpty());
        boolean wantsBt = "BLUETOOTH".equalsIgnoreCase(connType)
            || (address != null && !address.trim().isEmpty());

        if (wantsNet) {
          if (host == null || host.trim().isEmpty()) {
            call.reject("host required for NETWORK status query");
            return;
          }
          try (Socket sock = new Socket()) {
            sock.connect(new InetSocketAddress(host.trim(), port), 1200);
            sock.setSoTimeout(1200);
            int[] vals = queryStreamStatus(sock.getOutputStream(), sock.getInputStream(),
                System.currentTimeMillis() + 1200L);
            if (vals[0] < 0) {
              call.reject("Printer did not respond to status query");
              return;
            }
            call.resolve(buildEscPosStatusResult(vals[0], vals[1], vals[2]));
            return;
          }
        }

        if (wantsBt) {
          if (address == null || address.trim().isEmpty()) {
            call.reject("address required for BLUETOOTH status query");
            return;
          }
          if (!hasBluetoothConnectPermission()) {
            call.reject("BLUETOOTH_CONNECT permission not granted");
            return;
          }
          BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
          if (adapter == null || !adapter.isEnabled()) {
            call.reject("Bluetooth adapter disabled or unavailable");
            return;
          }
          String normalizedAddr = address.trim().toUpperCase(Locale.ROOT);
          BluetoothDevice dev = adapter.getRemoteDevice(normalizedAddr);
          if (safeBondState(dev) != BluetoothDevice.BOND_BONDED) {
            call.reject("Bluetooth printer is not paired: " + normalizedAddr);
            return;
          }

          synchronized (BT_LOCK) {
            BluetoothSocket sock = socketCache.get(normalizedAddr);
            if (sock == null || !sock.isConnected()) {
              if (sock != null) {
                try { sock.close(); } catch (Exception ignored) {}
                socketCache.remove(normalizedAddr);
              }
              try { adapter.cancelDiscovery(); } catch (Exception ignored) {}
              try {
                sock = dev.createInsecureRfcommSocketToServiceRecord(SPP_UUID);
              } catch (Exception e) {
                sock = dev.createRfcommSocketToServiceRecord(SPP_UUID);
              }
              sock.connect();
              socketCache.put(normalizedAddr, sock);
            }

            try {
              int[] vals = queryStreamStatus(sock.getOutputStream(), sock.getInputStream(), overallDeadline);
              if (vals[0] < 0) {
                call.reject("Bluetooth printer did not respond to status query");
                return;
              }
              call.resolve(buildEscPosStatusResult(vals[0], vals[1], vals[2]));
              return;
            } catch (Exception btEx) {
              BluetoothSocket dead = socketCache.remove(normalizedAddr);
              if (dead != null) {
                try { dead.close(); } catch (Exception ignored) {}
              }
              throw btEx;
            }
          }
        }

        // USB status query
        UsbManager mgr = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        if (mgr == null) {
          call.reject("USB service unavailable");
          return;
        }

        UsbDevice dev = null;
        if (vendorId != null && vendorId > 0 && productId != null && productId > 0) {
          dev = findUsbDeviceByTarget(mgr, vendorId, productId, serialNumber);
        } else {
          for (UsbDevice candidate : mgr.getDeviceList().values()) {
            if (classifyUsbPrinterInterface(candidate, false) >= 0) {
              dev = candidate;
              break;
            }
          }
        }
        if (dev == null) {
          call.reject("No USB printer attached for status query");
          return;
        }

        UsbInterface iface = findUsbOutInterface(dev, UsbConstants.USB_CLASS_PRINTER, true);
        if (iface == null) iface = findUsbOutInterface(dev, UsbConstants.USB_CLASS_PRINTER, false);
        if (iface == null) iface = findUsbOutInterface(dev, UsbConstants.USB_CLASS_VENDOR_SPEC, true);
        if (iface == null) {
          call.reject("No compatible USB printer interface found");
          return;
        }

        if (!requestUsbPermissionSync(getContext(), mgr, dev)) {
          call.reject("USB permission denied");
          return;
        }

        UsbDeviceConnection conn = mgr.openDevice(dev);
        if (conn == null) {
          call.reject("Failed to open USB printer");
          return;
        }
        if (!conn.claimInterface(iface, true)) {
          conn.close();
          call.reject("Failed to claim USB printer interface");
          return;
        }

        try {
          UsbEndpoint outEp = null;
          UsbEndpoint inEp = null;
          for (int a = 0; a < iface.getEndpointCount(); a++) {
            UsbEndpoint ep = iface.getEndpoint(a);
            if (ep.getDirection() == UsbConstants.USB_DIR_OUT && outEp == null) {
              outEp = ep;
            } else if (ep.getDirection() == UsbConstants.USB_DIR_IN && inEp == null) {
              inEp = ep;
            }
          }
          if (outEp == null || inEp == null) {
            call.reject("USB printer does not expose bidirectional IN/OUT endpoints for status query");
            return;
          }

          byte[][] cmds = new byte[][]{
              new byte[]{ 0x10, 0x04, 0x01 },
              new byte[]{ 0x10, 0x04, 0x02 },
              new byte[]{ 0x10, 0x04, 0x04 }
          };
          int[] vals = new int[]{ -1, -1, -1 };
          byte[] buf = new byte[64];
          for (int i = 0; i < cmds.length; i++) {
            long rem = overallDeadline - System.currentTimeMillis();
            if (rem <= 0) break;
            int sent = conn.bulkTransfer(outEp, cmds[i], cmds[i].length, (int) Math.max(200, rem));
            if (sent <= 0) break;
            int readTimeout = (int) Math.min(450L, Math.max(100L, overallDeadline - System.currentTimeMillis()));
            int r = conn.bulkTransfer(inEp, buf, buf.length, readTimeout);
            if (r > 0) {
              vals[i] = buf[0] & 0xFF;
            }
          }
          if (vals[0] < 0) {
            call.reject("USB printer did not respond to status query");
            return;
          }
          call.resolve(buildEscPosStatusResult(vals[0], vals[1], vals[2]));
        } finally {
          try { conn.releaseInterface(iface); } catch (Exception ignored) {}
          try { conn.close(); } catch (Exception ignored) {}
        }
      } catch (Exception e) {
        call.reject(e.getMessage() != null ? e.getMessage() : "STATUS_QUERY_FAILED", e);
      }
    });
  }

  @PluginMethod()
  public void printViaTransport(PluginCall call) {
    final String connectionType = call.getString("connectionType");
    final String base64 = call.getString("base64");
    final JSObject targetInput = call.getObject("target", new JSObject());

    if (connectionType == null || connectionType.trim().isEmpty()) {
      call.reject("connectionType required");
      return;
    }
    if (base64 == null || base64.isEmpty()) {
      call.reject("base64 required");
      return;
    }

    final String normalizedType = connectionType.trim();
    PrinterTransport matched = null;
    for (PrinterTransport t : transports) {
      if (t.supports(normalizedType)) {
        matched = t;
        break;
      }
    }
    if (matched == null) {
      call.reject("UNSUPPORTED_TRANSPORT: " + normalizedType);
      return;
    }

    final PrinterTransport transport = matched;
    getBridge().execute(() -> {
      try {
        byte[] data = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
        JSObject target = targetInput != null ? targetInput : new JSObject();
        if (!target.has("connectionType")) {
          target.put("connectionType", normalizedType);
        }
        transport.print(getContext(), data, target);
        JSObject out = new JSObject();
        out.put("via", "transport");
        out.put("connectionType", normalizedType);
        call.resolve(out);
      } catch (Exception e) {
        call.reject(e.getMessage() != null ? e.getMessage() : "TRANSPORT_PRINT_FAILED", e);
      }
    });
  }

  @PluginMethod()
  public void discoverNetworkPrinters(PluginCall call) {
    final int timeoutMs = call.getInt("timeoutMs", 2500);
    final boolean includeSubnetScan = Boolean.TRUE.equals(call.getBoolean("includeSubnetScan", true));

    getBridge().execute(() -> {
      try {
        JSArray printers = LanDiscoveryHelper.discover(getContext(), timeoutMs, includeSubnetScan);
        JSObject out = new JSObject();
        out.put("printers", printers);
        call.resolve(out);
      } catch (Exception e) {
        call.reject(e.getMessage() != null ? e.getMessage() : "LAN_DISCOVERY_FAILED", e);
      }
    });
  }
}
