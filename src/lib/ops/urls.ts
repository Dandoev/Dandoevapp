/** This server's public address, for links we hand to others (e.g. where Yunku sends updates). */
export const publicUrl = () => (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
