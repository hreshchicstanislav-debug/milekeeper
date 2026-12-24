/** @type {import('next').NextConfig} */
const preview = process.env.VERCEL_ENV === 'preview';
if (preview && Object.entries(process.env).some(([key,value]) =>
  /SUPABASE|VAPID|TELEGRAM|CRON_SECRET|NOTIFICATION_SECRET/.test(key) && value)) {
  throw new Error('Demo Preview requires an isolated environment');
}
const nextConfig = {
  ...(preview && {async headers() {
    return [{source:'/:path*',headers:[{key:'Content-Security-Policy',value:"connect-src 'self'; form-action 'self'; worker-src 'none'"}]}];
  }}),
  // Pin the Turbopack root to this project. Without it Next.js may select a parent
  // directory (for example the home directory) when other lockfiles exist above it.
  turbopack: {
    root: __dirname,
  },
};

module.exports = nextConfig;
