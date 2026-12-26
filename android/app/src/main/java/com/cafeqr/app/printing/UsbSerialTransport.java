package com.cafeqr.app.printing;

import android.content.Context;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;

import com.cafeqr.app.DevicePrinterPlugin;
import com.getcapacitor.JSObject;

import java.util.Collection;

/**
 * Pure Android SDK USB-to-Serial transport supporting CDC-ACM, CH340/CH341,
 * CP210x, FTDI, and PL2303 bridges using UsbDeviceConnection.controlTransfer
 * and bulk OUT transfers with zero third-party dependencies.
 */
public class UsbSerialTransport implements PrinterTransport {

  private static final int VID_CH340 = 0x1A86;
  private static final int VID_CP210X = 0x10C4;
  private static final int VID_FTDI = 0x0403;
  private static final int VID_PL2303 = 0x067B;

  @Override
  public boolean supports(String connectionType) {
    return "USB_SERIAL".equalsIgnoreCase(connectionType);
  }

  private static int getInt(JSObject obj, String key1, String key2, int def) {
    if (obj == null) return def;
    if (obj.has(key1) && !obj.isNull(key1)) {
      int v = obj.optInt(key1, def);
      if (v > 0) return v;
    }
    if (key2 != null && obj.has(key2) && !obj.isNull(key2)) {
      int v = obj.optInt(key2, def);
      if (v > 0) return v;
    }
    return def;
  }

  private static String getStr(JSObject obj, String key1, String key2) {
    if (obj == null) return null;
    if (obj.has(key1) && !obj.isNull(key1)) {
      String s = obj.optString(key1, "").trim();
      if (!s.isEmpty() && !"null".equalsIgnoreCase(s)) return s;
    }
    if (key2 != null && obj.has(key2) && !obj.isNull(key2)) {
      String s = obj.optString(key2, "").trim();
      if (!s.isEmpty() && !"null".equalsIgnoreCase(s)) return s;
    }
    return null;
  }

  private static String safeSerial(UsbManager mgr, UsbDevice dev) {
    try {
      if (mgr.hasPermission(dev)) {
        return dev.getSerialNumber();
      }
    } catch (Exception ignored) {}
    return null;
  }

  private static boolean isSupportedSerialDevice(UsbDevice dev) {
    int vid = dev.getVendorId();
    if (vid == VID_CH340 || vid == VID_CP210X || vid == VID_FTDI || vid == VID_PL2303) {
      return true;
    }
    for (int i = 0; i < dev.getInterfaceCount(); i++) {
      int cls = dev.getInterface(i).getInterfaceClass();
      if (cls == UsbConstants.USB_CLASS_COMM || cls == UsbConstants.USB_CLASS_CDC_DATA) {
        return true;
      }
    }
    return false;
  }

  private static UsbDevice findTargetDevice(UsbManager mgr, int vendorId, int productId, String serialNumber) {
    Collection<UsbDevice> devices = mgr.getDeviceList().values();
    if (devices.isEmpty()) return null;

    if (serialNumber != null && !serialNumber.isEmpty()) {
      for (UsbDevice dev : devices) {
        if (vendorId > 0 && dev.getVendorId() != vendorId) continue;
        if (productId > 0 && dev.getProductId() != productId) continue;
        String s = safeSerial(mgr, dev);
        if (s != null && serialNumber.equals(s)) {
          return dev;
        }
      }
    }

    if (vendorId > 0 && productId > 0) {
      for (UsbDevice dev : devices) {
        if (dev.getVendorId() == vendorId && dev.getProductId() == productId) {
          return dev;
        }
      }
      return null;
    }

    for (UsbDevice dev : devices) {
      if (isSupportedSerialDevice(dev)) {
        return dev;
      }
    }
    return null;
  }

