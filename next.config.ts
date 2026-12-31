import type { NextConfig } from "next";
import os from "node:os";

// Automatically allow all local PC network interfaces & common private subnets
const localOrigins: string[] = [
  "localhost",
  "127.0.0.1",
  "*.local",
  "192.168.*",
  "172.*",
  "10.*",
  "corridor-giddiness-concur.ngrok-free.dev",
  "*.ngrok-free.dev",
  "*.ngrok-free.app",
  "*.ngrok.io",
  "*.trycloudflare.com",
  "**.ts.net",
];

try {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === "IPv4" && !iface.internal) {
        localOrigins.push(iface.address);
        localOrigins.push(`${iface.address}:3000`);
        localOrigins.push(`${iface.address}:3001`);
      }
    }
  }
} catch {
  // Ignore fallback
}

const nextConfig: NextConfig = {
  allowedDevOrigins: localOrigins,
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
};

export default nextConfig;
