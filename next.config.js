/** @type {import('next').NextConfig} */
const nextConfig = {
  // The mongodb driver pulls in optional native deps it doesn't need; keep it
  // external so Vercel bundles the real package instead of tracing into them.
  experimental: {
    serverComponentsExternalPackages: ['mongodb'],
  },
};

module.exports = nextConfig;
