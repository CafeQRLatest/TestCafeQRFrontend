package com.cafeqr.app.printing;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.BluetoothStatusCodes;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;

import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Native Android BluetoothGatt (BLE) thermal printer transport.
 * Normalizes MAC addresses, negotiates MTU up to 247 (falling back to 20 bytes),
 * and writes chunks sequentially using onCharacteristicWrite synchronization.
 */
public class BlePrinterTransport implements PrinterTransport {

  private static final List<UUID> KNOWN_BLE_PRINT_SERVICES = Arrays.asList(
      UUID.fromString("000018f0-0000-1000-8000-00805f9b34fb"),
      UUID.fromString("e7810a71-73ae-499d-8c15-faa9aef0c3f2"),
      UUID.fromString("49535343-fe7d-4ae5-8fa9-9fafd205e455"),
      UUID.fromString("0000fff0-0000-1000-8000-00805f9b34fb"),
      UUID.fromString("0000ffe0-0000-1000-8000-00805f9b34fb")
  );

  @Override
  public boolean supports(String connectionType) {
    return "BLUETOOTH_BLE".equalsIgnoreCase(connectionType);
  }

  private static String firstNonEmpty(JSObject target, String... keys) {
    if (target == null) return null;
    for (String k : keys) {
      if (target.has(k) && !target.isNull(k)) {
        String val = target.optString(k, "").trim();
        if (!val.isEmpty() && !"null".equalsIgnoreCase(val)) {
          return val;
        }
      }
    }
    return null;
  }

  private static boolean isWritable(BluetoothGattCharacteristic ch) {
    int props = ch.getProperties();
    return (props & (BluetoothGattCharacteristic.PROPERTY_WRITE
        | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE)) != 0;
  }

  private static BluetoothGattCharacteristic findCharacteristic(BluetoothGatt gatt, String svcUuidStr, String charUuidStr) {
    if (svcUuidStr != null && charUuidStr != null) {
      try {
        BluetoothGattService svc = gatt.getService(UUID.fromString(svcUuidStr));
        if (svc != null) {
          BluetoothGattCharacteristic ch = svc.getCharacteristic(UUID.fromString(charUuidStr));
          if (ch != null && isWritable(ch)) return ch;
        }
      } catch (IllegalArgumentException ignored) {}
    }

    if (charUuidStr != null) {
      try {
        UUID targetChar = UUID.fromString(charUuidStr);
        for (BluetoothGattService svc : gatt.getServices()) {
          BluetoothGattCharacteristic ch = svc.getCharacteristic(targetChar);
          if (ch != null && isWritable(ch)) return ch;
        }
      } catch (IllegalArgumentException ignored) {}
    }

    for (UUID svcUuid : KNOWN_BLE_PRINT_SERVICES) {
      BluetoothGattService svc = gatt.getService(svcUuid);
      if (svc == null) continue;
      for (BluetoothGattCharacteristic ch : svc.getCharacteristics()) {
        if (isWritable(ch)) return ch;
      }
    }

    for (BluetoothGattService svc : gatt.getServices()) {
      for (BluetoothGattCharacteristic ch : svc.getCharacteristics()) {
        if (isWritable(ch)) return ch;
      }
    }
    return null;
  }

