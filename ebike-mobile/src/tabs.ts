import { createContext, useContext } from 'react';
import type { TabName } from './navigation';

export const TabContext = createContext<{ tab: TabName; setTab: (t: TabName) => void }>({ tab: 'Home', setTab: () => {} });

/** Switch tabs from inside a tab screen, e.g. Home's "Browse bikes" opens Shop. */
export const useTabs = () => useContext(TabContext);
