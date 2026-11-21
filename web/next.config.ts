import type { NextConfig } from 'next';

// Read at build time: in Docker the API container is reachable as http://server:4000
const apiUrl = process.env.API_URL ?? 'http://localhost:4000';

const nextConfig: NextConfig = {
  // Self-contained server.js for the Docker image; a regular build is used for local development
  output: process.env.NEXT_OUTPUT === 'standalone' ? 'standalone' : undefined,
  // The browser talks to the same origin; Next.js proxies /api/* to the Express server,
  // so auth cookies stay first-party.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
