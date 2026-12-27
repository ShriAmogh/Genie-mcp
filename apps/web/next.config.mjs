/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    const commerceBase =
      process.env.NEXT_PUBLIC_COMMERCE_API_URL || "http://localhost:8000";
    const agentBase =
      process.env.NEXT_PUBLIC_AGENT_API_URL || "http://localhost:8002";
    return [
      {
        source: "/api/backend/:path*",
        destination: `${commerceBase}/:path*`,
      },
      {
        source: "/api/agent/:path*",
        destination: `${agentBase}/:path*`,
      },
    ];
  },
};

export default nextConfig;
