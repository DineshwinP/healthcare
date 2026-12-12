export interface AarogyaTailwindConfig {
  content: string[];
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: string;
          dark: string;
          soft: string;
        };
        canvas: string;
        surface: string;
        subtle: string;
        emergency: {
          DEFAULT: string;
          dark: string;
          soft: string;
        };
        amberGate: {
          DEFAULT: string;
          soft: string;
          border: string;
        };
      };
      minHeight: {
        touch: string;
      };
      minWidth: {
        touch: string;
      };
    };
  };
  plugins: unknown[];
}

const config: AarogyaTailwindConfig = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: '#0B6E6E',
          dark: '#075353',
          soft: '#E6F4F4',
        },
        canvas: '#F6F9FC',
        surface: '#FFFFFF',
        subtle: '#EFF4F8',
        emergency: {
          DEFAULT: '#DC2626',
          dark: '#991B1B',
          soft: '#FEF2F2',
        },
        amberGate: {
          DEFAULT: '#B45309',
          soft: '#FFFBEB',
          border: '#F59E0B',
        },
      },
      minHeight: {
        touch: '48px',
      },
      minWidth: {
        touch: '48px',
      },
    },
  },
  plugins: [],
};

export default config;
