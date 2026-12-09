import type { MetadataRoute } from 'next';

// Web app manifest: lets the app be installed on phones and desktops (PWA).
// Served at /manifest.webmanifest; Next.js adds the <link rel="manifest"> tag.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'WhatsApp Scheduler',
    short_name: 'WA Scheduler',
    description: 'Send WhatsApp campaigns, manage templates and reply to customers.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#ffffff',
    theme_color: '#16a34a',
    categories: ['business', 'productivity'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Messages', short_name: 'Messages', url: '/messages', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'New campaign', short_name: 'Campaign', url: '/campaigns/new', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
    ],
  };
}