  @Override
  public void print(Context ctx, byte[] data, JSObject target) throws Exception {
    if (data == null || data.length == 0) {
      throw new IllegalArgumentException("Print data is empty");
    }
    UsbManager mgr = (UsbManager) ctx.getSystemService(Context.USB_SERVICE);
    if (mgr == null) {
      throw new IllegalStateException("USB service unavailable");
    }

    int vendorId = getInt(target, "usbVendorId", "vendorId", 0);
    int productId = getInt(target, "usbProductId", "productId", 0);
    String serialNumber = getStr(target, "usbSerialNumber", "serialNumber");
    int baudRate = getInt(target, "baudRate", null, 9600);

    UsbDevice dev = findTargetDevice(mgr, vendorId, productId, serialNumber);
    if (dev == null) {
      throw new IllegalStateException(
          vendorId > 0
              ? "USB serial printer not attached (VID=" + vendorId + ", PID=" + productId + ")"
              : "No USB serial printer attached");
    }

    if (!DevicePrinterPlugin.requestUsbPermissionSync(ctx, mgr, dev)) {
      throw new SecurityException("USB permission denied for serial printer");
    }

    UsbInterface controlIntf = null;
    UsbInterface dataIntf = null;
    UsbEndpoint outEp = null;

    for (int i = 0; i < dev.getInterfaceCount(); i++) {
      UsbInterface intf = dev.getInterface(i);
      if (intf.getInterfaceClass() == UsbConstants.USB_CLASS_COMM && controlIntf == null) {
        controlIntf = intf;
      }
      for (int j = 0; j < intf.getEndpointCount(); j++) {
        UsbEndpoint ep = intf.getEndpoint(j);
        if (ep.getDirection() == UsbConstants.USB_DIR_OUT
            && ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK) {
          if (intf.getInterfaceClass() == UsbConstants.USB_CLASS_CDC_DATA || dataIntf == null) {
            dataIntf = intf;
            outEp = ep;
          }
          break;
        }
      }
    }

    if (dataIntf == null || outEp == null) {
      throw new IllegalStateException("No bulk OUT endpoint found on USB serial device");
    }

    UsbDeviceConnection conn = mgr.openDevice(dev);
    if (conn == null) {
      throw new IllegalStateException("Failed to open USB serial device");
    }

    boolean claimedControl = false;
    boolean claimedData = false;
    try {
      if (controlIntf != null && controlIntf.getId() != dataIntf.getId()) {
        claimedControl = conn.claimInterface(controlIntf, true);
      }
      claimedData = conn.claimInterface(dataIntf, true);
      if (!claimedData) {
        throw new IllegalStateException("Failed to claim USB serial data interface");
      }

      configureSerial(conn, dev, controlIntf != null ? controlIntf.getId() : dataIntf.getId(), baudRate);

      final int CHUNK = 4096;
      int offset = 0;
      while (offset < data.length) {
        int len = Math.min(CHUNK, data.length - offset);
        int sent = conn.bulkTransfer(outEp, data, offset, len, 5000);
        if (sent <= 0) {
          throw new IllegalStateException("USB serial bulkTransfer failed at offset " + offset);
        }
        offset += sent;
      }
    } finally {
      if (claimedData) {
        try { conn.releaseInterface(dataIntf); } catch (Exception ignored) {}
      }
      if (claimedControl && controlIntf != null) {
        try { conn.releaseInterface(controlIntf); } catch (Exception ignored) {}
      }
      try { conn.close(); } catch (Exception ignored) {}
    }
  }

  private void configureSerial(UsbDeviceConnection conn, UsbDevice dev, int intfId, int baudRate) {
    int vid = dev.getVendorId();
    if (vid == VID_CH340) {
      configureCh340(conn, baudRate);
    } else if (vid == VID_CP210X) {
      configureCp210x(conn, intfId, baudRate);
    } else if (vid == VID_FTDI) {
      configureFtdi(conn, intfId, baudRate);
    } else if (vid == VID_PL2303) {
      configurePl2303(conn, baudRate);
    } else {
      configureCdcAcm(conn, intfId, baudRate);
    }
  }

