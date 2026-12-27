/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    // On Vercel, top-level vercel.json Services routing handles /api/* directly.
    if (process.env.VERCEL === "1") {
      return [];
    }
    const commerceBase =
      process.env.NEXT_PUBLIC_COMMERCE_API_URL || "http://localhost:8000";
    const agentBase =
      process.env.NEXT_PUBLIC_AGENT_API_URL || "http://localhost:8002";
    return [
      {
        source: "/api/chat",
        destination: `${agentBase}/api/chat`,
      },
      {
        source: "/api/chat/:path*",
        destination: `${agentBase}/api/chat/:path*`,
      },
      {
        source: "/api/:path*",
        destination: `${commerceBase}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
