import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.IndianGarment.app',
  appName: 'Indian Garment',
  webDir: 'build',
  server: {
    androidScheme: 'https',
    hostname: 'localhost',
    allowNavigation: [
      'indian-garment-5dyf.onrender.com',
      'indian-garment-1.onrender.com',
      'indiangarment.vercel.app',
      'localhost:5000'
    ]
  },
  plugins: {
    CapacitorHttp: {
      enabled: true
    }
  }
};

export default config;
