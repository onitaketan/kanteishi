/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@kanteishi/shared'],
  experimental: {
    serverComponentsExternalPackages: [],
  },
};

export default nextConfig;
