'use client';

import type { ThemeProviderProps } from 'next-themes';
import { ThemeProvider as NextThemesProvider } from 'next-themes';
import * as React from 'react';

export function ThemeProvider({ children, ...props }: ThemeProviderProps) {
  return (
    <NextThemesProvider
      attribute='class'
      {...props}
      storageKey='pig-system-appearance-v1'
      defaultTheme='system'
      enableSystem
    >
      {children}
    </NextThemesProvider>
  );
}
