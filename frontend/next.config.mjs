/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    serverComponentsExternalPackages: [
      "pdf-parse",
      "pdfjs-dist",
      "@napi-rs/canvas",
      "jszip",
      "@xmldom/xmldom",
      "pptxgenjs",
    ],
  },
};

export default nextConfig;
