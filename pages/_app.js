import '../utils/polyfills';
import "@/styles/globals.css";
import Head from 'next/head';
import { useRouter } from 'next/router';
import { useEffect } from 'react';
import { AuthProvider, useAuth } from '../context/AuthContext';
import { NotificationProvider } from '../context/NotificationContext';
import SubscriptionGate from '../components/SubscriptionGate';
import GlobalUI from '../components/GlobalUI';
import PwaLifecycle from '../components/PwaLifecycle';
import PushNotificationBridge from '../components/PushNotificationBridge';
import AppUpdateBridge from '../components/AppUpdateBridge';
import InAppReviewBridge from '../components/InAppReviewBridge';
import GoogleBusinessReviewBridge from '../components/GoogleBusinessReviewBridge';
import CloudPrintStation from '../components/CloudPrintStation';
import { initMetaPixel } from '../utils/metaPixel';

export default function App({ Component, pageProps }) {
  const router = useRouter();

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.__CAFEQR_MOUNTED = true;
      initMetaPixel();
    }
    console.log('[App Router] Current route:', router.pathname, 'query:', router.query);
    const handleRouteStart = (url) => console.log('[App Router] Navigation starting to:', url);
    const handleRouteComplete = (url) => console.log('[App Router] Navigation completed to:', url);
    const handleRouteError = (err, url) => console.error('[App Router] Navigation error to:', url, err);

    router.events.on('routeChangeStart', handleRouteStart);
    router.events.on('routeChangeComplete', handleRouteComplete);
    router.events.on('routeChangeError', handleRouteError);

    return () => {
      router.events.off('routeChangeStart', handleRouteStart);
      router.events.off('routeChangeComplete', handleRouteComplete);
      router.events.off('routeChangeError', handleRouteError);
    };
  }, [router]);

  return (
    <AuthProvider>
      <NotificationProvider>
        <Head>
          <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        </Head>
        <SubscriptionGate>
          <Component {...pageProps} />
        </SubscriptionGate>
        <PwaLifecycle />
        <GlobalUI />
        <PushNotificationBridge />
        <AppUpdateBridge />
        <InAppReviewBridge />
        <GoogleBusinessReviewBridge />
        <CloudPrintStation />
      </NotificationProvider>
    </AuthProvider>
  );
}