  private void configureCdcAcm(UsbDeviceConnection conn, int intfId, int baudRate) {
    byte[] lineCoding = new byte[]{
        (byte) (baudRate & 0xFF),
        (byte) ((baudRate >> 8) & 0xFF),
        (byte) ((baudRate >> 16) & 0xFF),
        (byte) ((baudRate >> 24) & 0xFF),
        0x00, // 1 stop bit
        0x00, // no parity
        0x08  // 8 data bits
    };
    conn.controlTransfer(0x21, 0x20, 0, intfId, lineCoding, lineCoding.length, 1000);
    conn.controlTransfer(0x21, 0x22, 0x03, intfId, null, 0, 1000);
  }

  private void configureCh340(UsbDeviceConnection conn, int baudRate) {
    conn.controlTransfer(0x40, 0xA1, 0, 0, null, 0, 1000);
    int factorAndDivisor;
    switch (baudRate) {
      case 2400: factorAndDivisor = 0xD901; break;
      case 4800: factorAndDivisor = 0x6402; break;
      case 19200: factorAndDivisor = 0xD902; break;
      case 38400: factorAndDivisor = 0x6403; break;
      case 57600: factorAndDivisor = 0x9803; break;
      case 115200: factorAndDivisor = 0xCC03; break;
      case 9600:
      default:
        factorAndDivisor = 0xB202;
        break;
    }
    conn.controlTransfer(0x40, 0x9A, 0x1312, factorAndDivisor, null, 0, 1000);
    conn.controlTransfer(0x40, 0x9A, 0x0F2C, 0x0007, null, 0, 1000);
    conn.controlTransfer(0x40, 0xA4, 0x9F, 0, null, 0, 1000);
  }

  private void configureCp210x(UsbDeviceConnection conn, int intfId, int baudRate) {
    conn.controlTransfer(0x41, 0x00, 0x0001, intfId, null, 0, 1000);
    byte[] baud = new byte[]{
        (byte) (baudRate & 0xFF),
        (byte) ((baudRate >> 8) & 0xFF),
        (byte) ((baudRate >> 16) & 0xFF),
        (byte) ((baudRate >> 24) & 0xFF)
    };
    conn.controlTransfer(0x41, 0x1E, 0, intfId, baud, baud.length, 1000);
    conn.controlTransfer(0x41, 0x03, 0x0800, intfId, null, 0, 1000); // 8N1
    conn.controlTransfer(0x41, 0x07, 0x0303, intfId, null, 0, 1000); // DTR + RTS
  }

  private void configureFtdi(UsbDeviceConnection conn, int intfId, int baudRate) {
    int portIdx = intfId + 1;
    conn.controlTransfer(0x40, 0x00, 0x0000, portIdx, null, 0, 1000); // reset
    conn.controlTransfer(0x40, 0x04, 0x0008, portIdx, null, 0, 1000); // 8N1
    int divisor = Math.max(1, 3000000 / Math.max(300, baudRate));
    conn.controlTransfer(0x40, 0x03, divisor & 0xFFFF, (divisor >> 16) & 0xFFFF, null, 0, 1000);
    conn.controlTransfer(0x40, 0x01, 0x0303, portIdx, null, 0, 1000); // DTR + RTS
  }

  private void configurePl2303(UsbDeviceConnection conn, int baudRate) {
    byte[] lineCoding = new byte[]{
        (byte) (baudRate & 0xFF),
        (byte) ((baudRate >> 8) & 0xFF),
        (byte) ((baudRate >> 16) & 0xFF),
        (byte) ((baudRate >> 24) & 0xFF),
        0x00,
        0x00,
        0x08
    };
    conn.controlTransfer(0x21, 0x20, 0, 0, lineCoding, lineCoding.length, 1000);
    conn.controlTransfer(0x21, 0x22, 0x03, 0, null, 0, 1000);
  }
}
