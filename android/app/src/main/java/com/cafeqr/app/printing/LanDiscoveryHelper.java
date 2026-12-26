package com.cafeqr.app.printing;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * Discovers LAN printers via Android NsdManager (mDNS/DNS-SD for
 * _pdl-datastream._tcp., _printer._tcp., and _ipp._tcp.) plus an optional
 * bounded 16-thread /24 port-9100 probe on the local Wi-Fi/site-local subnet.
 */
public final class LanDiscoveryHelper {

  private static final String[] MDNS_SERVICE_TYPES = new String[]{
      "_pdl-datastream._tcp.",
      "_printer._tcp.",
      "_ipp._tcp."
  };

  private LanDiscoveryHelper() {}

  public static JSArray discover(Context ctx, int timeoutMs, boolean includeSubnetScan) {
    int clampedTimeout = Math.max(500, Math.min(6000, timeoutMs <= 0 ? 2500 : timeoutMs));
    ConcurrentHashMap<String, JSObject> found = new ConcurrentHashMap<>();

    NsdManager nsd = (NsdManager) ctx.getSystemService(Context.NSD_SERVICE);
    List<NsdManager.DiscoveryListener> activeListeners = new ArrayList<>();
    Object resolveLock = new Object();

    if (nsd != null) {
      for (String serviceType : MDNS_SERVICE_TYPES) {
        NsdManager.DiscoveryListener listener = new NsdManager.DiscoveryListener() {
          @Override
          public void onStartDiscoveryFailed(String st, int errorCode) {}

          @Override
          public void onStopDiscoveryFailed(String st, int errorCode) {}

          @Override
          public void onDiscoveryStarted(String st) {}

          @Override
          public void onDiscoveryStopped(String st) {}

          @Override
          public void onServiceFound(NsdServiceInfo serviceInfo) {
            if (serviceInfo == null) return;
            resolveSequentially(nsd, serviceInfo, serviceType, found, resolveLock);
          }

          @Override
          public void onServiceLost(NsdServiceInfo serviceInfo) {}
        };
        try {
          nsd.discoverServices(serviceType, NsdManager.PROTOCOL_DNS_SD, listener);
          activeListeners.add(listener);
        } catch (Exception ignored) {}
      }
    }

    ExecutorService scanPool = null;
    try {
      if (includeSubnetScan) {
        Inet4Address localAddr = findSiteLocalIpv4();
        if (localAddr != null) {
          byte[] addrBytes = localAddr.getAddress();
          String prefix = (addrBytes[0] & 0xFF) + "."
              + (addrBytes[1] & 0xFF) + "."
              + (addrBytes[2] & 0xFF) + ".";
          int selfOctet = addrBytes[3] & 0xFF;

          scanPool = Executors.newFixedThreadPool(16);
          List<Future<?>> futures = new ArrayList<>(254);
          for (int i = 1; i <= 254; i++) {
            if (i == selfOctet) continue;
            final String candidateIp = prefix + i;
            futures.add(scanPool.submit(() -> {
              try (Socket s = new Socket()) {
                s.connect(new InetSocketAddress(candidateIp, 9100), 300);
                JSObject entry = new JSObject();
                entry.put("name", "Raw TCP Printer (" + candidateIp + ")");
                entry.put("host", candidateIp);
                entry.put("port", 9100);
                entry.put("serviceType", "_pdl-datastream._tcp.");
                entry.put("source", "scan");
                found.putIfAbsent(candidateIp + ":9100", entry);
              } catch (Exception ignored) {}
            }));
          }

          long deadline = System.currentTimeMillis() + clampedTimeout;
          for (Future<?> f : futures) {
            long rem = deadline - System.currentTimeMillis();
            if (rem <= 0) break;
            try {
              f.get(rem, TimeUnit.MILLISECONDS);
            } catch (Exception ignored) {}
          }
        } else {
          try { Thread.sleep(clampedTimeout); } catch (InterruptedException ignored) {}
        }
      } else {
        try { Thread.sleep(clampedTimeout); } catch (InterruptedException ignored) {}
      }
    } finally {
      if (scanPool != null) {
        scanPool.shutdownNow();
      }
      if (nsd != null) {
        for (NsdManager.DiscoveryListener listener : activeListeners) {
          try { nsd.stopServiceDiscovery(listener); } catch (Exception ignored) {}
        }
      }
    }

    JSArray result = new JSArray();
    for (JSObject item : found.values()) {
      result.put(item);
    }
    return result;
  }

  private static void resolveSequentially(
      NsdManager nsd,
      NsdServiceInfo serviceInfo,
      String serviceType,
      ConcurrentHashMap<String, JSObject> found,
      Object resolveLock
  ) {
    synchronized (resolveLock) {
      CountDownLatch latch = new CountDownLatch(1);
      try {
        nsd.resolveService(serviceInfo, new NsdManager.ResolveListener() {
          @Override
          public void onResolveFailed(NsdServiceInfo info, int errorCode) {
            latch.countDown();
          }

          @Override
          public void onServiceResolved(NsdServiceInfo info) {
            try {
              InetAddress hostAddr = info.getHost();
              if (hostAddr != null) {
                String host = hostAddr.getHostAddress();
                int port = info.getPort() > 0 ? info.getPort() : ("_ipp._tcp.".equals(serviceType) ? 631 : 9100);
                String name = info.getServiceName() != null && !info.getServiceName().trim().isEmpty()
                    ? info.getServiceName().trim()
                    : ("Printer (" + host + ")");
                JSObject entry = new JSObject();
                entry.put("name", name);
                entry.put("host", host);
                entry.put("port", port);
                entry.put("serviceType", serviceType);
                entry.put("source", "mdns");
                found.put(host + ":" + port, entry);
              }
            } finally {
              latch.countDown();
            }
          }
        });
        latch.await(800, TimeUnit.MILLISECONDS);
      } catch (Exception ignored) {}
    }
  }

  private static Inet4Address findSiteLocalIpv4() {
    try {
      Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
      if (interfaces == null) return null;
      Inet4Address fallback = null;
      while (interfaces.hasMoreElements()) {
        NetworkInterface nif = interfaces.nextElement();
        if (!nif.isUp() || nif.isLoopback()) continue;
        Enumeration<InetAddress> addrs = nif.getInetAddresses();
        while (addrs.hasMoreElements()) {
          InetAddress addr = addrs.nextElement();
          if (addr instanceof Inet4Address && addr.isSiteLocalAddress() && !addr.isLoopbackAddress()) {
            String nifName = nif.getName() != null ? nif.getName().toLowerCase() : "";
            if (nifName.startsWith("wlan") || nifName.startsWith("eth")) {
              return (Inet4Address) addr;
            }
            if (fallback == null) {
              fallback = (Inet4Address) addr;
            }
          }
        }
      }
      return fallback;
    } catch (Exception ignored) {
      return null;
    }
  }
}
