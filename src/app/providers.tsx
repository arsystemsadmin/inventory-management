'use client';

import Link from 'next/link';
import {Theme} from '@astryxdesign/core/theme';
import {LinkProvider} from '@astryxdesign/core/Link';
import {kitchenTableTheme} from '@/themes/kitchen-table/kitchen-table';
import '@/themes/kitchen-table/kitchen-table.css';

export function Providers({children}: {children: React.ReactNode}) {
  return (
    <Theme theme={kitchenTableTheme} mode="light">
      <LinkProvider component={Link}>{children}</LinkProvider>
    </Theme>
  );
}
