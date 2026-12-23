/** @type {import('next').NextConfig} */
// Allowance of remote url usage
// Host of the public R2 bucket (images are served by next/image)
const r2Host = new URL(
  process.env.R2_PUBLIC_URL || "https://pub-fcbbcd583f41434fb7f5117696852618.r2.dev"
).hostname;

const nextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
        pathname: "**",
      },
      {
        protocol: "https",
        hostname: r2Host,
        pathname: "**",
      },
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
        pathname: "**",
      },
    ],
  },
};

export default nextConfig;
