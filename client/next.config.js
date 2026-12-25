/** @type {import('next').NextConfig} */
const nextConfig = {
  env: {
    NEXT_PUBLIC_LOGIN_ROUTE: '/api/auth/login',
  },
  // The Requests page replaced the rental dashboard.
  async redirects() {
    return [{ source: '/profile/rentals', destination: '/profile/requests', permanent: true }];
  },
}

module.exports = nextConfig