  @Override
  @SuppressWarnings("deprecation")
  public void print(Context ctx, byte[] data, JSObject target) throws Exception {
    if (data == null || data.length == 0) {
      throw new IllegalArgumentException("Print data is empty");
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_CONNECT)
          != PackageManager.PERMISSION_GRANTED) {
        throw new SecurityException("BLUETOOTH_CONNECT permission not granted");
      }
    }

    String rawAddr = firstNonEmpty(target, "btAddress", "address", "macAddress");
    if (rawAddr == null) {
      throw new IllegalArgumentException("BLE printer MAC address is required");
    }
    String normalizedAddr = rawAddr.trim().toUpperCase(Locale.ROOT);

    BluetoothManager btMgr = (BluetoothManager) ctx.getSystemService(Context.BLUETOOTH_SERVICE);
    BluetoothAdapter adapter = btMgr != null ? btMgr.getAdapter() : BluetoothAdapter.getDefaultAdapter();
    if (adapter == null || !adapter.isEnabled()) {
      throw new IllegalStateException("Bluetooth adapter is disabled or unavailable");
    }

    BluetoothDevice device = adapter.getRemoteDevice(normalizedAddr);
    String svcUuid = firstNonEmpty(target, "bleServiceUuid");
    String charUuid = firstNonEmpty(target, "bleCharUuid");

    final CountDownLatch discoverLatch = new CountDownLatch(1);
    final AtomicInteger chunkSize = new AtomicInteger(20);
    final AtomicReference<String> gattError = new AtomicReference<>(null);
    final AtomicReference<CountDownLatch> pendingWriteLatch = new AtomicReference<>(null);
    final AtomicInteger lastWriteStatus = new AtomicInteger(BluetoothGatt.GATT_SUCCESS);

    BluetoothGattCallback callback = new BluetoothGattCallback() {
      @Override
      public void onConnectionStateChange(BluetoothGatt gatt, int status, int newState) {
        if (status != BluetoothGatt.GATT_SUCCESS) {
          gattError.set("BLE GATT connection error (status=" + status + ")");
          discoverLatch.countDown();
          CountDownLatch wl = pendingWriteLatch.get();
          if (wl != null) wl.countDown();
          return;
        }
        if (newState == BluetoothProfile.STATE_CONNECTED) {
          try {
            if (!gatt.requestMtu(247)) {
              gatt.discoverServices();
            }
          } catch (SecurityException e) {
            gattError.set("BLUETOOTH_CONNECT permission error: " + e.getMessage());
            discoverLatch.countDown();
          }
        } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
          gattError.compareAndSet(null, "BLE printer disconnected");
          discoverLatch.countDown();
          CountDownLatch wl = pendingWriteLatch.get();
          if (wl != null) wl.countDown();
        }
      }

      @Override
      public void onMtuChanged(BluetoothGatt gatt, int mtu, int status) {
        if (status == BluetoothGatt.GATT_SUCCESS && mtu > 23) {
          chunkSize.set(Math.min(512, mtu - 3));
        }
        try {
          gatt.discoverServices();
        } catch (SecurityException e) {
          gattError.set("BLUETOOTH_CONNECT permission error: " + e.getMessage());
          discoverLatch.countDown();
        }
      }

      @Override
      public void onServicesDiscovered(BluetoothGatt gatt, int status) {
        if (status != BluetoothGatt.GATT_SUCCESS) {
          gattError.set("BLE service discovery failed (status=" + status + ")");
        }
        discoverLatch.countDown();
      }

      @Override
      public void onCharacteristicWrite(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic, int status) {
        lastWriteStatus.set(status);
        CountDownLatch wl = pendingWriteLatch.get();
        if (wl != null) wl.countDown();
      }
    };

    BluetoothGatt gatt = null;
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        gatt = device.connectGatt(ctx, false, callback, BluetoothDevice.TRANSPORT_LE);
      } else {
        gatt = device.connectGatt(ctx, false, callback);
      }
      if (gatt == null) {
        throw new IllegalStateException("Failed to initiate BLE GATT connection");
      }

      if (!discoverLatch.await(10, TimeUnit.SECONDS)) {
        throw new IllegalStateException("BLE GATT connect/discover timed out for " + normalizedAddr);
      }
      if (gattError.get() != null) {
        throw new IllegalStateException(gattError.get());
      }

      BluetoothGattCharacteristic writeChar = findCharacteristic(gatt, svcUuid, charUuid);
      if (writeChar == null) {
        throw new IllegalStateException("No writable BLE printer characteristic found on " + normalizedAddr);
      }

      int props = writeChar.getProperties();
      int writeType = (props & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0
          ? BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
          : BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT;

      int step = Math.max(20, chunkSize.get());
      int offset = 0;
      while (offset < data.length) {
        int len = Math.min(step, data.length - offset);
        byte[] chunk = Arrays.copyOfRange(data, offset, offset + len);
        CountDownLatch wl = new CountDownLatch(1);
        pendingWriteLatch.set(wl);
        lastWriteStatus.set(BluetoothGatt.GATT_SUCCESS);

        boolean initiated;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          int res = gatt.writeCharacteristic(writeChar, chunk, writeType);
          initiated = (res == BluetoothStatusCodes.SUCCESS);
        } else {
          writeChar.setWriteType(writeType);
          writeChar.setValue(chunk);
          initiated = gatt.writeCharacteristic(writeChar);
        }
        if (!initiated) {
          throw new IllegalStateException("BLE writeCharacteristic failed to initiate at offset " + offset);
        }
        if (!wl.await(5, TimeUnit.SECONDS)) {
          throw new IllegalStateException("BLE writeCharacteristic timed out at offset " + offset);
        }
        if (gattError.get() != null) {
          throw new IllegalStateException(gattError.get());
        }
        if (lastWriteStatus.get() != BluetoothGatt.GATT_SUCCESS) {
          throw new IllegalStateException("BLE write error status=" + lastWriteStatus.get());
        }

        offset += len;
        if (writeType == BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE) {
          try { Thread.sleep(8); } catch (InterruptedException ignored) {}
        }
      }
    } finally {
      pendingWriteLatch.set(null);
      if (gatt != null) {
        try { gatt.disconnect(); } catch (Exception ignored) {}
        try { gatt.close(); } catch (Exception ignored) {}
      }
    }
  }
}
